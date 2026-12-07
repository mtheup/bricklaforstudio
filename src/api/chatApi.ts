/**
 * Brickla Chat API & Detection Engine
 * 
 * Provides classic Roblox/Brickla-style chat scripting capabilities:
 * - game:GetService("Chat") / global Chat / global say / say.chat("...")
 * - Chat:Chat(partOrCharacter, message, color) -> 3D speech bubble over player or part
 * - Chat.say("...") / say.chat("...") / say("...") -> player speech
 * - Chat.sendSystemMessage(message, color) -> system broadcast
 * - player.Chatted:Connect(function(msg) ... end) -> classic player chatted event
 * - Players.Chatted:Connect(function(player, msg) ... end) -> global players chatted event
 * - Chat.detect(patternOrKeyword, callback) -> automatic keyword/regex/Lua pattern detector
 * - Chat.onCommand(commandName, callback) -> command handler (supports :, /, !, or bare commands)
 * - Chat.listen(predicateOrPattern, callback) -> flexible conditional chat detector
 * - Chat:FilterStringForPlayer(text, player) / Chat.filter(text) -> profanity filter
 * - Chat:GetHistory() / Chat:Clear()
 */

import { filterProfanityLocal } from '../services/filterService';
import {
  activeSession,
  bindMethod,
  callLuaCallback,
  registerCallbackScope,
  pushDevConsoleLog
} from './GameApiBridge';
import { playerRegistry } from './playersApi';

export interface ChatMessageEntry {
  sender: string;
  text: string;
  senderUid?: string;
  time: string;
  isSystem?: boolean;
  color?: string;
  senderColor?: string;
}

export interface ChatDetectorEntry {
  id: string;
  kind: 'command' | 'pattern' | 'keyword' | 'predicate';
  pattern?: string | RegExp;
  commandName?: string | string[];
  predicate?: (text: string, player: any) => boolean;
  callback: Function;
  scope?: string;
  scriptName?: string;
}

export const CHAT_COLOR_PRESETS: Record<string, string> = {
  white: '#ffffff',
  blue: '#42a5f5',
  green: '#66bb6a',
  red: '#ef5350',
  yellow: '#fbc02d',
  gold: '#ffcc00',
  purple: '#ab47bc',
  orange: '#ffa726',
  cyan: '#26c6da',
  pink: '#ec407a',
  grey: '#bdbdbd',
  gray: '#bdbdbd'
};

export function resolveChatColor(colorVal?: any, fallback = '#ffffff'): string {
  if (!colorVal) return fallback;
  if (typeof colorVal === 'string') {
    const trimmed = colorVal.trim();
    if (trimmed.startsWith('#')) return trimmed;
    const lower = trimmed.toLowerCase();
    if (CHAT_COLOR_PRESETS[lower]) return CHAT_COLOR_PRESETS[lower];
    return trimmed;
  }
  if (typeof colorVal === 'object') {
    if (typeof colorVal.hex === 'string') return colorVal.hex;
    if (typeof colorVal.toHex === 'function') return colorVal.toHex();
    const r = Math.round(Number(colorVal.r ?? colorVal.x ?? 255));
    const g = Math.round(Number(colorVal.g ?? colorVal.y ?? 255));
    const b = Math.round(Number(colorVal.b ?? colorVal.z ?? 255));
    const clamp255 = (v: number) => Math.max(0, Math.min(255, isNaN(v) ? 255 : v));
    const toHex2 = (n: number) => clamp255(n).toString(16).padStart(2, '0');
    return `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;
  }
  return fallback;
}

export function convertLuaPatternToRegex(pattern: string): RegExp {
  let p = pattern;
  // Replace Lua character classes if prefixed with %
  p = p
    .replace(/(^|[^\\])%a/g, '$1[a-zA-Z]')
    .replace(/(^|[^\\])%c/g, '$1[\\x00-\\x1f\\x7f]')
    .replace(/(^|[^\\])%d/g, '$1\\d')
    .replace(/(^|[^\\])%l/g, '$1[a-z]')
    .replace(/(^|[^\\])%p/g, '$1[!"#$%&\'()*+,\\-./:;<=>?@[\\\\\\]^_`{|}~]')
    .replace(/(^|[^\\])%s/g, '$1\\s')
    .replace(/(^|[^\\])%u/g, '$1[A-Z]')
    .replace(/(^|[^\\])%w/g, '$1[a-zA-Z0-9]')
    .replace(/(^|[^\\])%x/g, '$1[0-9a-fA-F]')
    .replace(/(^|[^\\])%A/g, '$1[^a-zA-Z]')
    .replace(/(^|[^\\])%D/g, '$1[^\\d]')
    .replace(/(^|[^\\])%S/g, '$1[^\\s]')
    .replace(/(^|[^\\])%W/g, '$1[^a-zA-Z0-9]')
    .replace(/(^|[^\\])%%/g, '$1%');

  try {
    return new RegExp(p, 'i');
  } catch {
    // If invalid regex, escape special characters and match as literal
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(escaped, 'i');
  }
}

