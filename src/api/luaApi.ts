import * as fengari_module from 'fengari-web';
const fengari = (fengari_module as any).default || fengari_module;
import { Block } from '../types';
import { createGameApi, activeSession, pushDevConsoleLog, classifyScriptExecution, emitGuiSync } from './GameApiBridge';
import { parseGuiScriptSource, mountHtmlSnippet, mountGuiHtmlFromSource } from './guiScriptEngine';
import { scriptReplicationService } from '../services/scriptReplicationService';

export function runLuaScript(
  scriptSource: string,
  blocks: Block[],
  updateBlocks: (action: 'add' | 'update' | 'delete', b: Block) => void,
  logOutput: (msg: string) => void,
  profileName = 'Player',
  playerState?: {
    getHealth: () => number;
    setHealth: (h: number) => void;
    getWalkSpeed: () => number;
    setWalkSpeed: (s: number) => void;
  },
  currentBlock?: Block,
  triggerEvent?: 'touch' | 'none'
) {
  const startTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const scriptId = currentBlock?.id || 'command_line';
  const scriptName = currentBlock?.name || 'CommandBar';
  const parentName = currentBlock?.parentId || 'Workspace';
  const plan = scriptReplicationService.planScriptExecution(
    currentBlock,
    blocks,
    scriptSource,
    activeSession.isHostAuthority !== false
  );
  const scriptScope = plan.scope;
  const hasHtml = plan.hasHtml;
  const logSource: 'client' | 'server' = scriptScope;

  // Strict Host Authority: never execute server-scoped Lua on non-host clients;
  // if the server script declares @HTML, mount its DOM elements locally so Host GUI updates work.
  if (!plan.runLuaLocally) {
    if (plan.mountHtmlLocally && hasHtml) {
      mountGuiHtmlFromSource(scriptSource, scriptId);
    }
    return () => {};
  }

  // Prevent duplicate execution and duplicate @HTML/API setup when touch triggers on an already-bound script
  if (triggerEvent === 'touch' && currentBlock) {
    const targetBlockId = (currentBlock.type === 'Script' && currentBlock.parentId)
      ? currentBlock.parentId
      : currentBlock.id;
    const existingEnt = activeSession.wrappedBlocksMap.get(targetBlockId) || activeSession.wrappedBlocksMap.get(currentBlock.id);
    if (existingEnt && (existingEnt._events?.['touch']?.length || 0) > 0) {
      return () => {};
    }
  }

  const emitLog = (msg: string, explicitType?: 'output' | 'info' | 'warning' | 'error') => {
    pushDevConsoleLog(msg, explicitType, logSource, scriptName);
    try {
      logOutput(msg);
    } catch {}
  };

  const prevScope = activeSession.scriptExecutionScope;
  const prevScriptId = activeSession.scriptExecutionId;
  const prevScriptName = activeSession.scriptExecutionName;
  const prevSpawnSeq = activeSession._scriptSpawnSeq;
  activeSession.scriptExecutionScope = scriptScope;
  activeSession.scriptExecutionId = scriptId;
  activeSession.scriptExecutionName = scriptName;
  activeSession._scriptSpawnSeq = 0;
  const peerRole: 'host' | 'client' | 'solo' = !activeSession.p2pManager?.serverId
    ? 'solo'
    : (activeSession.isHostAuthority !== false ? 'host' : 'client');
  try {
    const { lua, lualib, lauxlib, to_luastring, interop } = fengari as any;
    const to_js = interop.tojs;

    // Extract GuiScript HTML if present & render to overlay container
    const { html, luaCode } = parseGuiScriptSource(scriptSource);

    if (html && typeof document !== 'undefined') {
      mountHtmlSnippet(html, scriptId);
      if (scriptScope === 'server' && activeSession.isHostAuthority !== false) {
        emitGuiSync('mountHtml', [scriptId, html], true);
      }
    }

    if (currentBlock) {
      scriptReplicationService.registerScript(currentBlock, blocks, scriptSource, {
        extractedHtml: html || undefined
      });
    } else if (html && scriptScope === 'server' && activeSession.isHostAuthority !== false) {
      scriptReplicationService.publishHtmlMount(scriptId, html, true);
    }

    // Transform `.local` property access (e.g. `Player.local`) into `._local` outside strings/comments
    // (including `--[=[...]=]` and `[=[...]=]` long blocks) and normalize `dt` declarations/guards.
    const rawCode = luaCode || scriptSource;
    const DT_FALLBACK_EXPR = '(_G and _G.World and _G.World.dt) or 0.016666';
    const codeToExecute = rawCode.replace(
      /(--\[(=*)\[[\s\S]*?\]\2\]|--[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\[(=*)\[[\s\S]*?\]\3\])|(\.(\s*)local(?![a-zA-Z0-9_]))|(\blocal\s+(dt|DT|deltaTime|DeltaTime)\b(?:\s*=\s*nil\b)?(?!\s*(?:=|,|\.|\[|\(|:)))|(\bfunction(?:\s+[a-zA-Z_][a-zA-Z0-9_]*(?:\s*[.:]\s*[a-zA-Z_][a-zA-Z0-9_]*)*)?\s*\(([^)]*)\))/g,
      (match, ignored, _eq1, _eq2, dotLocal, _dotSpaces, localDtMatch, localVarName, fnHeader, fnParams) => {
        if (ignored) return match;
        if (dotLocal) return '._local';
        if (localDtMatch && localVarName) {
          return `local ${localVarName} = ${DT_FALLBACK_EXPR};`;
        }
        if (fnHeader) {
          const params = String(fnParams || '')
            .replace(/--[^\n]*/g, '')
            .split(',')
            .map(p => p.trim())
            .filter(Boolean);
          const dtParams = params.filter(p => p === 'dt' || p === 'DT' || p === 'deltaTime' || p === 'DeltaTime');
          if (dtParams.length > 0) {
            const guards = dtParams
              .map(p => `if type(${p}) ~= "number" or ${p} <= 0 then ${p} = ${DT_FALLBACK_EXPR} end;`)
              .join(' ');
            return `${fnHeader} ${guards} `;
          }
          // Do not inject `local dt = ...` when dt is not a parameter, because doing so shadows
          // enclosing `local dt` upvalues; free `dt` references resolve dynamically via _G.__index.
          return match;
        }
        return match;
      }
    );

    // Let World:spawn("script", { source = ... }) execute the new script with the same runtime
    activeSession.runLuaSource = (src: string, scriptBlock: Block) => {
      const liveBlocks = Array.from(activeSession.wrappedBlocksMap.values()).map((e: any) => e._raw as Block).filter(Boolean);
      const { scope } = classifyScriptExecution(scriptBlock, liveBlocks, src);
      if (scope === 'server' && activeSession.isHostAuthority === false) {
        mountGuiHtmlFromSource(src, scriptBlock.id);
        return;
      }
      runLuaScript(src, liveBlocks, updateBlocks, logOutput, profileName, playerState, scriptBlock);
    };

    // Create Brickla API instance BEFORE allocating a Lua VM so duplicate touch triggers allocate nothing
    const prevLocalPlayerInstance = activeSession.localPlayerInstance;
    const apiInstance = createGameApi(
      blocks,
      updateBlocks,
      (msg: string) => emitLog(msg),
      profileName,
      playerState,
      currentBlock,
      triggerEvent
    );
    if (triggerEvent === 'touch' && prevLocalPlayerInstance) {
      activeSession.localPlayerInstance = prevLocalPlayerInstance;
    }

    const hadTouchListeners = (apiInstance.entity?._events?.['touch']?.length || 0) > 0;
    if (triggerEvent === 'touch' && hadTouchListeners) {
      return;
    }

    const L = lauxlib.luaL_newstate();
    let luaClosed = false;
    const closeLuaState = () => {
      if (luaClosed) return;
      luaClosed = true;
      try { lua.lua_close(L); } catch {}
    };
    if (!activeSession.activeLuaStates) activeSession.activeLuaStates = [];
    activeSession.activeLuaStates.push(closeLuaState);
    const refCountBeforeRun = activeSession._luaCallbackRefCount || 0;
    const prevWatchdogDepth = activeSession.luaWatchdogDepth ?? 0;
    const prevWatchdogDeadline = activeSession.luaWatchdogDeadline ?? 0;
    const prevWatchdogLastSeenAt = activeSession.luaWatchdogLastSeenAt ?? 0;

    try {
    lualib.luaL_openlibs(L);
    interop.luaopen_js(L);

    // Infinite-loop watchdog. Stack-safe wall-clock budget per Lua entry point
    // (script run, event handler, timer) so nested/cross-VM calls never inherit stale timestamps.
    const WATCHDOG_MS = 2500;
    const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const entryNow = clock();
    activeSession.luaWatchdogDepth = prevWatchdogDepth + 1;
    activeSession.luaWatchdogDeadline = entryNow + WATCHDOG_MS;
    activeSession.luaWatchdogLastSeenAt = entryNow;
    activeSession.luaWatchdogStart = entryNow;
    const maskCount = (lua && lua.LUA_MASKCOUNT) || (fengari && fengari.lua && fengari.lua.LUA_MASKCOUNT) || 8;
    lua.lua_sethook(
      L,
      (LState: any) => {
        const now = clock();
        const depth = activeSession.luaWatchdogDepth ?? 0;
        if (depth <= 0) {
          // Untracked JS->Lua entry: refresh deadline only on a new event turn (>50ms gap), not mid-loop
          const lastSeen = activeSession.luaWatchdogLastSeenAt ?? 0;
          if (!activeSession.luaWatchdogDeadline || now - lastSeen > 50) {
            activeSession.luaWatchdogDeadline = now + WATCHDOG_MS;
          }
        }
        activeSession.luaWatchdogLastSeenAt = now;
        const deadline = activeSession.luaWatchdogDeadline ?? 0;
        if (deadline > 0 && now > deadline) {
          activeSession.luaWatchdogDeadline = now + WATCHDOG_MS;
          activeSession.luaWatchdogStart = now;
          lua.luaL_error(LState, to_luastring('Script execution timed out (possible infinite loop)'));
        }
      },
      maskCount,
      5000
    );

    const formatLuaStackArgs = (LState: any): string => {
      const n = lua.lua_gettop(LState);
      const parts: string[] = [];
      for (let i = 1; i <= n; i++) {
        const val = to_js(LState, i);
        if (val && typeof val === 'object' && typeof val.toString === 'function' && (val._isVec3 || val._isColor || val._isEntity || val._id || val._isRemotePlayer)) {
          parts.push(val.toString());
        } else {
          lauxlib.luaL_tolstring(LState, i, null);
          const str = fengari.to_jsstring(lua.lua_tostring(LState, -1));
          lua.lua_pop(LState, 1);
          parts.push(str);
        }
      }
      return parts.join('\t');
    };

    // Overwrite print to log formatted output
    lua.lua_pushjsfunction(L, (LState: any) => {
      emitLog(formatLuaStackArgs(LState), 'output');
      return 0;
    });
    lua.lua_setglobal(L, to_luastring('print'));

    // Add Brickla warn(...) global function
    lua.lua_pushjsfunction(L, (LState: any) => {
      emitLog(`[Warn] ${formatLuaStackArgs(LState)}`, 'warning');
      return 0;
    });
    lua.lua_setglobal(L, to_luastring('warn'));

    // Helper to convert JS plain objects/arrays (e.g. from JSON.decode) to native 1-indexed Lua tables
    const pushJsValueToLua = (LState: any, val: any, depth = 0) => {
      if (depth > 20 || val === null || val === undefined) {
        lua.lua_pushnil(LState);
        return;
      }
      if (typeof val === 'boolean') {
        lua.lua_pushboolean(LState, val ? 1 : 0);
        return;
      }
      if (typeof val === 'number') {
        lua.lua_pushnumber(LState, val);
        return;
      }
      if (typeof val === 'string') {
        lua.lua_pushstring(LState, to_luastring(val));
        return;
      }
      if (val && typeof val === 'object' && (val._isVec3 || val._isColor || val._isEntity || val._id || val._isRemotePlayer || val._isSignal)) {
        interop.push(LState, val);
        return;
      }
      if (Array.isArray(val)) {
        lua.lua_newtable(LState);
        for (let i = 0; i < val.length; i++) {
          pushJsValueToLua(LState, val[i], depth + 1);
          lua.lua_rawseti(LState, -2, i + 1);
        }
        return;
      }
      if (typeof val === 'object') {
        lua.lua_newtable(LState);
        for (const k of Object.keys(val)) {
          lua.lua_pushstring(LState, to_luastring(k));
          pushJsValueToLua(LState, val[k], depth + 1);
          lua.lua_rawset(LState, -3);
        }
        return;
      }
      interop.push(LState, val);
    };

    lua.lua_pushjsfunction(L, (LState: any) => {
      const val = to_js(LState, 1);
      pushJsValueToLua(LState, val, 0);
      return 1;
    });
    lua.lua_setglobal(L, to_luastring('__brickla_to_lua'));

    // Expose Brickla Core Globals
    const globals = [
      { name: 'World', obj: apiInstance.World },
      { name: 'Player', obj: apiInstance.Player },
      { name: 'Players', obj: apiInstance.Players || apiInstance.Player },
      { name: 'Camera', obj: apiInstance.Camera },
      { name: 'Lighting', obj: apiInstance.Lighting },
      { name: 'Sound', obj: apiInstance.Sound },
      { name: 'Debris', obj: apiInstance.Debris },
      { name: 'Teams', obj: apiInstance.Teams },
      { name: 'Tween', obj: apiInstance.Tween },
      { name: 'Input', obj: apiInstance.Input },
      { name: 'Gui', obj: apiInstance.Gui },
      { name: 'vec3', obj: apiInstance.vec3 },
      { name: 'color', obj: apiInstance.color },
      { name: 'Color', obj: apiInstance.color },
      { name: 'Network', obj: apiInstance.Network },
      { name: 'Debug', obj: apiInstance.Debug },
      { name: 'JSON', obj: apiInstance.JSON },
      { name: 'InitialItems', obj: apiInstance.InitialItems },
      { name: 'delay', obj: apiInstance.delay },
      { name: 'wait', obj: apiInstance.delay },
      { name: 'spawn', obj: apiInstance.spawn },
      { name: 'setTimeout', obj: apiInstance.setTimeout },
      { name: 'setInterval', obj: apiInstance.setInterval },
      { name: 'clearTimeout', obj: apiInstance.clearTimeout },
      { name: 'clearInterval', obj: apiInstance.clearInterval },
      { name: 'Chat', obj: apiInstance.Chat },
      { name: 'say', obj: apiInstance.say },
      { name: 'game', obj: apiInstance.game },
      { name: 'workspace', obj: apiInstance.workspace || apiInstance.World },
      { name: 'Workspace', obj: apiInstance.workspace || apiInstance.World },
      { name: 'Enum', obj: apiInstance.Enum }
    ];

    // Additional Brickla globals (Instance, Sky, Mouse, Modules, Selection, ...)
    const known = new Set(globals.map(g => g.name).concat(['entity', 'tool', 'script', 'Tool', 'Script']));
    Object.keys(apiInstance).forEach(k => {
      if (!known.has(k) && (apiInstance as any)[k]) globals.push({ name: k, obj: (apiInstance as any)[k] });
    });

    globals.forEach(({ name, obj }) => {
      if (obj) {
        interop.push(L, obj);
        lua.lua_setglobal(L, to_luastring(name));
      }
    });

    if (apiInstance.entity) {
      interop.push(L, apiInstance.entity);
      lua.lua_setglobal(L, to_luastring('entity'));
      interop.push(L, apiInstance.entity);
      lua.lua_setglobal(L, to_luastring('tool'));
      interop.push(L, apiInstance.entity);
      lua.lua_setglobal(L, to_luastring('Tool'));
    }

    const scriptObj = apiInstance.script || {
      _isEntity: true,
      id: currentBlock?.id || 'script',
      name: currentBlock?.name || 'Script',
      Name: currentBlock?.name || 'Script',
      parent: apiInstance.entity,
      Parent: apiInstance.entity
    };
    interop.push(L, scriptObj);
    lua.lua_setglobal(L, to_luastring('script'));
    interop.push(L, scriptObj);
    lua.lua_setglobal(L, to_luastring('Script'));

    // Brickla Lua Runtime Prelude:
    // - Vector3 operator overloading (+, -, *, /, unary -, ==)
    // - Automatic conversion of JS arrays/objects to 1-indexed Lua tables (with _rawArray unwrapping)
    // - Utilities: math.clamp, math.round, math.lerp, math.sign, table.find, table.clear, table.clone, table.create, string.split
    // - Userdata stringification: __tostring calling toString() or name on JS objects
    const preludeScript = `
      local toLua = _G.__brickla_to_lua
      _G.__brickla_to_lua = nil

      if not _G.unpack and table.unpack then
        _G.unpack = table.unpack
      end

      -- Support calling say("hello") directly as function or table
      if _G.say then
        local sayMeta = debug and debug.getmetatable(_G.say)
        if sayMeta then
          sayMeta.__call = function(t, msg, ...)
            if type(t.chat) == "function" then
              return t.chat(msg, ...)
            elseif type(t.say) == "function" then
              return t.say(msg, ...)
            end
          end
        end
      end

      if not _G.workspace and _G.World then
        _G.workspace = _G.World
      end
      if not _G.Workspace and _G.World then
        _G.Workspace = _G.World
      end

      -- Math helpers
      math.clamp = function(n, minVal, maxVal)
        if n < minVal then return minVal end
        if n > maxVal then return maxVal end
        return n
      end

      math.round = function(n)
        if n >= 0 then return math.floor(n + 0.5) end
        return -math.floor(-n + 0.5)
      end

      math.lerp = function(a, b, t)
        return a + (b - a) * t
      end

      math.sign = function(n)
        if n > 0 then return 1 elseif n < 0 then return -1 else return 0 end
      end

      if not table.find then
        table.find = function(t, val)
          if type(t) ~= "table" then return nil end
          for i, v in ipairs(t) do
            if v == val then return i end
          end
          return nil
        end
      end

      if not table.clear then
        table.clear = function(t)
          if type(t) == "table" then
            for k in pairs(t) do t[k] = nil end
          end
        end
      end

      if not table.clone then
        table.clone = function(t)
          if type(t) ~= "table" then return t end
          local res = {}
          for k, v in pairs(t) do res[k] = v end
          return res
        end
      end

      if not table.create then
        table.create = function(count, val)
          local res = {}
          for i = 1, count do res[i] = val end
          return res
        end
      end

      if not string.split then
        string.split = function(str, sep)
          sep = sep or ","
          local fields = {}
          if sep == "" then
            for ch in string.gmatch(str, ".") do fields[#fields + 1] = ch end
            return fields
          end
          local start = 1
          while true do
            local i, j = string.find(str, sep, start, true)
            if not i then
              fields[#fields + 1] = string.sub(str, start)
              break
            end
            fields[#fields + 1] = string.sub(str, start, i - 1)
            start = j + 1
          end
          return fields
        end
      end

      local function jsArrayToLua(arr)
        if type(arr) == "table" then return arr end
        if not arr then return {} end
        local raw = arr._rawArray
        if raw then arr = raw end
        local t = {}
        local len = tonumber(arr.length) or 0
        for i = 0, len - 1 do
          t[i + 1] = arr[i]
        end
        return t
      end

      local function getSafeDt()
        local ok, d = pcall(function()
          if _G.World and type(_G.World.dt) == "number" and _G.World.dt > 0 then
            return _G.World.dt
          end
          return nil
        end)
        if ok and type(d) == "number" and d > 0 then
          return d
        end
        return 0.016666
      end

      local function wrapDtCallback(cb)
        if type(cb) ~= "function" then return cb end
        return function(...)
          local args = {...}
          if type(args[1]) == "number" and args[1] > 0 then
            return cb(table.unpack(args))
          end
          local dtVal = nil
          for i = 1, #args do
            if type(args[i]) == "number" and args[i] > 0 then
              dtVal = args[i]
              break
            end
          end
          if not dtVal then
            dtVal = getSafeDt()
          end
          return cb(dtVal, table.unpack(args, 2))
        end
      end

      local gMeta = getmetatable(_G)
      if not gMeta then
        gMeta = {}
        setmetatable(_G, gMeta)
      end
      local origGIndex = gMeta.__index
      gMeta.__index = function(t, k)
        if k == "dt" or k == "DT" or k == "deltaTime" or k == "DeltaTime" then
          return getSafeDt()
        end
        if type(origGIndex) == "function" then
          return origGIndex(t, k)
        elseif type(origGIndex) == "table" then
          return origGIndex[k]
        end
        return nil
      end

      local jsMeta = debug and debug.getmetatable(_G.World)

      if jsMeta then
        local origIndex = jsMeta.__index
        local isFnIndex = type(origIndex) == "function"

        jsMeta.__tostring = function(u)
          if type(u) == "userdata" then
            local ok, s = pcall(function()
              local ts = u.toString
              if type(ts) == "function" then
                return ts(u)
              end
              if u.name then return tostring(u.name) end
              if u.Name then return tostring(u.Name) end
              if u._id then return tostring(u._id) end
              return nil
            end)
            if ok and s ~= nil then return tostring(s) end
          end
          return "userdata"
        end

        local dtEventNames = {
          update = true,
          heartbeat = true,
          render = true,
          stepped = true,
          renderstepped = true
        }

        jsMeta.__index = function(u, k)
          if u == nil then return nil end
          local ok, v = pcall(function()
            if isFnIndex then
              return origIndex(u, k)
            else
              return origIndex and origIndex[k]
            end
          end)
          if k == "dt" or k == "DT" or k == "deltaTime" or k == "DeltaTime" then
            if ok and type(v) == "number" and v > 0 then
              return v
            end
            return getSafeDt()
          end
          if not ok or v == nil then return nil end

          if ((k == "tags" or k == "Tags" or k == "backpack" or k == "tools" or k == "Tools") and type(v) ~= "table") then
            return jsArrayToLua(v)
          end
          if k == "on" or k == "On" then
            return function(...)
              local args = {...}
              if type(args[1]) == "string" and dtEventNames[string.lower(args[1])] and type(args[2]) == "function" then
                args[2] = wrapDtCallback(args[2])
              elseif type(args[2]) == "string" and dtEventNames[string.lower(args[2])] and type(args[3]) == "function" then
                args[3] = wrapDtCallback(args[3])
              end
              return v(table.unpack(args))
            end
          end
          local isArrayMethod = (
            k == "findAll" or k == "FindAll" or
            k == "findByType" or k == "FindByType" or
            k == "findByTag" or k == "FindByTag" or
            k == "getAll" or k == "GetAll" or
            k == "getChildren" or k == "GetChildren" or
            k == "getDescendants" or k == "GetDescendants" or
            k == "getPartsInPart" or k == "GetPartsInPart" or
            k == "getPartBoundsInBox" or k == "GetPartBoundsInBox" or
            k == "getPartBoundsInRadius" or k == "GetPartBoundsInRadius" or
            k == "getTeams" or k == "GetTeams" or
            k == "getPlayers" or k == "GetPlayers" or
            k == "getTools" or k == "GetTools" or
            k == "getBackpack" or k == "GetBackpack" or
            k == "getComponents" or k == "GetComponents"
          )
          if isArrayMethod then
            return function(...) return jsArrayToLua(v(...)) end
          end
          if (k == "decode" or k == "Decode") and toLua then
            return function(...) return toLua(v(...)) end
          end
          return v
        end

        jsMeta.__add = function(a, b)
          local ax = type(a) == "number" and a or (a and tonumber(a.x) or 0)
          local ay = type(a) == "number" and a or (a and tonumber(a.y) or 0)
          local az = type(a) == "number" and a or (a and tonumber(a.z) or 0)
          local bx = type(b) == "number" and b or (b and tonumber(b.x) or 0)
          local by = type(b) == "number" and b or (b and tonumber(b.y) or 0)
          local bz = type(b) == "number" and b or (b and tonumber(b.z) or 0)
          return _G.vec3(ax + bx, ay + by, az + bz)
        end

        jsMeta.__sub = function(a, b)
          local ax = type(a) == "number" and a or (a and tonumber(a.x) or 0)
          local ay = type(a) == "number" and a or (a and tonumber(a.y) or 0)
          local az = type(a) == "number" and a or (a and tonumber(a.z) or 0)
          local bx = type(b) == "number" and b or (b and tonumber(b.x) or 0)
          local by = type(b) == "number" and b or (b and tonumber(b.y) or 0)
          local bz = type(b) == "number" and b or (b and tonumber(b.z) or 0)
          return _G.vec3(ax - bx, ay - by, az - bz)
        end

        jsMeta.__mul = function(a, b)
          if type(a) == "number" then
            local bx = b and tonumber(b.x) or 0
            local by = b and tonumber(b.y) or 0
            local bz = b and tonumber(b.z) or 0
            return _G.vec3(a * bx, a * by, a * bz)
          elseif type(b) == "number" then
            local ax = a and tonumber(a.x) or 0
            local ay = a and tonumber(a.y) or 0
            local az = a and tonumber(a.z) or 0
            return _G.vec3(ax * b, ay * b, az * b)
          else
            local ax = a and tonumber(a.x) or 0
            local ay = a and tonumber(a.y) or 0
            local az = a and tonumber(a.z) or 0
            local bx = b and tonumber(b.x) or 0
            local by = b and tonumber(b.y) or 0
            local bz = b and tonumber(b.z) or 0
            return _G.vec3(ax * bx, ay * by, az * bz)
          end
        end

        jsMeta.__div = function(a, b)
          if type(b) == "number" then
            if b == 0 then return _G.vec3(0, 0, 0) end
            local ax = a and tonumber(a.x) or 0
            local ay = a and tonumber(a.y) or 0
            local az = a and tonumber(a.z) or 0
            return _G.vec3(ax / b, ay / b, az / b)
          else
            local ax = a and tonumber(a.x) or 0
            local ay = a and tonumber(a.y) or 0
            local az = a and tonumber(a.z) or 0
            local bx = b and tonumber(b.x) or 1
            local by = b and tonumber(b.y) or 1
            local bz = b and tonumber(b.z) or 1
            return _G.vec3(
              ax / (bx ~= 0 and bx or 1),
              ay / (by ~= 0 and by or 1),
              az / (bz ~= 0 and bz or 1)
            )
          end
        end

        jsMeta.__unm = function(a)
          local ax = a and tonumber(a.x) or 0
          local ay = a and tonumber(a.y) or 0
          local az = a and tonumber(a.z) or 0
          return _G.vec3(-ax, -ay, -az)
        end

        jsMeta.__eq = function(a, b)
          if rawequal(a, b) then return true end
          if a == nil or b == nil then return false end
          if type(a) ~= "userdata" or type(b) ~= "userdata" then return false end
          local ok, res = pcall(function()
            local aIsVec = a and a._isVec3
            local bIsVec = b and b._isVec3
            if aIsVec and bIsVec then
              return tonumber(a.x) == tonumber(b.x) and tonumber(a.y) == tonumber(b.y) and tonumber(a.z) == tonumber(b.z)
            end

            local aIsCol = a and a._isColor
            local bIsCol = b and b._isColor
            if aIsCol and bIsCol then
              return tonumber(a.r) == tonumber(b.r) and tonumber(a.g) == tonumber(b.g) and tonumber(a.b) == tonumber(b.b)
            end

            local aId = a and a._id
            local bId = b and b._id
            if aId ~= nil and bId ~= nil then
              return tostring(aId) == tostring(bId)
            end
            return false
          end)
          return ok and res or false
        end
      end
    `;

    lauxlib.luaL_dostring(L, to_luastring(preludeScript));

    // Execute user script
    const result = lauxlib.luaL_dostring(L, to_luastring(codeToExecute));
    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTimeMs;

    if (!activeSession.scriptStatsMap) {
      activeSession.scriptStatsMap = new Map();
    }
    const prevStat = activeSession.scriptStatsMap.get(scriptId) || {
      id: scriptId,
      name: scriptName,
      parentName,
      runs: 0,
      errors: 0,
      lastRunAt: Date.now(),
      totalExecMs: 0,
      scope: scriptScope,
      peerRole
    };

    if (result !== lua.LUA_OK) {
      const errorMsg = to_js(L, -1);
      emitLog(`[Script Error] ${errorMsg}`, 'error');
      lua.lua_pop(L, 1);
      activeSession.scriptStatsMap.set(scriptId, {
        ...prevStat,
        scope: scriptScope,
        peerRole,
        runs: prevStat.runs + 1,
        errors: prevStat.errors + 1,
        lastRunAt: Date.now(),
        lastError: String(errorMsg),
        totalExecMs: prevStat.totalExecMs + Math.max(0.05, elapsedMs)
      });
    } else {
      activeSession.scriptStatsMap.set(scriptId, {
        ...prevStat,
        scope: scriptScope,
        peerRole,
        runs: prevStat.runs + 1,
        lastRunAt: Date.now(),
        totalExecMs: prevStat.totalExecMs + Math.max(0.05, elapsedMs)
      });
    }
    } finally {
      activeSession.luaWatchdogDepth = prevWatchdogDepth;
      activeSession.luaWatchdogDeadline = prevWatchdogDeadline;
      activeSession.luaWatchdogLastSeenAt = prevWatchdogLastSeenAt;
      const isEphemeralRun = triggerEvent === 'touch' || scriptId === 'command_line';
      if (isEphemeralRun && (activeSession._luaCallbackRefCount || 0) === refCountBeforeRun) {
        const idx = activeSession.activeLuaStates?.indexOf(closeLuaState) ?? -1;
        if (idx >= 0) activeSession.activeLuaStates?.splice(idx, 1);
        closeLuaState();
      }
    }
  } catch (err: any) {
    emitLog(`[System Error] ${err.message || String(err)}`, 'error');
    console.error(err);
  } finally {
    activeSession.scriptExecutionScope = prevScope;
    activeSession.scriptExecutionId = prevScriptId;
    activeSession.scriptExecutionName = prevScriptName;
    activeSession._scriptSpawnSeq = prevSpawnSeq;
  }
}