export const createSignal = (eventName: string, hostObj?: any) => {
  const listeners: Function[] = [];
  const sig: any = {
    _isSignal: true,
    name: eventName,
    fire: (...args: any[]) => {
      [...listeners].forEach(cb => {
        try {
          callLuaCallback(cb, ...args);
        } catch (err) {
          console.error(`[Signal ${eventName}] error:`, err);
        }
      });
    }
  };
  sig.Fire = sig.fire;
  sig.connect = bindMethod(sig, (selfArg: any, cbArg?: any) => {
    const cb = typeof selfArg === 'function' ? selfArg : cbArg;
    if (typeof cb === 'function') {
      registerCallbackScope(cb);
      listeners.push(cb);
      const disconnect = () => {
        const idx = listeners.indexOf(cb);
        if (idx >= 0) listeners.splice(idx, 1);
      };
      return {
        disconnect,
        Disconnect: disconnect
      };
    }
    return { disconnect: () => {}, Disconnect: () => {} };
  });
  sig.Connect = sig.connect;
  return sig;
};

function getChatDetectors(): ChatDetectorEntry[] {
  if (!activeSession.chatDetectors) {
    activeSession.chatDetectors = [];
  }
  return activeSession.chatDetectors;
}

function getChatHistoryList(): ChatMessageEntry[] {
  if (!activeSession.chatHistory) {
    activeSession.chatHistory = [];
  }
  return activeSession.chatHistory;
}

/**
 * Dispatches an incoming or outgoing chat message to all registered
 * listeners, signals, and detectors.
 */
export function dispatchChatMessage(
  senderName: string,
  text: string,
  senderUid?: string,
  meta?: { isSystem?: boolean; color?: string; senderColor?: string; time?: string }
) {
  const cleanText = String(text ?? '').trim();
  if (!cleanText && !meta?.isSystem) return;

  const msgTime = meta?.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const entry: ChatMessageEntry = {
    sender: senderName || 'Player',
    text: cleanText,
    senderUid,
    time: msgTime,
    isSystem: Boolean(meta?.isSystem),
    color: meta?.color,
    senderColor: meta?.senderColor
  };

  if (!activeSession.chatHistory) activeSession.chatHistory = [];
  activeSession.chatHistory.push(entry);
  if (activeSession.chatHistory.length > 200) {
    activeSession.chatHistory.shift();
  }

  // Resolve sender Player object
  let senderPlayer: any = null;
  if (senderUid) {
    senderPlayer = playerRegistry.get(senderUid);
  }
  if (!senderPlayer && senderName) {
    senderPlayer = playerRegistry.find(senderName);
  }
  if (!senderPlayer) {
    senderPlayer = activeSession.localPlayerInstance;
  }

  // 1. Fire player's individual .Chatted signal
  if (senderPlayer) {
    try {
      if (senderPlayer.Chatted?.fire) {
        senderPlayer.Chatted.fire(cleanText);
      }
      if (typeof senderPlayer._fireEvent === 'function') {
        senderPlayer._fireEvent('chatted', cleanText);
      }
    } catch (err) {
      console.warn('[Chat] player.Chatted dispatch error:', err);
    }
  }

  // 2. Fire global Players.Chatted signal
  if (activeSession.playersChattedSignal?.fire) {
    try {
      activeSession.playersChattedSignal.fire(senderPlayer, cleanText);
    } catch (err) {
      console.warn('[Chat] Players.Chatted dispatch error:', err);
    }
  }

  // 3. Fire Chat.Chatted signal
  if (activeSession.chatServiceChattedSignal?.fire) {
    try {
      activeSession.chatServiceChattedSignal.fire(senderPlayer, cleanText);
    } catch (err) {
      console.warn('[Chat] Chat.Chatted dispatch error:', err);
    }
  }

  // 4. Run through registered detectors (keywords, commands, patterns, predicates)
  const detectors: ChatDetectorEntry[] = activeSession.chatDetectors || [];
  for (const det of [...detectors]) {
    try {
      if (det.kind === 'command' && det.commandName) {
        // Parse message: remove leading colon, slash, or exclamation if present
        const trimmed = cleanText.trim();
        const parts = trimmed.split(/\s+/);
        const firstToken = parts[0] || '';
        const normalizedFirst = firstToken.replace(/^[:/!]/, '').toLowerCase();

        const cmdList = Array.isArray(det.commandName) ? det.commandName : [det.commandName];
        const matches = cmdList.some(c => {
          const normCmd = String(c).trim().replace(/^[:/!]/, '').toLowerCase();
          return normCmd === normalizedFirst;
        });

        if (matches) {
          const rawArgs = parts.slice(1);
          // Create 1-indexed args array for Lua compatibility
          const argsTable: any = [...rawArgs];
          rawArgs.forEach((a, i) => {
            argsTable[i + 1] = a;
          });
          argsTable.raw = rawArgs.join(' ');
          argsTable.command = normalizedFirst;

          callLuaCallback(det.callback, senderPlayer, argsTable, cleanText, normalizedFirst);
        }
      } else if (det.kind === 'pattern' && det.pattern) {
        const regex = typeof det.pattern === 'string' ? convertLuaPatternToRegex(det.pattern) : det.pattern;
        const match = regex.exec(cleanText);
        if (match) {
          const captures = match.length > 1 ? Array.from(match).slice(1) : [match[0]];
          callLuaCallback(det.callback, senderPlayer, ...captures, cleanText);
        }
      } else if (det.kind === 'keyword' && det.pattern) {
        const kw = String(det.pattern).toLowerCase();
        if (cleanText.toLowerCase().includes(kw)) {
          callLuaCallback(det.callback, senderPlayer, kw, cleanText);
        }
      } else if (det.kind === 'predicate' && typeof det.predicate === 'function') {
        const result = det.predicate(cleanText, senderPlayer);
        if (result) {
          callLuaCallback(det.callback, senderPlayer, cleanText, result);
        }
      }
    } catch (err: any) {
      pushDevConsoleLog(`[Chat Detector Error] ${err?.message || err}`, 'error', 'server', det.scriptName);
    }
  }
}

/**
 * Creates the classic Roblox / Brickla Chat Service.
 */
export function createChatService(ctx: {
  localPlayer: any;
  Players: any;
  World: any;
  logOutput: (msg: string) => void;
}) {
  const { localPlayer, Players, World, logOutput } = ctx;

  const chatServiceChattedSignal = createSignal('chatted');
  activeSession.chatServiceChattedSignal = chatServiceChattedSignal;

  const Chat: any = {
    _id: 'ChatService',
    _isService: true,
    name: 'Chat',
    Name: 'Chat',
    Chatted: chatServiceChattedSignal,
    chatted: chatServiceChattedSignal,
    ChatColor: {
      White: 'white',
      Blue: 'blue',
      Green: 'green',
      Red: 'red',
      Yellow: 'yellow',
      Gold: 'gold',
      Purple: 'purple',
      Orange: 'orange',
      Cyan: 'cyan',
      Pink: 'pink'
    },
    toString: () => '[Service: Chat]'
  };

  /**
   * Chat:Chat(partOrCharacter, message, chatColor)
   * Classic Roblox method to create a 3D speech bubble over a Part or Character model.
   */
  Chat.chat = bindMethod(Chat, (partOrCharArg: any, messageArg?: any, colorArg?: any) => {
    let target = partOrCharArg;
    let message = messageArg;
    let color = colorArg;

    // Handle single-argument or rearranged calls: Chat:Chat("hello")
    if (typeof target === 'string' && message === undefined) {
      message = target;
      target = localPlayer;
    }

    const cleanMsg = String(message ?? '').trim();
    if (!cleanMsg) return;

    const resolvedColor = resolveChatColor(color, '#ffffff');

    // Determine target entity / position
    let targetPlayer: any = null;
    let targetEntity: any = null;
    let speakerName = localPlayer.name || 'Player';
    let speakerUid = localPlayer.uid || 'local';

    if (!target || target === localPlayer || target._id === 'PlayerLocal') {
      targetPlayer = localPlayer;
      speakerName = localPlayer.name;
      speakerUid = localPlayer.uid;
    } else if (target._isRemotePlayer || target.uid || target._uid) {
      targetPlayer = target;
      speakerName = target.name || target.displayName || 'Player';
      speakerUid = target.uid || target._uid;
    } else if (target.character || target.Character) {
      targetPlayer = target;
      speakerName = target.name || 'Player';
      speakerUid = target.uid || target._uid;
    } else if (target._player) {
      targetPlayer = target._player;
      speakerName = targetPlayer.name || 'Player';
      speakerUid = targetPlayer.uid || targetPlayer._uid;
    } else if (target._isEntity || target.id || target._id) {
      targetEntity = target;
      speakerName = target.name || target.Name || 'Part';
    }

    // Trigger bubble in Canvas
    if (activeSession.onChatBubble && (targetPlayer || targetEntity)) {
      activeSession.onChatBubble(targetPlayer || targetEntity, cleanMsg, 5000, resolvedColor);
    }

    // Send through message dispatcher / UI log
    if (activeSession.onSendChatMessage) {
      activeSession.onSendChatMessage(cleanMsg, speakerName, speakerUid, false, resolvedColor, targetPlayer || targetEntity);
    } else {
      dispatchChatMessage(speakerName, cleanMsg, speakerUid, { color: resolvedColor });
    }
  });
  Chat.Chat = Chat.chat;

  /**
   * Chat:Say(message) / Chat.say(message)
   * Sends a message into chat as the local player / current executing player.
   */
  Chat.say = bindMethod(Chat, (messageArg: any, targetArg?: any) => {
    const text = String(messageArg ?? '').trim();
    if (!text) return;
    Chat.chat(targetArg || localPlayer, text);
  });
  Chat.Say = Chat.say;
  Chat.sendMessage = Chat.say;
  Chat.SendMessage = Chat.say;

  /**
   * Chat:SendSystemMessage(message, color)
   * Broadcasts / logs a system notification in the chat window with custom color.
   */
  Chat.sendSystemMessage = bindMethod(Chat, (messageArg: any, colorArg?: any) => {
    const text = String(messageArg ?? '').trim();
    if (!text) return;
    const color = resolveChatColor(colorArg, '#ffcc00');
    if (activeSession.onSendChatMessage) {
      activeSession.onSendChatMessage(text, 'System', undefined, true, color);
    } else {
      dispatchChatMessage('System', text, undefined, { isSystem: true, color });
    }
  });
  Chat.SendSystemMessage = Chat.sendSystemMessage;
  Chat.systemMessage = Chat.sendSystemMessage;
  Chat.SystemMessage = Chat.sendSystemMessage;
  Chat.broadcast = Chat.sendSystemMessage;
  Chat.Broadcast = Chat.sendSystemMessage;
  Chat.system = Chat.sendSystemMessage;
  Chat.System = Chat.sendSystemMessage;

  /**
   * Chat:FilterStringForPlayer(text, player)
   * Filters offensive text using local moderation profanity filter.
   */
  Chat.filterStringForPlayer = bindMethod(Chat, (textArg: any, _playerArg?: any) => {
    const str = String(textArg ?? '');
    const res = filterProfanityLocal(str);
    return res.filtered;
  });
  Chat.FilterStringForPlayer = Chat.filterStringForPlayer;
  Chat.filter = Chat.filterStringForPlayer;
  Chat.Filter = Chat.filterStringForPlayer;

  /**
   * Chat.detect(patternOrKeyword, callback)
   * General chat detector function!
   * Listens for incoming chat messages matching a string keyword, regex, or Lua pattern.
   * Returns a subscription handle with :Disconnect()
   */
  Chat.detect = bindMethod(Chat, (patternOrKeywordArg: any, callbackArg?: any) => {
    const cb = typeof patternOrKeywordArg === 'function' ? patternOrKeywordArg : callbackArg;
    const pat = typeof patternOrKeywordArg === 'function' ? '' : patternOrKeywordArg;

    if (typeof cb !== 'function') {
      logOutput('[Warn] Chat.detect: callback must be a function.');
      return { disconnect: () => {}, Disconnect: () => {} };
    }
    registerCallbackScope(cb);

    const detId = 'det_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const isPatternRegex = typeof pat === 'string' && /[\\^$*+?.()|[\]{}]|%[adslpuwxADSLPUWX%]/.test(pat);

    const entry: ChatDetectorEntry = {
      id: detId,
      kind: isPatternRegex ? 'pattern' : 'keyword',
      pattern: isPatternRegex ? convertLuaPatternToRegex(String(pat)) : String(pat),
      callback: cb,
      scope: activeSession.scriptExecutionScope,
      scriptName: activeSession.scriptExecutionName
    };

    if (!activeSession.chatDetectors) activeSession.chatDetectors = [];
    activeSession.chatDetectors.push(entry);

    const disconnect = () => {
      const list = activeSession.chatDetectors || [];
      const idx = list.findIndex((d: ChatDetectorEntry) => d.id === detId);
      if (idx >= 0) list.splice(idx, 1);
    };

    return {
      disconnect,
      Disconnect: disconnect
    };
  });
  Chat.Detect = Chat.detect;

  /**
   * Chat.onCommand(commandName, callback)
   * Dedicated command detector!
   * Matches commands like ':fly', '/fly', '!fly', or 'fly'.
   * Passes (player, argsTable, rawMessage, commandName).
   */
  Chat.onCommand = bindMethod(Chat, (commandNameArg: any, callbackArg?: any) => {
    const cb = typeof commandNameArg === 'function' ? commandNameArg : callbackArg;
    const cmd = typeof commandNameArg === 'function' ? 'help' : commandNameArg;

    if (typeof cb !== 'function') {
      logOutput('[Warn] Chat.onCommand: callback must be a function.');
      return { disconnect: () => {}, Disconnect: () => {} };
    }
    registerCallbackScope(cb);

    const detId = 'cmd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const entry: ChatDetectorEntry = {
      id: detId,
      kind: 'command',
      commandName: cmd,
      callback: cb,
      scope: activeSession.scriptExecutionScope,
      scriptName: activeSession.scriptExecutionName
    };

    if (!activeSession.chatDetectors) activeSession.chatDetectors = [];
    activeSession.chatDetectors.push(entry);

    const disconnect = () => {
      const list = activeSession.chatDetectors || [];
      const idx = list.findIndex((d: ChatDetectorEntry) => d.id === detId);
      if (idx >= 0) list.splice(idx, 1);
    };

    return {
      disconnect,
      Disconnect: disconnect
    };
  });
  Chat.OnCommand = Chat.onCommand;

  /**
   * Chat.listen(predicateOrPattern, callback)
   * General chat listener that checks custom predicate or pattern.
   */
  Chat.listen = bindMethod(Chat, (predArg: any, callbackArg?: any) => {
    if (typeof predArg === 'function' && typeof callbackArg === 'function') {
      registerCallbackScope(callbackArg);
      const detId = 'lis_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      const entry: ChatDetectorEntry = {
        id: detId,
        kind: 'predicate',
        predicate: predArg,
        callback: callbackArg,
        scope: activeSession.scriptExecutionScope,
        scriptName: activeSession.scriptExecutionName
      };
      if (!activeSession.chatDetectors) activeSession.chatDetectors = [];
      activeSession.chatDetectors.push(entry);
      const disconnect = () => {
        const list = activeSession.chatDetectors || [];
        const idx = list.findIndex((d: ChatDetectorEntry) => d.id === detId);
        if (idx >= 0) list.splice(idx, 1);
      };
      return { disconnect, Disconnect: disconnect };
    }
    return Chat.detect(predArg, callbackArg);
  });
  Chat.Listen = Chat.listen;

  /**
   * Chat.onChatted(callback) / Chat.onMessage(callback)
   */
  Chat.onChatted = bindMethod(Chat, (cb: any) => {
    return chatServiceChattedSignal.connect(cb);
  });
  Chat.OnChatted = Chat.onChatted;
  Chat.onMessage = Chat.onChatted;
  Chat.OnMessage = Chat.onChatted;

  /**
   * Chat:GetHistory() / Chat.getHistory()
   */
  Chat.getHistory = bindMethod(Chat, () => {
    return (activeSession.chatHistory || []).map((h: any) => ({ ...h }));
  });
  Chat.GetHistory = Chat.getHistory;
  Object.defineProperty(Chat, 'history', {
    get: () => Chat.getHistory(),
    enumerable: true
  });

  /**
   * Chat:Clear() / Chat.clear()
   */
  Chat.clear = bindMethod(Chat, () => {
    activeSession.chatHistory = [];
    if (activeSession.onClearChat) {
      activeSession.onClearChat();
    }
  });
  Chat.Clear = Chat.clear;

  return Chat;
}

/**
 * Creates the global `say` table and callable function requested by the user:
 * e.g. say.chat("Hello!"), say("Hello!"), say.detect("help", cb), say.onCommand(":fly", cb)
 */
export function createSayGlobal(chatService: any) {
  const sayHandler: any = (msg: any, target?: any) => {
    return chatService.say(msg, target);
  };

  const sayProps: any = {
    _id: 'SayChatGlobal',
    _call: (msg: any, target?: any) => chatService.say(msg, target),
    chat: bindMethod(null, (msg: any, target?: any) => chatService.say(msg, target)),
    Chat: bindMethod(null, (msg: any, target?: any) => chatService.say(msg, target)),
    say: bindMethod(null, (msg: any, target?: any) => chatService.say(msg, target)),
    Say: bindMethod(null, (msg: any, target?: any) => chatService.say(msg, target)),
    bubble: bindMethod(null, (part: any, msg: any, color?: any) => chatService.chat(part, msg, color)),
    Bubble: bindMethod(null, (part: any, msg: any, color?: any) => chatService.chat(part, msg, color)),
    system: bindMethod(null, (msg: any, color?: any) => chatService.sendSystemMessage(msg, color)),
    System: bindMethod(null, (msg: any, color?: any) => chatService.sendSystemMessage(msg, color)),
    broadcast: bindMethod(null, (msg: any, color?: any) => chatService.sendSystemMessage(msg, color)),
    Broadcast: bindMethod(null, (msg: any, color?: any) => chatService.sendSystemMessage(msg, color)),
    detect: bindMethod(null, (pattern: any, cb: any) => chatService.detect(pattern, cb)),
    Detect: bindMethod(null, (pattern: any, cb: any) => chatService.detect(pattern, cb)),
    onCommand: bindMethod(null, (cmd: any, cb: any) => chatService.onCommand(cmd, cb)),
    OnCommand: bindMethod(null, (cmd: any, cb: any) => chatService.onCommand(cmd, cb)),
    listen: bindMethod(null, (pred: any, cb: any) => chatService.listen(pred, cb)),
    Listen: bindMethod(null, (pred: any, cb: any) => chatService.listen(pred, cb)),
    filter: bindMethod(null, (text: any) => chatService.filter(text)),
    Filter: bindMethod(null, (text: any) => chatService.filter(text)),
    clear: bindMethod(null, () => chatService.clear()),
    Clear: bindMethod(null, () => chatService.clear()),
    toString: () => '[Say Global Table]'
  };

  return Object.assign(sayHandler, sayProps);
}

/**
 * Creates the classic Roblox `game` data model global.
 * Allows `local Chat = game:GetService("Chat")`, `game.Players`, `game.Workspace`, etc.
 */
export function createGameGlobal(services: Record<string, any>) {
  const gameObj: any = {
    _id: 'GameDataModel',
    _isGame: true,
    Name: 'Game',
    name: 'Game',
    get Workspace() { return services.World || services.Workspace; },
    get workspace() { return services.World || services.Workspace; },
    get Players() { return services.Players; },
    get players() { return services.Players; },
    get Lighting() { return services.Lighting; },
    get lighting() { return services.Lighting; },
    get SoundService() { return services.Sound; },
    get Sound() { return services.Sound; },
    get sound() { return services.Sound; },
    get Chat() { return services.Chat; },
    get chat() { return services.Chat; },
    get Teams() { return services.Teams; },
    get teams() { return services.Teams; },
    get TweenService() { return services.Tween; },
    get Tween() { return services.Tween; },
    get tween() { return services.Tween; },
    get Debris() { return services.Debris; },
    get debris() { return services.Debris; },
    get UserInputService() { return services.Input; },
    get Input() { return services.Input; },
    get GuiService() { return services.Gui; },
    get Gui() { return services.Gui; },
    get RunService() { return services.World; },
    GetService: bindMethod(null, (nameArg: any) => {
      const name = String(nameArg ?? '').trim().toLowerCase();
      if (name === 'chat') return services.Chat;
      if (name === 'players' || name === 'player') return services.Players;
      if (name === 'workspace' || name === 'world') return services.World || services.Workspace;
      if (name === 'lighting') return services.Lighting;
      if (name === 'soundservice' || name === 'sound') return services.Sound;
      if (name === 'teams' || name === 'team') return services.Teams;
      if (name === 'tweenservice' || name === 'tween') return services.Tween;
      if (name === 'debris') return services.Debris;
      if (name === 'userinputservice' || name === 'input') return services.Input;
      if (name === 'guiservice' || name === 'gui') return services.Gui;
      if (name === 'runservice') return services.World;
      return (services as any)[nameArg] || null;
    }),
    getService: bindMethod(null, (nameArg: any) => gameObj.GetService(nameArg)),
    FindService: bindMethod(null, (nameArg: any) => gameObj.GetService(nameArg)),
    findService: bindMethod(null, (nameArg: any) => gameObj.GetService(nameArg)),
    toString: () => '[DataModel: Game]'
  };

  return gameObj;
}
