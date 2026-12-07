import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { Block } from '../types';
import { createGuiApi, getGuiOverlayContainer, setGuiElementProp } from './guiScriptEngine';
import { clamp, logAntiCheatEvent } from './antiCheat';
import { studsToUnits, unitsToStuds } from '../../Engine/constants';
import { resolveUploadedAssetById, resolveBricklaAsset } from '../services/assetService';
import { cancelPendingAudio, cancelAllPendingAudio, playAudioWithUnlock } from '../utils/audioPlayback';
import {
  installExtendedApi,
  extendEntity,
  classIsA,
  resetExtendedRuntime,
  stepExtended,
  gateEntityPointer,
  handleNetworkEnvelope,
  spawnForceField,
  removeForceFieldsForPlayer,
  isPlayerForceFieldedByUid,
  isLocalForceFielded,
  type ExtendedRuntime
} from './extendedApi';
import {
  assertScope,
  bindCallbackContext,
  emitScopedWarningOnce,
  getCallbackContext,
  resetScopeWarnings,
  type ApiScopeKind
} from './scopePolicy';
import { playerStateStore } from '../runtime/playerStateStore';
import { playerRegistry } from './playersApi';
import {
  encodeNetArgs,
  decodeNetArgs,
  isReservedNetChannel,
  type CodecDeps
} from './networkCodec';
import {
  classifyScriptBlock,
  computeShouldRunAtStartup,
  scriptReplicationService
} from '../services/scriptReplicationService';
import {
  createChatService,
  createSayGlobal,
  createGameGlobal,
  dispatchChatMessage,
  createSignal as createSignalUtil
} from './chatApi';

const _sharedRayEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _sharedRayQuat = new THREE.Quaternion();
const _sharedRayInvQuat = new THREE.Quaternion();
const _sharedRayVecA = new THREE.Vector3();
const _sharedRayVecB = new THREE.Vector3();

// Helper for type checking
const ensureNumber = (val: any, fallback: number): number => {
  const n = Number(val);
  return isNaN(n) ? fallback : n;
};

const ensureString = (val: any, fallback: string): string => {
  return typeof val === 'string' ? val : fallback;
};

export interface RuntimeSession {
  wrappedBlocksMap: Map<string, any>;
  activeWrappedBlocks: any[];
  keysDown: Set<string>;
  mouseState: {
    isDown: boolean;
    button: number;
    x: number;
    y: number;
    hitPoint: { x: number; y: number; z: number } | null;
    hitEntity: any | null;
  };
  globalEvents: { [key: string]: Function[] };
  worldUpdateCallbacks: Function[];
  inputListeners: {
    mouseDown: Function[];
    mouseUp: Function[];
    mouseMove: Function[];
    keyDown: Function[];
    keyUp: Function[];
  };
  guiListeners?: { elementId: string; el?: HTMLElement | null; eventName: string; handler: any; rawCallback?: any }[];
  activeTimers: any[];
  timeScale: number;
  lastDt: number;
  isPaused: boolean;
  reloadCallback?: () => void;
  travelToCallback?: (sequentialId: number | string, spawnName?: string) => void;
  cameraState: {
    type: 'follow' | 'fixed' | 'scriptable';
    subject: any;
    position: { x: number; y: number; z: number };
    rotation: { x: number; y: number; z: number };
    fov: number;
    shakeIntensity: number;
    shakeDuration: number;
    shakeElapsed: number;
    lookAtTarget?: { x: number; y: number; z: number } | null;
  };
  lighting: {
    brightness: number;
    ambient: string;
    time: number;
    fogColor: string;
    fogStart: number;
    fogEnd: number;
    skyColor: string;
    onChangeCallbacks?: Array<() => void>;
  };
  zones: Array<{
    id: string;
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
    playersInside: Set<string>;
    onEnter: Function[];
    onLeave: Function[];
    entity: any;
    isDestroyed: boolean;
  }>;
  tweens: Array<{
    id: string;
    target: any;
    props: Record<string, any>;
    startProps: Record<string, any>;
    duration: number;
    elapsed: number;
    easing: string;
    onComplete?: Function;
    active: boolean;
  }>;
  cursorState: {
    visible: boolean;
    locked: boolean;
  };
  onCursorStateChange?: (state: { visible: boolean; locked: boolean }) => void;
  onCameraStateChange?: () => void;
  playerBackpack?: Block[];
  onBackpackChange?: (backpack: Block[]) => void;
  equippedTool?: Block | null;
  localLastToolSwing?: number;
  onEquippedToolChange?: (tool: Block | null) => void;
  onDropToolCallback?: (tool: Block) => void;
  localPlayerState?: {
    getHealth: () => number;
    setHealth: (h: number) => void;
    getWalkSpeed: () => number;
    setWalkSpeed: (s: number) => void;
    getPosition?: () => { x: number; y: number; z: number };
  };
  localPlayerAvatar?: {
    headColor: string;
    torsoColor: string;
    leftArmColor?: string;
    rightArmColor?: string;
    leftLegColor?: string;
    rightLegColor?: string;
    legsColor: string;
    shirtUrl?: string;
    faceUrl?: string;
    hatModelUrl?: string | null;
  };
  localPlayerTeam?: any;
  localPlayerCheckpoint?: number;
  lastCheckpointEntity?: any;
  localPlayerJumpPower?: number;
  localPlayerScale?: number;
  localPlayerSitting?: boolean;
  localPlayerMaxHealth?: number;
  localPlayerHealth?: number;
  spawnProtectionUntil?: number;
  localPlayerInstance?: any;
  initializedBlockScripts?: Set<string>;
  logOutputCallback?: (msg: string) => void;
  checkpointsMap?: Map<number, { x: number; y: number; z: number }>;
  teamsMap?: Map<string, any>;
  teleportPlayerCallback?: (pos: { x: number; y: number; z: number }) => void;
  respawnPlayerCallback?: () => void;
  createCharacterModel?: (playerObj: any) => any;
  onAvatarChangeCallbacks?: Function[];
  onTeamChangeCallbacks?: Function[];
  onTeamsListChangeCallbacks?: Array<(teams: any[]) => void>;
  onCheckpointChangeCallbacks?: Function[];
  onSitChangeCallbacks?: Function[];
  getRemotePlayers?: () => any[];
  sendNetworkMessage?: (name: string, data: any) => void;
  sendNetworkMessageToUid?: (uid: string, name: string, data: any) => void;
  sendPhysicsImpulse?: (blockId: string, impulse: { x: number; y: number; z: number }, point?: { x: number; y: number; z: number }) => void;
  sendPhysicsSync?: (states: any[]) => void;
  prePhysicsPlayerTick?: (dt: number) => void;
  spawnExplosionVisual?: (pos: { x: number; y: number; z: number }, radius?: number) => void;
  physicsEngine?: any;
  p2pManager?: any;
  networkListeners: { [key: string]: Function[] };
  networkHandlers?: Record<string, Function>;
  scopedNetworkListeners?: {
    server: Record<string, Function[]>;
    client: Record<string, Function[]>;
  };
  pendingAskRequests?: Map<string, { cb?: Function; timer: any; resolve?: (val: any) => void; reject?: (err: any) => void }>;
  networkMessageSignals?: any[];
  playerAddedSignals?: any[];
  playerRemovingSignals?: any[];
  leaderstats?: Record<string, string | number>;
  onLeaderstatsChangeCallbacks?: Array<(stats: Record<string, string | number>) => void>;
  zoneListeners?: any[];
  pickupWorldToolCallback?: (tool: Block) => void;
  masterVolume?: number;
  activeAudioElements?: Set<{ audio: HTMLAudioElement; getVolume: () => number }>;
  raycastFromMouseCallback?: () => any;
  onSendNotification?: (notif: {
    title: string;
    text: string;
    image?: string;
    duration?: number;
    onClick?: () => void;
  }) => void;
  pendingTeleport?: { x: number; y: number; z: number } | null;
  devConsoleLogs?: DevConsoleLogEntry[];
  onDevConsoleLogCallbacks?: Array<(logs: DevConsoleLogEntry[]) => void>;
  scriptStatsMap?: Map<string, {
    id: string;
    name: string;
    parentName: string;
    runs: number;
    errors: number;
    lastRunAt: number;
    lastError?: string;
    totalExecMs: number;
    scope?: 'client' | 'server';
    peerRole?: 'host' | 'client' | 'solo' | 'server';
    isEmpty?: boolean;
    lineCount?: number;
    hasServerSource?: boolean;
  }>;

  // ---- Extended scripting surface (see extendedApi.ts) ----
  /** Runtime-only state owned by extendedApi (movers, welds, flags, billboards, ...). */
  extended?: ExtendedRuntime;
  /** Timestamp (performance.now) of the last Lua entry point; used by the infinite-loop watchdog. */
  luaWatchdogStart?: number;
  /** Depth & wall-clock deadline stack for nested JS->Lua calls. */
  luaWatchdogDepth?: number;
  luaWatchdogDeadline?: number;
  luaWatchdogLastSeenAt?: number;
  /** Engine -> API: camera ray for a screen position (client px). Needed by Input:getMouseHit() / Mouse.hit. */
  getCameraRay?: (clientX: number, clientY: number) => { origin: { x: number; y: number; z: number }; direction: { x: number; y: number; z: number } } | null;
  /** Engine -> API: project a world position (studs) to screen px. Needed by billboardGui. */
  worldToScreen?: (x: number, y: number, z: number) => { x: number; y: number; visible: boolean } | null;
  /** API -> engine: skybox faces changed (urls keyed bk/dn/ft/lf/rt/up). */
  onSkyChange?: (sky: { bk?: string; dn?: string; ft?: string; lf?: string; rt?: string; up?: string }) => void;
  sky?: { bk?: string; dn?: string; ft?: string; lf?: string; rt?: string; up?: string; onChangeCallbacks?: Array<() => void> };
  /** API -> engine: forceField count changed (true while at least one protects the local player). */
  onForceFieldChange?: (active: boolean) => void;
  /** API -> engine: ids of entities that should be outlined (selectionBox / Selection). */
  onHighlightChange?: (ids: string[]) => void;
  /** API -> engine: local player cosmetics changed (partial Avatar). Falls back to onAvatarChangeCallbacks. */
  onCosmeticsChange?: (patch: Record<string, any>) => void;
  /** API -> engine: local player sat on / left a seat. */
  onSeatChange?: (seat: any | null) => void;
  /** Spawn name requested by Player.local.travelTo(map, spawnName) / World.travelTo(map, spawnName). */
  pendingSpawnName?: string | null;
  /** luaApi -> API: run Lua source for a script block spawned at runtime (World:spawn("script", { source })). */
  runLuaSource?: (source: string, scriptBlock: Block) => void;
  localPlayerSeat?: any | null;
  // ---- Chat system state & hooks ----
  chatService?: any;
  chatDetectors?: any[];
  chatHistory?: any[];
  playersChattedSignal?: any;
  chatServiceChattedSignal?: any;
  onSendChatMessage?: (text: string, senderName?: string, senderUid?: string, isSystem?: boolean, color?: string, target?: any) => void;
  onChatBubble?: (target: any, text: string, durationMs?: number, color?: string) => void;
  onWorldChatBubble?: (targetId: string, text: string, position: [number, number, number], durationMs?: number, color?: string) => void;
  onClearChat?: () => void;
  /** Host-authoritative multiplayer flag: true on Host / singleplayer, false on non-host client. */
  isHostAuthority?: boolean;
  /** True for all non-solo sessions connected to the authoritative dedicated server. */
  isMultiplayerPlay?: boolean;
  /** Client -> Host command dispatcher for host-authoritative interactions (click, touch, tool). */
  sendClientCommand?: (cmd: string, data?: any) => void;
  /** Currently executing player context when running server script events for remote players on the host. */
  _currentExecutingPlayer?: any;
  /** Remote player aim direction vector when executing tool events for remote players on the host. */
  _currentExecutingPlayerAimDir?: any;
  _currentExecutingPlayerHitPoint?: { x: number; y: number; z: number } | null;
  _currentExecutingPlayerHitEntity?: any;
  /** Active Lua execution scope ('client' vs 'server') for gating and Host->Client GUI replication. */
  scriptExecutionScope?: 'client' | 'server';
  scriptExecutionId?: string;
  scriptExecutionName?: string;
  _scriptSpawnSeq?: number;
  /** Codec deps attached by active createGameApi instance for decoding remote net args. */
  _netCodecDeps?: CodecDeps;
  /** Prevents re-broadcasting when applying incoming Host GUI_SYNC packets on clients. */
  _suppressGuiSync?: boolean;
  /** Persisted Host server-script GUI mutations sent to joining clients in INIT. */
  guiSyncState?: {
    htmlMounts: Array<{ id: string; html: string }>;
    ops: Array<{ op: string; args: any[] }>;
  };
  /** Registered by guiScriptEngine to apply replicated GUI ops on clients. */
  applyGuiSyncOp?: (op: { op: string; args: any[] }) => void;
  /** Optional direct transform/visual updater on 3D meshes to avoid heavy React re-renders. */
  fastUpdateBlockVisual?: (block: Block, kind: 'transform' | 'visual') => void;
  /** True during synchronous top-level script boot after host migration to avoid duplicating already-replicated spawned parts. */
  _migratingStartup?: boolean;
  /** Runs legacy implicit-touch block scripts when touched. */
  runTouchScript?: (scriptBlock: Block, targetPlayer?: any) => void;
  /** Live blocks getter registered by GameCanvas for accurate trigger/touch checks. */
  getLiveBlocks?: () => Block[];
  /** Incremented on each resetRuntimeSession() so stale async retries/timers abort cleanly. */
  sessionGeneration?: number;
  /** True only while a play session is actively running. */
  isRuntimeActive?: boolean;
  /** Cleanup functions closing active Fengari Lua states on session reset. */
  activeLuaStates?: Array<() => void>;
  /** Count of Lua callbacks / proxies retained across script return (used to reclaim stateless VMs). */
  _luaCallbackRefCount?: number;
  /** Cached session-wide API globals to avoid clobbering state on per-touch/runtime script execution. */
  _cachedSessionApi?: {
    globals: Record<string, any>;
    wrapEntity: (b: Block) => any;
  };
  remoteBackpacks?: Map<string, Block[]>;
  onRemoteToolGranted?: (uid: string, toolId: string) => void;
  onRemoteToolRemoved?: (uid: string, toolId: string) => void;
  onRemoteToolsCleared?: (uid: string) => void;
  dispatchEntityInteract?: (blockId: string, playerObj?: any) => void;
  isPlayerForceFielded?: (uid: string) => boolean;
  isLocalForceFieldVisible?: () => boolean;
  onRemoteForceFieldChange?: (uid: string, active: boolean) => void;
  serverForceFieldActive?: boolean;
  /** Monotonic version incremented whenever an entity touch listener is added or removed. */
  _touchCandidatesVersion?: number;
}


export interface DevConsoleLogEntry {
  id: string;
  timestamp: string;
  timeMs: number;
  message: string;
  type: 'output' | 'info' | 'warning' | 'error';
  source: 'client' | 'server';
  scriptName?: string;
}

export const pushDevConsoleLog = (
  rawMessage: string,
  explicitType?: 'output' | 'info' | 'warning' | 'error',
  source: 'client' | 'server' = 'client',
  scriptName?: string
) => {
  if (!activeSession.devConsoleLogs) {
    activeSession.devConsoleLogs = [];
  }
  let msg = String(rawMessage ?? '');
  let logType: 'output' | 'info' | 'warning' | 'error' = explicitType || 'output';

  if (!explicitType) {
    if (/^\[(Script Error|Lua Error|System Error|Error|AntiCheat)\]/i.test(msg)) {
      logType = 'error';
    } else if (/^\[(Warn|Warning)\]/i.test(msg)) {
      logType = 'warning';
      msg = msg.replace(/^\[(Warn|Warning)\]\s*/i, '');
    } else if (/^\[(Info|Server|Network)\]/i.test(msg)) {
      logType = 'info';
      msg = msg.replace(/^\[(Info|Server|Network)\]\s*/i, '');
    } else if (/^\[Log\]/i.test(msg)) {
      logType = 'output';
      msg = msg.replace(/^\[Log\]\s*/i, '');
    }
  }

  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');

  const entry: DevConsoleLogEntry = {
    id: `dlog_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: `${hh}:${mm}:${ss}`,
    timeMs: Date.now(),
    message: msg,
    type: logType,
    source,
    scriptName
  };

  activeSession.devConsoleLogs.push(entry);
  if (activeSession.devConsoleLogs.length > 500) {
    activeSession.devConsoleLogs.splice(0, activeSession.devConsoleLogs.length - 500);
  }
  const snapshot = [...activeSession.devConsoleLogs];
  activeSession.onDevConsoleLogCallbacks?.forEach(cb => {
    try { cb(snapshot); } catch {}
  });
};

export const clearDevConsoleLogs = (source?: 'client' | 'server') => {
  if (!activeSession.devConsoleLogs) {
    activeSession.devConsoleLogs = [];
  } else if (source) {
    activeSession.devConsoleLogs = activeSession.devConsoleLogs.filter(l => l.source !== source);
  } else {
    activeSession.devConsoleLogs = [];
  }
  const snapshot = [...activeSession.devConsoleLogs];
  activeSession.onDevConsoleLogCallbacks?.forEach(cb => {
    try { cb(snapshot); } catch {}
  });
};

export const activeSession: RuntimeSession = {
  wrappedBlocksMap: new Map<string, any>(),
  activeWrappedBlocks: [],
  keysDown: new Set<string>(),
  mouseState: {
    isDown: false,
    button: 0,
    x: 0,
    y: 0,
    hitPoint: null,
    hitEntity: null
  },
  globalEvents: {},
  worldUpdateCallbacks: [],
  inputListeners: {
    mouseDown: [],
    mouseUp: [],
    mouseMove: [],
    keyDown: [],
    keyUp: []
  },
  activeTimers: [],
  timeScale: 1.0,
  lastDt: 0.016666,
  isPaused: false,
  cameraState: {
    type: 'follow',
    subject: null,
    position: { x: 0, y: 3, z: 6 },
    rotation: { x: 0, y: 0, z: 0 },
    fov: 75,
    shakeIntensity: 0,
    shakeDuration: 0,
    shakeElapsed: 0,
    lookAtTarget: null
  },
  lighting: {
    brightness: 1.0,
    ambient: '#666666',
    time: 14,
    fogColor: '#87ceeb',
    fogStart: 80,
    fogEnd: 500,
    skyColor: '#87ceeb',
    onChangeCallbacks: []
  },
  zones: [],
  tweens: [],
  cursorState: {
    visible: true,
    locked: false
  },
  networkListeners: {},
  networkMessageSignals: [],
  playerAddedSignals: [],
  playerRemovingSignals: [],
  checkpointsMap: new Map(),
  teamsMap: new Map(),
  onAvatarChangeCallbacks: [],
  onTeamChangeCallbacks: [],
  onTeamsListChangeCallbacks: [],
  onCheckpointChangeCallbacks: [],
  onSitChangeCallbacks: [],
  leaderstats: {},
  onLeaderstatsChangeCallbacks: [],
  masterVolume: 1.0,
  activeAudioElements: new Set(),
  localPlayerHealth: 100,
  initializedBlockScripts: new Set(),
  devConsoleLogs: [],
  onDevConsoleLogCallbacks: [],
  scriptStatsMap: new Map(),
  sessionGeneration: 0,
  activeLuaStates: [],
  _luaCallbackRefCount: 0,
  luaWatchdogDepth: 0,
  luaWatchdogDeadline: 0,
  luaWatchdogLastSeenAt: 0
};

export const setMasterAudioVolume = (vol: number) => {
  const clamped = Math.max(0, Math.min(1, isNaN(vol) ? 1.0 : vol));
  activeSession.masterVolume = clamped;
  activeSession.activeAudioElements?.forEach(entry => {
    try {
      entry.audio.volume = Math.max(0, Math.min(1, entry.getVolume() * clamped));
    } catch {}
  });
};

export const classifyScriptExecution = (
  scriptBlock: Block | undefined,
  allBlocks: Block[],
  source?: string
): { scope: 'client' | 'server'; hasHtml: boolean } => {
  const res = classifyScriptBlock(scriptBlock, allBlocks, source);
  return { scope: res.scope, hasHtml: res.hasHtml };
};

export const shouldRunScriptOnStartup = (
  scriptBlock: Block | undefined,
  allBlocks: Block[],
  source?: string
): boolean => computeShouldRunAtStartup(scriptBlock, allBlocks, source);

export const computeHostAuthority = (): boolean => {
  if (activeSession.isMultiplayerPlay === true) {
    return false;
  }
  if (activeSession.p2pManager && activeSession.p2pManager.serverId) {
    return Boolean(activeSession.p2pManager.isHost);
  }
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const urlServerId = params.get('serverId') || params.get('server');
    if (urlServerId) return false;
  }
  return true;
};

const callbackScopeMap = new WeakMap<object, 'client' | 'server'>();

const isLuaProxyRef = (val: any): boolean => {
  if (!val || (typeof val !== 'function' && typeof val !== 'object')) return false;
  try {
    if (typeof val === 'function') {
      const sig = Function.prototype.toString.call(val);
      if (/^(?:function|table|thread|userdata):\s*0x/i.test(sig)) {
        return true;
      }
    }
    if (/^(?:function|table|thread|userdata):\s*0x/i.test(String(val))) {
      return true;
    }
    return typeof val.get === 'function' && typeof val.has === 'function';
  } catch {
    return false;
  }
};

export const bindCallback = <T>(cb: T, explicitScope?: 'client' | 'server'): T => {
  if (!cb || (typeof cb !== 'function' && typeof cb !== 'object')) return cb;
  if (isLuaProxyRef(cb)) {
    activeSession._luaCallbackRefCount = (activeSession._luaCallbackRefCount || 0) + 1;
  }
  const scope = explicitScope || activeSession.scriptExecutionScope;
  if (scope) {
    try {
      callbackScopeMap.set(cb as unknown as object, scope);
    } catch {}
  }
  return bindCallbackContext(cb, {
    scope,
    player: activeSession._currentExecutingPlayer,
    aimDir: activeSession._currentExecutingPlayerAimDir,
    hitPoint: activeSession._currentExecutingPlayerHitPoint ?? null,
    hitEntity: activeSession._currentExecutingPlayerHitEntity ?? null,
    scriptId: activeSession.scriptExecutionId,
    scriptName: activeSession.scriptExecutionName
  });
};

export const registerCallbackScope = (cb: any, explicitScope?: 'client' | 'server') => {
  return bindCallback(cb, explicitScope);
};

export const getCallbackScope = (cb: any): 'client' | 'server' | undefined => {
  if (!cb || (typeof cb !== 'function' && typeof cb !== 'object')) return undefined;
  return getCallbackContext(cb)?.scope || callbackScopeMap.get(cb);
};

export const emitGuiSync = (op: string, args: any[], persist = true, targetUid?: string) => {
  if (activeSession._suppressGuiSync) return;
  if (activeSession.isHostAuthority === false) return;
  if (activeSession.scriptExecutionScope !== 'server') return;

  if (persist && !targetUid) {
    if (!activeSession.guiSyncState) {
      activeSession.guiSyncState = { htmlMounts: [], ops: [] };
    }
    if (op === 'clearAll') {
      activeSession.guiSyncState.htmlMounts = [];
      activeSession.guiSyncState.ops = [];
    } else if (op === 'mountHtml') {
      const [id, html] = args;
      activeSession.guiSyncState.htmlMounts = activeSession.guiSyncState.htmlMounts.filter(m => m.id !== id);
      activeSession.guiSyncState.htmlMounts.push({ id: String(id), html: String(html) });
    } else {
      // Compact repeated updates for the same element/op so INIT stays small
      const targetId = args[0];
      if (op === 'setText' || op === 'setHtml' || op === 'setVisible' || op === 'setValue' || op === 'pin') {
        activeSession.guiSyncState.ops = activeSession.guiSyncState.ops.filter(
          o => !(o.op === op && o.args[0] === targetId)
        );
      } else if (op === 'remove') {
        activeSession.guiSyncState.ops = activeSession.guiSyncState.ops.filter(
          o => o.args[0] !== targetId
        );
      }
      activeSession.guiSyncState.ops.push({ op, args });
      if (activeSession.guiSyncState.ops.length > 300) {
        activeSession.guiSyncState.ops = activeSession.guiSyncState.ops.slice(-200);
      }
    }
  }

  if (targetUid && activeSession.sendNetworkMessageToUid) {
    activeSession.sendNetworkMessageToUid(targetUid, 'GUI_SYNC', {
      op,
      args,
      targetUid
    });
  } else if (activeSession.sendNetworkMessage) {
    activeSession.sendNetworkMessage('GUI_SYNC', {
      op,
      args,
      ...(targetUid ? { targetUid } : {})
    });
  }
};

export const resetRuntimeSession = () => {
  activeSession.sessionGeneration = (activeSession.sessionGeneration || 0) + 1;
  activeSession.isRuntimeActive = false;
  activeSession.isHostAuthority = computeHostAuthority();
  resetScopeWarnings();
  playerRegistry.reset();
  playerStateStore.clear();

  activeSession.scriptExecutionScope = undefined;
  activeSession.scriptExecutionId = undefined;
  activeSession.scriptExecutionName = undefined;
  activeSession._scriptSpawnSeq = 0;
  activeSession._suppressGuiSync = true;
  activeSession._currentExecutingPlayer = undefined;
  activeSession._currentExecutingPlayerAimDir = undefined;
  activeSession._currentExecutingPlayerHitPoint = null;
  activeSession._currentExecutingPlayerHitEntity = null;
  activeSession.guiSyncState = { htmlMounts: [], ops: [] };
  (activeSession as any)._clientTouchThrottle = {};
  activeSession._touchCandidatesVersion = 0;
  activeSession.remoteBackpacks?.clear();
  activeSession.serverForceFieldActive = false;
  activeSession.chatDetectors = [];
  activeSession.chatHistory = [];

  activeSession.activeTimers.forEach(t => {
    clearTimeout(t);
    clearInterval(t);
  });
  activeSession.activeTimers.length = 0;

  if (activeSession.pendingAskRequests) {
    activeSession.pendingAskRequests.forEach(req => {
      try { clearTimeout(req.timer); } catch {}
    });
    activeSession.pendingAskRequests.clear();
  } else {
    activeSession.pendingAskRequests = new Map();
  }

  activeSession.activeAudioElements?.forEach(entry => {
    try {
      cancelPendingAudio(entry.audio);
      entry.audio.pause();
      entry.audio.currentTime = 0;
      entry.audio.removeAttribute('src');
    } catch {}
  });
  activeSession.activeAudioElements?.clear();
  cancelAllPendingAudio();

  if (activeSession.activeWrappedBlocks && activeSession.activeWrappedBlocks.length > 0) {
    for (let i = 0; i < activeSession.activeWrappedBlocks.length; i++) {
      const ent = activeSession.activeWrappedBlocks[i];
      if (!ent) continue;
      ent._isDestroyed = true;
      if (Array.isArray(ent._onDestroyHooks)) {
        for (let j = 0; j < ent._onDestroyHooks.length; j++) {
          try { ent._onDestroyHooks[j](); } catch {}
        }
        ent._onDestroyHooks.length = 0;
      }
    }
  }

  activeSession.wrappedBlocksMap.clear();
  activeSession.activeWrappedBlocks.length = 0;
  activeSession._suppressGuiSync = false;
  activeSession.keysDown.clear();
  activeSession.playerBackpack = [];
  activeSession.equippedTool = null;
  activeSession.onEquippedToolChange?.(null);
  activeSession.mouseState = {
    isDown: false,
    button: 0,
    x: 0,
    y: 0,
    hitPoint: null,
    hitEntity: null
  };
  activeSession.globalEvents = {};
  activeSession.worldUpdateCallbacks.length = 0;
  activeSession.inputListeners = {
    mouseDown: [],
    mouseUp: [],
    mouseMove: [],
    keyDown: [],
    keyUp: []
  };
  activeSession.networkListeners = {};
  activeSession.networkHandlers = {};
  activeSession.scopedNetworkListeners = { server: {}, client: {} };

  activeSession.timeScale = 1.0;
  activeSession.lastDt = 0.016666;
  activeSession.isPaused = false;
  activeSession.cameraState = {
    type: 'follow',
    subject: null,
    position: { x: 0, y: 3, z: 6 },
    rotation: { x: 0, y: 0, z: 0 },
    fov: 75,
    shakeIntensity: 0,
    shakeDuration: 0,
    shakeElapsed: 0,
    lookAtTarget: null
  };
  // NOTE: lighting.onChangeCallbacks belong to React components (Skybox, GameCanvas) that subscribe once on
  // mount. They MUST survive a session reset, otherwise Lighting.* changes stop reaching the renderer.
  const keptLightingCallbacks = activeSession.lighting.onChangeCallbacks || [];
  activeSession.lighting = {
    brightness: 1.0,
    ambient: '#666666',
    time: 14,
    fogColor: '#87ceeb',
    fogStart: 80,
    fogEnd: 500,
    skyColor: '#87ceeb',
    onChangeCallbacks: keptLightingCallbacks
  };
  keptLightingCallbacks.forEach(cb => { try { cb(); } catch {} });
  activeSession.zones = [];
  activeSession.tweens = [];
  activeSession.cursorState = {
    visible: true,
    locked: false
  };

  if (typeof document !== 'undefined') {
    if (activeSession.guiListeners) {
      activeSession.guiListeners.forEach(gl => {
        try {
          const el = gl.el || document.getElementById(gl.elementId);
          if (el) el.removeEventListener(gl.eventName, gl.handler);
        } catch {}
      });
    }
    const guiContainer = document.getElementById('guiOverlayContainer');
    if (guiContainer) {
      ['#brickla_gui_hint', '#brickla_gui_announce'].forEach(sel => {
        const node = guiContainer.querySelector(sel) as any;
        if (node?._hideTimer) { clearTimeout(node._hideTimer); node._hideTimer = null; }
      });
      guiContainer.innerHTML = '';
    }
    ['brickla_gui_notifications', 'brickla_gui_hint', 'brickla_gui_announce', 'brickla_gui_prompt', 'brickla_gui_confirm'].forEach(id => {
      const node = document.getElementById(id) as any;
      if (node?._hideTimer) { clearTimeout(node._hideTimer); node._hideTimer = null; }
      node?.remove();
    });
  }
  activeSession.guiListeners = [];

  activeSession.localPlayerTeam = undefined;
  activeSession.localPlayerCheckpoint = 0;
  activeSession.lastCheckpointEntity = undefined;
  activeSession.localPlayerJumpPower = 50;
  activeSession.localPlayerScale = 1.0;
  activeSession.localPlayerSitting = false;
  activeSession.localPlayerMaxHealth = 100;
  activeSession.localPlayerHealth = 100;
  activeSession.initializedBlockScripts?.clear();
  activeSession.checkpointsMap?.clear();
  activeSession.teamsMap?.clear();
  activeSession.leaderstats = {};
  activeSession.onLeaderstatsChangeCallbacks?.forEach(cb => cb({}));
  activeSession.onTeamChangeCallbacks?.forEach(cb => cb(undefined));
  activeSession.onTeamsListChangeCallbacks?.forEach(cb => cb([]));
  activeSession.onAvatarChangeCallbacks = [];
  activeSession.onCheckpointChangeCallbacks = [];
  activeSession.onSitChangeCallbacks = [];

  // NOTE: Do NOT clear activeSession.getRemotePlayers, activeSession.sendNetworkMessage,
  // activeSession.sendPhysicsImpulse, or activeSession.sendPhysicsSync here, because
  // those are bound by GameCanvas's P2P lifecycle hook and must persist across script resets.
  activeSession.networkMessageSignals = [];
  activeSession.playerAddedSignals = [];
  activeSession.playerRemovingSignals = [];

  activeSession._cachedSessionApi = undefined;
  resetExtendedRuntime();

  // Close open Fengari Lua states AFTER all timers, listeners, signals and extended runtime are cleared
  if (activeSession.activeLuaStates && activeSession.activeLuaStates.length > 0) {
    const closers = activeSession.activeLuaStates.splice(0, activeSession.activeLuaStates.length);
    for (const closeFn of closers) {
      try { closeFn(); } catch {}
    }
  }
  activeSession._luaCallbackRefCount = 0;
  activeSession.luaWatchdogDepth = 0;
  activeSession.luaWatchdogDeadline = 0;
  activeSession.luaWatchdogLastSeenAt = 0;
};

const isLuaCallableOrThread = (val: any): boolean => {
  if (typeof val !== 'function') return false;
  try {
    return /^function:\s*0x|^thread:\s*0x/i.test(Function.prototype.toString.call(val)) || /^function:\s*0x|^thread:\s*0x/i.test(String(val));
  } catch {
    return false;
  }
};

export const callLuaCallback = (cb: any, ...args: any[]): any => {
  if (typeof cb !== 'function' && (!cb || typeof cb.apply !== 'function')) return undefined;
  // Stack-safe infinite-loop watchdog per Lua entry point (event handlers, timers, update loops).
  const clock = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
  const entryNow = clock();
  const prevWatchdogDepth = activeSession.luaWatchdogDepth ?? 0;
  const prevWatchdogDeadline = activeSession.luaWatchdogDeadline ?? 0;
  const prevWatchdogLastSeenAt = activeSession.luaWatchdogLastSeenAt ?? 0;
  activeSession.luaWatchdogStart = entryNow;
  activeSession.luaWatchdogDepth = prevWatchdogDepth + 1;
  activeSession.luaWatchdogDeadline = entryNow + 2500;
  activeSession.luaWatchdogLastSeenAt = entryNow;

  const prevScope = activeSession.scriptExecutionScope;
  const prevScriptId = activeSession.scriptExecutionId;
  const prevScriptName = activeSession.scriptExecutionName;
  const prevPlayer = activeSession._currentExecutingPlayer;
  const prevAim = activeSession._currentExecutingPlayerAimDir;
  const prevHitPt = activeSession._currentExecutingPlayerHitPoint;
  const prevHitEnt = activeSession._currentExecutingPlayerHitEntity;

  const ctx = getCallbackContext(cb);
  const cbScope = ctx?.scope || callbackScopeMap.get(cb);
  if (cbScope) {
    activeSession.scriptExecutionScope = cbScope;
  }
  if (ctx?.scriptId) activeSession.scriptExecutionId = ctx.scriptId;
  if (ctx?.scriptName) activeSession.scriptExecutionName = ctx.scriptName;
  if (ctx?.player && !activeSession._currentExecutingPlayer) {
    activeSession._currentExecutingPlayer = ctx.player;
    activeSession._currentExecutingPlayerAimDir = ctx.aimDir;
    activeSession._currentExecutingPlayerHitPoint = ctx.hitPoint ?? null;
    activeSession._currentExecutingPlayerHitEntity = ctx.hitEntity ?? null;
  }
  try {
    if (isLuaCallableOrThread(cb)) {
      // fengari-interop passes `this` as Lua arg #1 and `arguments` as args #2..N
      return args.length > 0 ? cb.apply(args[0], args.slice(1)) : cb.apply(undefined, []);
    }
    if (typeof cb === 'function') {
      return cb(...args);
    }
    if (cb && typeof cb.apply === 'function') {
      return cb.apply(null, args);
    }
    return undefined;
  } catch (err: any) {
    const errMsg = err?.message || (typeof err === 'string' ? err : String(err));
    console.error('[Lua Callback Error]', err);
    const errScope: 'client' | 'server' =
      cbScope || activeSession.scriptExecutionScope || (activeSession.isHostAuthority === false ? 'client' : 'server');
    const errScriptName = ctx?.scriptName || activeSession.scriptExecutionName;
    pushDevConsoleLog(`[Lua Error] ${errMsg}`, 'error', errScope, errScriptName);
    if (activeSession.logOutputCallback) {
      activeSession.logOutputCallback(`[Lua Error] ${errMsg}`);
    }
    return undefined;
  } finally {
    activeSession.luaWatchdogDepth = prevWatchdogDepth;
    activeSession.luaWatchdogDeadline = prevWatchdogDeadline;
    activeSession.luaWatchdogLastSeenAt = prevWatchdogLastSeenAt;
    activeSession.scriptExecutionScope = prevScope;
    activeSession.scriptExecutionId = prevScriptId;
    activeSession.scriptExecutionName = prevScriptName;
    activeSession._currentExecutingPlayer = prevPlayer;
    activeSession._currentExecutingPlayerAimDir = prevAim;
    activeSession._currentExecutingPlayerHitPoint = prevHitPt;
    activeSession._currentExecutingPlayerHitEntity = prevHitEnt;
  }
};

/**
 * Wraps a JS Array so Lua 1-based indexing (arr[1], ipairs(arr)) and JS 0-based indexing both work seamlessly.
 */
export const toLuaArray = <T>(items: T[]): any => {
  const arr = Array.isArray(items) ? [...items] : [];
  return new Proxy(arr, {
    get(target, prop, receiver) {
      if (prop === '_isLuaArray') return true;
      if (prop === '_rawArray') return target;
      if (prop === 'count' || prop === 'length') return target.length;
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        const idx = Number(prop);
        if (idx >= 1 && idx <= target.length) {
          return target[idx - 1];
        }
        if (idx === 0) {
          return target[0];
        }
        return undefined;
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
};

export const unwrapVal = (val: any): any => {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object' && typeof val.valueOf === 'function') {
    const prim = val.valueOf();
    if (typeof prim !== 'object') return prim;
  }
  return val;
};

export const bindMethod = (owner: any, fn: (...args: any[]) => any) => {
  const bound = function(this: any, ...rawArgs: any[]) {
    const isSelf =
      this === undefined ||
      this === null ||
      this === globalThis ||
      (typeof window !== 'undefined' && this === window) ||
      this === owner ||
      (owner && owner._id && typeof this === 'object' && this !== null && (this._id === owner._id || (typeof this.get === 'function' && this.get('_id') === owner._id))) ||
      (owner === null && typeof this === 'object' && this !== null && Object.values(this).includes(bound));

    let args = (isSelf ? rawArgs : [this, ...rawArgs]).map(unwrapVal);

    // If the first argument passed was the owner instance (e.g. World.method(World, ...)), strip it
    if (owner && args.length > 0) {
      const first = args[0];
      if (
        first === owner ||
        (owner._id && typeof first === 'object' && first !== null && (first._id === owner._id || (typeof first.get === 'function' && first.get('_id') === owner._id)))
      ) {
        args = args.slice(1);
      }
    }

    return fn(...args);
  };
  return bound;
};

export const isLuaTableProxy = (val: any): boolean => {
  if (val === null || val === undefined) return false;
  if (isLuaCallableOrThread(val)) return false;
  return (
    (typeof val === 'function' || typeof val === 'object') &&
    typeof val.get === 'function' &&
    typeof val.has === 'function'
  );
};

export const luaToJs = (val: any, depth = 0): any => {
  if (depth > 20) return val;
  if (val === null || val === undefined) return val;
  val = unwrapVal(val);

  // Do not index or unwrap Lua functions or threads (Fengari throws "attempt to index a function value")
  if (isLuaCallableOrThread(val)) {
    return val;
  }

  if (
    val &&
    (typeof val === 'object' || typeof val === 'function') &&
    (val._isVec3 ||
      val._isColor ||
      val._isEntity ||
      val._id ||
      val._isRemotePlayer ||
      val._isRaycastResult ||
      val._isSignal)
  ) {
    return val;
  }

  if (isLuaTableProxy(val) || (typeof val === 'function' && typeof val.get === 'function')) {
    const obj: any = {};
    let hasEntries = false;

    if (typeof val[Symbol.iterator] === 'function') {
      try {
        for (const entry of val) {
          if (Array.isArray(entry)) {
            hasEntries = true;
            const [k, v] = entry;
            const jsK = unwrapVal(k);
            if (jsK !== undefined && jsK !== null) {
              obj[jsK] = luaToJs(v, depth + 1);
            }
          }
        }
      } catch {
        // Iterator failed (e.g. active coroutine/stack in Fengari); fall through to direct .get() probe below
      }
    }

    if (!hasEntries && typeof val.get === 'function') {
      const commonKeys = [
        'position', 'Position', 'pos', 'size', 'Size', 'scale', 'Scale', 'rotation', 'Rotation',
        'color', 'Color', 'radius', 'Radius', 'force', 'Force', 'power', 'Power',
        'damage', 'Damage', 'damageAmount', 'DamageAmount', 'damage1',
        'name', 'Name', 'shape', 'Shape', 'solid', 'Solid', 'canCollide', 'CanCollide',
        'pinned', 'Pinned', 'anchored', 'Anchored', 'transparency', 'Transparency',
        'visible', 'Visible', 'material', 'Material', 'url', 'soundId', 'volume', 'looped', 'pitch',
        'brightness', 'Brightness', 'intensity', 'Intensity', 'range', 'Range', 'distance', 'Distance',
        'light', 'lightEnabled', 'lightBrightness', 'lightRange', 'lightColor',
        'x', 'y', 'z', 'X', 'Y', 'Z', 'r', 'g', 'b', 'tags', 1, 2, 3
      ];
      for (const ck of commonKeys) {
        try {
          const v = val.get(ck);
          if (v !== undefined && v !== null) {
            hasEntries = true;
            obj[ck] = luaToJs(v, depth + 1);
          }
        } catch {}
      }
    }

    if (hasEntries) {
      const keys = Object.keys(obj);
      if (keys.length > 0) {
        let isSeq = true;
        for (let i = 1; i <= keys.length; i++) {
          if (obj[i] === undefined && obj[String(i)] === undefined) {
            isSeq = false;
            break;
          }
        }
        if (isSeq) {
          const arr: any[] = [];
          for (let i = 1; i <= keys.length; i++) {
            arr.push(obj[i] !== undefined ? obj[i] : obj[String(i)]);
          }
          return arr;
        }
      }
      return obj;
    }

    return obj;
  }

  if (Array.isArray(val)) {
    return val.map(item => luaToJs(item, depth + 1));
  }

  if (typeof val === 'object' && val !== null) {
    const res: any = {};
    for (const k of Object.keys(val)) {
      res[k] = luaToJs(val[k], depth + 1);
    }
    return res;
  }

  return val;
};

// Vector3 & Color Constructors
export const toVec3 = (val: any, defaultVal = { x: 0, y: 0, z: 0 }): { x: number; y: number; z: number } => {
  if (val === null || val === undefined) return { ...defaultVal };
  let x: any, y: any, z: any;

  if (val._isEntity && val.position) {
    return { x: Number(val.position.x) || 0, y: Number(val.position.y) || 0, z: Number(val.position.z) || 0 };
  }

  if (typeof val === 'object' || typeof val === 'function') {
    x = val.x ?? val.X ?? val[0] ?? val[1];
    y = val.y ?? val.Y ?? val[1] ?? val[2];
    z = val.z ?? val.Z ?? val[2] ?? val[3];
    if ((x === undefined || y === undefined || z === undefined) && typeof val.get === 'function') {
      try {
        if (x === undefined) x = val.get('x') ?? val.get('X') ?? val.get(1);
        if (y === undefined) y = val.get('y') ?? val.get('Y') ?? val.get(2);
        if (z === undefined) z = val.get('z') ?? val.get('Z') ?? val.get(3);
      } catch {}
    }
  }

  const nx = Number(unwrapVal(x) ?? defaultVal.x);
  const ny = Number(unwrapVal(y) ?? defaultVal.y);
  const nz = Number(unwrapVal(z) ?? defaultVal.z);

  return {
    x: isNaN(nx) ? defaultVal.x : nx,
    y: isNaN(ny) ? defaultVal.y : ny,
    z: isNaN(nz) ? defaultVal.z : nz
  };
};

export const parseVec3OrComponents = (rawArgs: any[], defaultVal = { x: 0, y: 0, z: 0 }): { x: number; y: number; z: number } => {
  const first = rawArgs[0];
  if (first !== null && first !== undefined && (typeof first === 'object' || typeof first === 'function')) {
    if (first._isVec3 || first._isEntity) {
      return toVec3(first, defaultVal);
    }
    const hasProps = isLuaTableProxy(first)
      ? first.get('x') !== undefined || first.get('X') !== undefined || first.get('y') !== undefined || first.get(1) !== undefined
      : 'x' in first || 'X' in first || 'y' in first || 0 in first || 1 in first;
    if (hasProps) {
      return toVec3(first, defaultVal);
    }
  }

  const x = rawArgs[0] !== undefined ? Number(unwrapVal(rawArgs[0])) : defaultVal.x;
  const y = rawArgs[1] !== undefined ? Number(unwrapVal(rawArgs[1])) : defaultVal.y;
  const z = rawArgs[2] !== undefined ? Number(unwrapVal(rawArgs[2])) : defaultVal.z;

  return {
    x: isNaN(x) ? defaultVal.x : x,
    y: isNaN(y) ? defaultVal.y : y,
    z: isNaN(z) ? defaultVal.z : z
  };
};

export const createVec3 = (x = 0, y = 0, z = 0): any => {
  const nx = isNaN(Number(x)) ? 0 : Number(x);
  const ny = isNaN(Number(y)) ? 0 : Number(y);
  const nz = isNaN(Number(z)) ? 0 : Number(z);

  const vecObj: any = {
    _id: `vec3_${nx}_${ny}_${nz}`,
    _isVec3: true,
    x: nx,
    y: ny,
    z: nz,
    get X() { return this.x; },
    get Y() { return this.y; },
    get Z() { return this.z; },
    get magnitude() {
      return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z);
    },
    get Magnitude() {
      return this.magnitude;
    },
    get unit() {
      return vecObj.normalize();
    },
    get Unit() {
      return vecObj.normalize();
    },
    toString() {
      return `vec3(${this.x.toFixed(2)}, ${this.y.toFixed(2)}, ${this.z.toFixed(2)})`;
    }
  };

  vecObj.normalize = bindMethod(vecObj, () => {
    const mag = vecObj.magnitude;
    if (mag === 0) return createVec3(0, 0, 0);
    return createVec3(vecObj.x / mag, vecObj.y / mag, vecObj.z / mag);
  });
  vecObj.Normalize = vecObj.normalize;

  vecObj.dot = bindMethod(vecObj, (other: any) => {
    const o = toVec3(other, { x: 0, y: 0, z: 0 });
    return vecObj.x * o.x + vecObj.y * o.y + vecObj.z * o.z;
  });
  vecObj.Dot = vecObj.dot;

  vecObj.cross = bindMethod(vecObj, (other: any) => {
    const o = toVec3(other, { x: 0, y: 0, z: 0 });
    return createVec3(
      vecObj.y * o.z - vecObj.z * o.y,
      vecObj.z * o.x - vecObj.x * o.z,
      vecObj.x * o.y - vecObj.y * o.x
    );
  });
  vecObj.Cross = vecObj.cross;

  vecObj.distance = bindMethod(vecObj, (other: any) => {
    const o = toVec3(other, { x: 0, y: 0, z: 0 });
    const dx = o.x - vecObj.x;
    const dy = o.y - vecObj.y;
    const dz = o.z - vecObj.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  });
  vecObj.Distance = vecObj.distance;

  vecObj.lerp = bindMethod(vecObj, (other: any, t?: any) => {
    const o = toVec3(other, { x: 0, y: 0, z: 0 });
    const tNum = t !== undefined ? Number(t) : 0.5;
    const factor = isNaN(tNum) ? 0.5 : tNum;
    return createVec3(
      vecObj.x + (o.x - vecObj.x) * factor,
      vecObj.y + (o.y - vecObj.y) * factor,
      vecObj.z + (o.z - vecObj.z) * factor
    );
  });
  vecObj.Lerp = vecObj.lerp;

  vecObj.floor = bindMethod(vecObj, () => createVec3(Math.floor(vecObj.x), Math.floor(vecObj.y), Math.floor(vecObj.z)));
  vecObj.Floor = vecObj.floor;
  vecObj.ceil = bindMethod(vecObj, () => createVec3(Math.ceil(vecObj.x), Math.ceil(vecObj.y), Math.ceil(vecObj.z)));
  vecObj.Ceil = vecObj.ceil;
  vecObj.round = bindMethod(vecObj, () => createVec3(Math.round(vecObj.x), Math.round(vecObj.y), Math.round(vecObj.z)));
  vecObj.Round = vecObj.round;

  return vecObj;
};

export const createVec3Constructor = () => {
  const vec3Fn: any = bindMethod(null, (...args: any[]) => {
    const parsed = parseVec3OrComponents(args, { x: 0, y: 0, z: 0 });
    return createVec3(parsed.x, parsed.y, parsed.z);
  });

  vec3Fn._id = 'vec3Constructor';
  vec3Fn.new = bindMethod(vec3Fn, (...args: any[]) => {
    const parsed = parseVec3OrComponents(args, { x: 0, y: 0, z: 0 });
    return createVec3(parsed.x, parsed.y, parsed.z);
  });
  Object.defineProperty(vec3Fn, 'zero', {
    get: () => createVec3(0, 0, 0),
    enumerable: true
  });
  Object.defineProperty(vec3Fn, 'Zero', {
    get: () => createVec3(0, 0, 0),
    enumerable: true
  });
  Object.defineProperty(vec3Fn, 'one', {
    get: () => createVec3(1, 1, 1),
    enumerable: true
  });
  Object.defineProperty(vec3Fn, 'One', {
    get: () => createVec3(1, 1, 1),
    enumerable: true
  });
  Object.defineProperty(vec3Fn, 'xAxis', {
    get: () => createVec3(1, 0, 0),
    enumerable: true
  });
  Object.defineProperty(vec3Fn, 'yAxis', {
    get: () => createVec3(0, 1, 0),
    enumerable: true
  });
  Object.defineProperty(vec3Fn, 'zAxis', {
    get: () => createVec3(0, 0, 1),
    enumerable: true
  });

  return vec3Fn;
};

export const createColor = (r = 1, g = 1, b = 1) => {
  let nr = isNaN(Number(r)) ? 0 : Number(r);
  let ng = isNaN(Number(g)) ? 0 : Number(g);
  let nb = isNaN(Number(b)) ? 0 : Number(b);
  // Auto-normalize 0..255 RGB values if any channel > 1
  // (tolerance: lerp()/HSV maths can overshoot 1 by one ulp and must not be misread as a 0..255 colour)
  if (nr > 1 + 1e-9 || ng > 1 + 1e-9 || nb > 1 + 1e-9) {
    nr /= 255;
    ng /= 255;
    nb /= 255;
  }
  const cr = Math.max(0, Math.min(1, nr));
  const cg = Math.max(0, Math.min(1, ng));
  const cb = Math.max(0, Math.min(1, nb));

  const toHex = () => {
    const toH = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, '0');
    return `#${toH(cr)}${toH(cg)}${toH(cb)}`;
  };

  const cObj: any = {
    _id: `color_${cr}_${cg}_${cb}`,
    _isColor: true,
    r: cr,
    g: cg,
    b: cb,
    get R() { return cr; },
    get G() { return cg; },
    get B() { return cb; },
    toString: toHex
  };
  cObj.toHex = bindMethod(cObj, toHex);
  cObj.lerp = bindMethod(cObj, (other: any, t?: any) => {
    const oHex = resolveColorHex(other, '#ffffff');
    const oCol = colorFromHex(oHex);
    const factor = Math.max(0, Math.min(1, isNaN(Number(t)) ? 0.5 : Number(t)));
    return createColor(
      cr + (oCol.r - cr) * factor,
      cg + (oCol.g - cg) * factor,
      cb + (oCol.b - cb) * factor
    );
  });
  cObj.Lerp = cObj.lerp;

  return cObj;
};

const NAMED_CSS_COLORS: Record<string, string> = {
  red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff',
  yellow: '#ffff00', orange: '#ffa500', purple: '#800080', violet: '#ee82ee',
  pink: '#ffc0cb', magenta: '#ff00ff', cyan: '#00ffff', aqua: '#00ffff',
  white: '#ffffff', black: '#000000', gray: '#808080', grey: '#808080',
  silver: '#c0c0c0', gold: '#ffd700', brown: '#a52a2a', maroon: '#800000',
  navy: '#000080', teal: '#008080', olive: '#808000', coral: '#ff7f50',
  crimson: '#dc143c', indigo: '#4b0082', turquoise: '#40e0d0', skyblue: '#87ceeb',
  darkgreen: '#006400', darkblue: '#00008b', darkred: '#8b0000', lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9'
};

let _colorProbeCtx: CanvasRenderingContext2D | null = null;
const normalizeCssColorToHex = (raw: string): string | null => {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  const lower = s.toLowerCase().replace(/\s+/g, '');
  if (NAMED_CSS_COLORS[lower]) return NAMED_CSS_COLORS[lower];
  const rgbMatch = /^rgba?\((\d+),(\d+),(\d+)/i.exec(lower);
  if (rgbMatch) {
    const toHex = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
    return `#${toHex(Number(rgbMatch[1]))}${toHex(Number(rgbMatch[2]))}${toHex(Number(rgbMatch[3]))}`;
  }
  if (typeof document !== 'undefined') {
    try {
      if (!_colorProbeCtx) {
        const c = document.createElement('canvas');
        c.width = 1;
        c.height = 1;
        _colorProbeCtx = c.getContext('2d');
      }
      if (_colorProbeCtx) {
        _colorProbeCtx.fillStyle = '#010203';
        _colorProbeCtx.fillStyle = s;
        const parsed = _colorProbeCtx.fillStyle;
        if (parsed && parsed !== '#010203') {
          if (parsed.startsWith('#')) return parsed.toLowerCase();
          return normalizeCssColorToHex(parsed);
        }
        if (s.toLowerCase() === '#010203' || lower === 'rgb(1,2,3)') return '#010203';
      }
    } catch {}
  }
  return null;
};

export const colorFromHex = (hex: string) => {
  const normalized = normalizeCssColorToHex(String(hex || '')) || String(hex || '').trim();
  const clean = normalized.replace(/^#/, '');
  if (clean.length === 6 && /^[0-9a-f]{6}$/i.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return createColor(r, g, b);
  }
  if (clean.length === 3 && /^[0-9a-f]{3}$/i.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return createColor(r, g, b);
  }
  return createColor(1, 1, 1);
};

export const colorFromHSV = (h: number, s: number, v: number) => {
  const c = v * s;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  const h6 = ((h % 1) + 1) % 1 * 6;
  if (h6 >= 0 && h6 < 1) { r = c; g = x; b = 0; }
  else if (h6 >= 1 && h6 < 2) { r = x; g = c; b = 0; }
  else if (h6 >= 2 && h6 < 3) { r = 0; g = c; b = x; }
  else if (h6 >= 3 && h6 < 4) { r = 0; g = x; b = c; }
  else if (h6 >= 4 && h6 < 5) { r = x; g = 0; b = c; }
  else { r = c; g = 0; b = x; }
  return createColor(r + m, g + m, b + m);
};

export const createColorConstructor = () => {
  const colorFn: any = bindMethod(null, (...args: any[]) => {
    if (args.length === 1 && typeof args[0] === 'string') {
      return colorFromHex(args[0]);
    }
    const r = args[0] !== undefined ? Number(args[0]) : 1;
    const g = args[1] !== undefined ? Number(args[1]) : 1;
    const b = args[2] !== undefined ? Number(args[2]) : 1;
    return createColor(r, g, b);
  });

  colorFn._id = 'colorConstructor';
  colorFn.new = bindMethod(colorFn, (...args: any[]) => colorFn(...args));
  colorFn.fromHex = bindMethod(colorFn, (hex: any) => colorFromHex(String(hex ?? '#ffffff')));
  colorFn.fromRGB = bindMethod(colorFn, (r: any, g: any, b: any) => {
    return createColor(Number(r ?? 0) / 255, Number(g ?? 0) / 255, Number(b ?? 0) / 255);
  });
  colorFn.fromHSV = bindMethod(colorFn, (h: any, s: any, v: any) => {
    return colorFromHSV(Number(h ?? 0), Number(s ?? 1), Number(v ?? 1));
  });
  colorFn.random = bindMethod(colorFn, () => createColor(Math.random(), Math.random(), Math.random()));

  return colorFn;
};

/** Number(val) that keeps a legitimate 0 (the old `Number(v ?? d) || d` pattern turned 0 into the default). */
export const numOr = (val: any, fallback: number): number => {
  if (val === null || val === undefined) return fallback;
  const n = Number(unwrapVal(val));
  return isNaN(n) ? fallback : n;
};

export const resolveColorHex = (val: any, fallback = '#cccccc'): string => {
  if (!val) return fallback;
  if (typeof val === 'string') return normalizeCssColorToHex(val) || val;
  if (typeof val.toHex === 'function') return val.toHex();
  if (typeof val === 'object' || typeof val === 'function') {
    const r = typeof val.get === 'function' ? val.get('r') : val.r;
    const g = typeof val.get === 'function' ? val.get('g') : val.g;
    const b = typeof val.get === 'function' ? val.get('b') : val.b;
    if (r !== undefined && g !== undefined && b !== undefined) {
      return createColor(Number(r), Number(g), Number(b)).toHex();
    }
  }
  return fallback;
};

const normalizeKeyName = (key: string): string => {
  const k = String(key ?? '').toLowerCase();
  if (k === ' ') return 'space';
  if (k === 'arrowup') return 'up';
  if (k === 'arrowdown') return 'down';
  if (k === 'arrowleft') return 'left';
  if (k === 'arrowright') return 'right';
  if (k === 'control') return 'ctrl';
  if (k === 'escape') return 'esc';
  return k;
};

export const emitWorldEvent = (event: string, ...args: any[]) => {
  const list = activeSession.globalEvents[event];
  if (!list || list.length === 0) return;
  const snapshot = list.slice();
  if (event === 'update' || event === 'heartbeat' || event === 'render' || event === 'stepped' || event === 'renderstepped') {
    const firstValid = args.find(a => typeof a === 'number' && !isNaN(a) && a > 0);
    const dtVal = firstValid !== undefined ? firstValid : (activeSession.lastDt || 0.016666);
    for (let i = 0; i < snapshot.length; i++) {
      try {
        callLuaCallback(snapshot[i], dtVal);
      } catch (err) {
        console.error(`[emitWorldEvent:${event}]`, err);
      }
    }
    return;
  }
  for (let i = 0; i < snapshot.length; i++) {
    try {
      callLuaCallback(snapshot[i], ...args);
    } catch (err) {
      console.error(`[emitWorldEvent:${event}]`, err);
    }
  }
};

const isClickDetectorEntity = (w: any): boolean => {
  if (!w || w._isDestroyed) return false;
  const cls = String(w.className || w._raw?.className || '').toLowerCase();
  const shape = String(w._raw?.shape || '').toLowerCase();
  return cls === 'clickdetector' || shape === 'clickdetector';
};

const dispatchPointerChain = (
  ent: any,
  kind: 'click' | 'mousedown' | 'mouseup',
  ptVec: any,
  button: number,
  playerObj?: any,
  isRemoteDispatch = false
) => {
  if (!ent || ent._isDestroyed) return;
  const isClientOnly = activeSession.isHostAuthority === false && !isRemoteDispatch;
  const target = isClientOnly ? ent._localPlayer : (playerObj || ent._localPlayer);
  let cur: any = ent;
  let depth = 0;
  while (cur && !cur._isDestroyed && cur._isEntity && cur._id !== 'WorldSystem' && depth < 6) {
    if (gateEntityPointer(cur, kind, ptVec, button, target)) {
      if (isClientOnly) {
        const clientList = (cur._events?.[kind] || []).filter((cb: any) => getCallbackScope(cb) === 'client');
        clientList.forEach((cb: any) => callLuaCallback(cb, target, ptVec, button));
      } else {
        cur._fireEvent(kind, target, ptVec, button);
      }
    }

    // Also dispatch to enabled child ClickDetector instances parented to this entity/model
    const wrappedList = activeSession.activeWrappedBlocks || [];
    for (let i = 0; i < wrappedList.length; i++) {
      const child = wrappedList[i];
      if (!child || child._isDestroyed || child._raw?.parentId !== cur._id) continue;
      if (!isClickDetectorEntity(child)) continue;
      if (child.enabled === false || child._raw?.enabled === false) continue;
      const maxDist = Math.max(0, Number(child.maxActivationDistance ?? child._raw?.maxActivationDistance ?? 32));
      if (!gateEntityPointer(cur, kind, ptVec, button, target, maxDist)) continue;
      if (isClientOnly) {
        const cdClientList = (child._events?.[kind] || []).filter((cb: any) => getCallbackScope(cb) === 'client');
        cdClientList.forEach((cb: any) => callLuaCallback(cb, target, ptVec, button));
      } else {
        child._fireEvent(kind, target, ptVec, button);
      }
    }

    cur = cur.parent;
    depth++;
  }
};

const resolveOrWrapBlock = (blockId: string): any => {
  if (!blockId) return undefined;
  let ent = activeSession.wrappedBlocksMap.get(blockId);
  if (!ent && (activeSession as any).wrapEntity) {
    const raw = (activeSession.activeWrappedBlocks?.find((w: any) => w._id === blockId)?._raw)
      || (activeSession.getLiveBlocks?.()?.find((b: any) => b.id === blockId))
      || ((activeSession as any).mapData?.find((b: any) => b.id === blockId))
      || ((activeSession as any).currentBlocks?.find((b: any) => b.id === blockId));
    if (raw) {
      ent = (activeSession as any).wrapEntity(raw);
    }
  }
  return ent;
};

// Runtime Dispatchers (Host-Authoritative)
export const dispatchEntityMouseDown = (blockId: string, hitPoint?: { x: number; y: number; z: number }, button = 0, playerObj?: any) => {
  const ent = resolveOrWrapBlock(blockId);
  const ptVec = hitPoint ? createVec3(hitPoint.x, hitPoint.y, hitPoint.z) : null;
  const isRemoteDispatch = Boolean(playerObj && playerObj._isRemotePlayer);
  if (!isRemoteDispatch) {
    activeSession.mouseState.isDown = true;
    activeSession.mouseState.button = button;
    activeSession.mouseState.hitEntity = ent || null;
    activeSession.mouseState.hitPoint = hitPoint || null;
  }

  if (activeSession.isHostAuthority === false && !isRemoteDispatch) {
    if (activeSession.sendClientCommand) {
      activeSession.sendClientCommand('ENTITY_MOUSEDOWN', { blockId, hitPoint, button });
    }
    dispatchPointerChain(ent, 'mousedown', ptVec, button, playerObj, false);
    return;
  }

  const prevHitPt = activeSession._currentExecutingPlayerHitPoint;
  const prevPlr = activeSession._currentExecutingPlayer;
  if (isRemoteDispatch) {
    activeSession._currentExecutingPlayerHitPoint = hitPoint || null;
    activeSession._currentExecutingPlayer = playerObj;
  }
  try {
    dispatchPointerChain(ent, 'mousedown', ptVec, button, playerObj, isRemoteDispatch);
  } finally {
    if (isRemoteDispatch) {
      activeSession._currentExecutingPlayerHitPoint = prevHitPt;
      activeSession._currentExecutingPlayer = prevPlr;
    }
  }
};

export const dispatchEntityClick = (blockId: string, hitPoint?: { x: number; y: number; z: number }, button = 0, playerObj?: any) => {
  const ent = resolveOrWrapBlock(blockId);
  const ptVec = hitPoint ? createVec3(hitPoint.x, hitPoint.y, hitPoint.z) : null;
  const isRemoteDispatch = Boolean(playerObj && playerObj._isRemotePlayer);
  if (!isRemoteDispatch) {
    activeSession.mouseState.hitEntity = ent || null;
    activeSession.mouseState.hitPoint = hitPoint || null;
  }

  if (activeSession.isHostAuthority === false && !isRemoteDispatch) {
    if (activeSession.sendClientCommand) {
      activeSession.sendClientCommand('ENTITY_CLICK', { blockId, hitPoint, button });
    }
    dispatchPointerChain(ent, 'click', ptVec, button, playerObj, false);
    return;
  }

  const prevHitPt = activeSession._currentExecutingPlayerHitPoint;
  const prevPlr = activeSession._currentExecutingPlayer;
  if (isRemoteDispatch) {
    activeSession._currentExecutingPlayerHitPoint = hitPoint || null;
    activeSession._currentExecutingPlayer = playerObj;
  }
  try {
    dispatchPointerChain(ent, 'click', ptVec, button, playerObj, isRemoteDispatch);
  } finally {
    if (isRemoteDispatch) {
      activeSession._currentExecutingPlayerHitPoint = prevHitPt;
      activeSession._currentExecutingPlayer = prevPlr;
    }
  }
};

export const dispatchEntityMouseUp = (blockId: string, hitPoint?: { x: number; y: number; z: number }, button = 0, playerObj?: any) => {
  const ent = resolveOrWrapBlock(blockId);
  const ptVec = hitPoint ? createVec3(hitPoint.x, hitPoint.y, hitPoint.z) : null;
  const isRemoteDispatch = Boolean(playerObj && playerObj._isRemotePlayer);
  if (!isRemoteDispatch) {
    activeSession.mouseState.isDown = false;
  }

  if (activeSession.isHostAuthority === false && !isRemoteDispatch) {
    if (activeSession.sendClientCommand) {
      activeSession.sendClientCommand('ENTITY_MOUSEUP', { blockId, hitPoint, button });
    }
    dispatchPointerChain(ent, 'mouseup', ptVec, button, playerObj, false);
    return;
  }

  const prevHitPt = activeSession._currentExecutingPlayerHitPoint;
  const prevPlr = activeSession._currentExecutingPlayer;
  if (isRemoteDispatch) {
    activeSession._currentExecutingPlayerHitPoint = hitPoint || null;
    activeSession._currentExecutingPlayer = playerObj;
  }
  try {
    dispatchPointerChain(ent, 'mouseup', ptVec, button, playerObj, isRemoteDispatch);
  } finally {
    if (isRemoteDispatch) {
      activeSession._currentExecutingPlayerHitPoint = prevHitPt;
      activeSession._currentExecutingPlayer = prevPlr;
    }
  }
};

export const dispatchEntityInteract = (blockId: string, playerObj?: any) => {
  const ent = resolveOrWrapBlock(blockId);
  if (!ent || ent._isDestroyed) return;
  const isRemoteDispatch = Boolean(playerObj && playerObj._isRemotePlayer);

  if (activeSession.isHostAuthority === false && !isRemoteDispatch) {
    activeSession.sendClientCommand?.('ENTITY_INTERACT', { blockId });
    const clientList = (ent._events?.['interact'] || []).filter((cb: any) => getCallbackScope(cb) === 'client');
    if (clientList.length > 0) {
      const target = ent._localPlayer;
      clientList.forEach((cb: any) => callLuaCallback(cb, target));
    }
    return;
  }

  const target = playerObj || ent._localPlayer;
  const prevPlr = activeSession._currentExecutingPlayer;
  if (isRemoteDispatch) {
    activeSession._currentExecutingPlayer = playerObj;
  }
  try {
    ent._fireEvent('interact', target);
  } finally {
    if (isRemoteDispatch) {
      activeSession._currentExecutingPlayer = prevPlr;
    }
  }
};
activeSession.dispatchEntityInteract = dispatchEntityInteract;

export const dispatchEntityTouched = (blockId: string, playerObj?: any) => {
  const ent = resolveOrWrapBlock(blockId);
  const isRemoteDispatch = Boolean(playerObj && playerObj._isRemotePlayer);

  const collectDescendantTouchScripts = (rootId: string, liveBlocks: Block[]): Block[] => {
    const result: Block[] = [];
    const queue: string[] = [rootId];
    const visited = new Set<string>();
    let steps = 0;
    while (queue.length > 0 && steps < 250) {
      const curId = queue.shift()!;
      if (!curId || visited.has(curId)) continue;
      visited.add(curId);
      steps++;
      for (let i = 0; i < liveBlocks.length; i++) {
        const b = liveBlocks[i];
        if (b.parentId !== curId) continue;
        if (b.type === 'Script' && b.source && !shouldRunScriptOnStartup(b, liveBlocks, b.source)) {
          result.push(b);
        } else if (b.type === 'Folder') {
          queue.push(b.id);
        }
      }
    }
    return result;
  };

  const hasClientDescendantTouchMarker = (rootId: string, liveBlocks: Block[]): boolean => {
    const queue: string[] = [rootId];
    const visited = new Set<string>();
    let steps = 0;
    while (queue.length > 0 && steps < 200) {
      const curId = queue.shift()!;
      if (!curId || visited.has(curId)) continue;
      visited.add(curId);
      steps++;
      for (let i = 0; i < liveBlocks.length; i++) {
        const b = liveBlocks[i];
        if (b.parentId !== curId) continue;
        if (b.type === 'Script' && (Boolean((b as any).hasServerScript) || Boolean(b.source))) {
          return true;
        }
        if (b.type === 'Folder' || b.type === 'Model') {
          queue.push(b.id);
        }
      }
    }
    return false;
  };

  if (activeSession.isHostAuthority === false && !isRemoteDispatch) {
    const now = Date.now();
    const liveRawBlocks: Block[] = activeSession.getLiveBlocks?.() || [];
    const rawById = new Map<string, Block>();
    for (let i = 0; i < liveRawBlocks.length; i++) {
      rawById.set(liveRawBlocks[i].id, liveRawBlocks[i]);
    }
    let shouldSendToHost = false;
    let cur: any = ent;
    let curRaw: Block | undefined = ent?._raw || rawById.get(blockId);
    let curId: string | undefined = cur?._id || curRaw?.id || blockId;
    let depth = 0;
    const visitedAncestors = new Set<string>();

    while (curId && curId !== 'WorldSystem' && depth < 12 && !visitedAncestors.has(curId)) {
      visitedAncestors.add(curId);
      const rawNode = cur?._raw || curRaw || rawById.get(curId);
      if (cur?._isDestroyed) break;

      if (
        (rawNode && (Boolean((rawNode as any).hasServerScript) || Boolean(rawNode.source))) ||
        hasClientDescendantTouchMarker(curId, liveRawBlocks)
      ) {
        shouldSendToHost = true;
      }

      if (cur) {
        const clientList = (cur._events?.['touch'] || []).filter((cb: any) => getCallbackScope(cb) === 'client');
        if (clientList.length > 0) {
          if (!cur._lastTouchTimes) cur._lastTouchTimes = new Map<string, number>();
          const lastLocal = cur._lastTouchTimes.get('local') || 0;
          if (now - lastLocal >= 350) {
            cur._lastTouchTimes.set('local', now);
            clientList.forEach((cb: any) => callLuaCallback(cb, cur._localPlayer));
          }
        }
      }

      const nextParentEnt = cur?.parent && cur.parent._isEntity ? cur.parent : null;
      const nextParentId: string | undefined =
        nextParentEnt?._id || (rawNode?.parentId ? String(rawNode.parentId) : undefined);
      if (!nextParentId || nextParentId === 'WorldSystem') break;
      cur = nextParentEnt || resolveOrWrapBlock(nextParentId);
      curRaw = cur?._raw || rawById.get(nextParentId);
      curId = cur?._id || nextParentId;
      depth++;
    }

    if (shouldSendToHost) {
      // Throttle client touch command transmissions to host (200ms per block) only for blocks with touch targets
      if (!(activeSession as any)._clientTouchThrottle) (activeSession as any)._clientTouchThrottle = {};
      const last = (activeSession as any)._clientTouchThrottle[blockId] || 0;
      if (now - last >= 200) {
        (activeSession as any)._clientTouchThrottle[blockId] = now;
        activeSession.sendClientCommand?.('ENTITY_TOUCHED', { blockId });
      }
    }
    return;
  }

  if (ent && !ent._isDestroyed) {
    const now = Date.now();
    const target = playerObj || ent._localPlayer;

    if (target?._isRemotePlayer) {
      const targetUid = target.uid || target._remoteUid;
      const authState = targetUid ? playerStateStore.getState(targetUid) : undefined;
      const rp = (activeSession.getRemotePlayers?.() || []).find(
        (p: any) => (targetUid && p.uid === targetUid)
      );
      const effectiveHealth = authState?.health ?? rp?.health;
      if (effectiveHealth !== undefined && effectiveHealth <= 0) {
        return;
      }
    }

    const playerKey = String(target?.uid || target?._remoteUid || target?.name || 'local');
    if (!ent._lastTouchTimes) ent._lastTouchTimes = new Map<string, number>();
    const prevTime = ent._lastTouchTimes.get(playerKey) || 0;
    if (now - prevTime < 350) {
      return;
    }
    ent._lastTouchTimes.set(playerKey, now);

    const prevExecuting = activeSession._currentExecutingPlayer;
    activeSession._currentExecutingPlayer = target;

    try {
      const liveRawBlocks: Block[] = [];
      const wrappedList = activeSession.activeWrappedBlocks || [];
      for (let i = 0; i < wrappedList.length; i++) {
        const w = wrappedList[i];
        if (!w._isDestroyed && w._raw) liveRawBlocks.push(w._raw);
      }

      if ((ent._events?.['touch']?.length || 0) > 0) {
        ent._fireEvent('touch', target);
      }
      if (activeSession.runTouchScript && ent._raw) {
        if (ent._raw.source && !shouldRunScriptOnStartup(ent._raw, liveRawBlocks, ent._raw.source)) {
          activeSession.runTouchScript(ent._raw, target);
        }
        const childTouchScripts = collectDescendantTouchScripts(ent._raw.id, liveRawBlocks);
        for (let i = 0; i < childTouchScripts.length; i++) {
          activeSession.runTouchScript(childTouchScripts[i], target);
        }
      }

      // Walk up non-World Model/Part ancestors in case touch scripts/listeners sit on a parent Model
      let ancestor = ent.parent;
      let depth = 0;
      while (ancestor && ancestor._isEntity && ancestor._raw && ancestor._id !== 'WorldSystem' && depth < 6) {
        if (!ancestor._lastTouchTimes) ancestor._lastTouchTimes = new Map<string, number>();
        const prevAnc = ancestor._lastTouchTimes.get(playerKey) || 0;
        if (now - prevAnc >= 350) {
          const hasAncListener = (ancestor._events?.['touch']?.length || 0) > 0;
          const ancOwnTouchScript =
            ancestor._raw.source && !shouldRunScriptOnStartup(ancestor._raw, liveRawBlocks, ancestor._raw.source)
              ? ancestor._raw
              : null;
          const ancChildTouchScripts = collectDescendantTouchScripts(ancestor._raw.id, liveRawBlocks);
          if (hasAncListener || ancOwnTouchScript || ancChildTouchScripts.length > 0) {
            ancestor._lastTouchTimes.set(playerKey, now);
            if (hasAncListener) {
              ancestor._fireEvent('touch', target);
            }
            if (activeSession.runTouchScript) {
              if (ancOwnTouchScript) activeSession.runTouchScript(ancOwnTouchScript, target);
              ancChildTouchScripts.forEach(sb => activeSession.runTouchScript!(sb, target));
            }
          }
        }
        ancestor = ancestor.parent;
        depth++;
      }
    } finally {
      activeSession._currentExecutingPlayer = prevExecuting;
    }
  }
};

export const dispatchInputMouseDown = (button = 0, hitPoint?: { x: number; y: number; z: number }, hitEntity?: any) => {
  activeSession.mouseState.isDown = true;
  activeSession.mouseState.button = button;
  if (hitPoint !== undefined) activeSession.mouseState.hitPoint = hitPoint;
  if (hitEntity !== undefined) activeSession.mouseState.hitEntity = hitEntity;

  const pt = activeSession.mouseState.hitPoint;
  const ptVec = pt ? createVec3(pt.x, pt.y, pt.z) : null;
  const ent = activeSession.mouseState.hitEntity;

  activeSession.inputListeners.mouseDown.forEach(cb => callLuaCallback(cb, button, ptVec, ent));
  emitWorldEvent('mousedown', button, ptVec, ent);
};

export const dispatchInputMouseUp = (button = 0, hitPoint?: { x: number; y: number; z: number }, hitEntity?: any) => {
  activeSession.mouseState.isDown = false;
  const pt = hitPoint ?? activeSession.mouseState.hitPoint;
  const ptVec = pt ? createVec3(pt.x, pt.y, pt.z) : null;
  const ent = hitEntity ?? activeSession.mouseState.hitEntity;

  activeSession.inputListeners.mouseUp.forEach(cb => callLuaCallback(cb, button, ptVec, ent));
  emitWorldEvent('mouseup', button, ptVec, ent);
};

export const dispatchInputMouseMove = (x: number, y: number) => {
  activeSession.mouseState.x = x;
  activeSession.mouseState.y = y;
  const posVec = createVec3(x, y, 0);
  activeSession.inputListeners.mouseMove.forEach(cb => callLuaCallback(cb, posVec, x, y));
  emitWorldEvent('mousemove', posVec, x, y);
};

export const dispatchKeyDown = (key: string) => {
  const rawLower = String(key ?? '').toLowerCase();
  const normalized = normalizeKeyName(rawLower);
  activeSession.keysDown.add(rawLower);
  activeSession.keysDown.add(normalized);

  activeSession.inputListeners.keyDown.forEach(cb => callLuaCallback(cb, key));
  emitWorldEvent('keydown', key);
};

export const dispatchKeyUp = (key: string) => {
  const rawLower = String(key ?? '').toLowerCase();
  const normalized = normalizeKeyName(rawLower);
  activeSession.keysDown.delete(rawLower);
  activeSession.keysDown.delete(normalized);

  activeSession.inputListeners.keyUp.forEach(cb => callLuaCallback(cb, key));
  emitWorldEvent('keyup', key);
};

export const triggerToolSwing = (playerObj?: any) => {
  const now = Date.now();
  if (!playerObj || playerObj === activeSession.localPlayerInstance) {
    activeSession.localLastToolSwing = now;
    if (typeof window !== 'undefined') {
      (window as any).__bricklaLastToolSwing = now;
    }
  }
  if (playerObj && playerObj._remoteUid) {
    const p2p = activeSession.p2pManager;
    if (p2p) {
      const rp = p2p.remotePlayers.get(playerObj._remoteUid);
      if (rp) {
        rp.lastToolSwing = now;
        if (p2p.onRemotePlayersChange) {
          p2p.onRemotePlayersChange(new Map(p2p.remotePlayers));
        }
      }
    }
  }
};

export const dispatchToolEquipped = (toolBlock: Block, playerObj?: any) => {
  if (!playerObj) {
    activeSession.equippedTool = toolBlock;
    activeSession.onEquippedToolChange?.(toolBlock);

    if (activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
      activeSession.sendClientCommand('TOOL_EQUIPPED', {
        toolId: toolBlock.id,
        toolName: toolBlock.name,
        toolPreset: (toolBlock as any).toolPreset,
        toolBlock
      });
    }
  }

  let ent = activeSession.wrappedBlocksMap.get(toolBlock.id);
  if (!ent && (activeSession as any).wrapEntity) {
    ent = (activeSession as any).wrapEntity(toolBlock);
  }
  const localPlr = playerObj || activeSession.localPlayerInstance;
  if (ent && !ent._isDestroyed) {
    ent._fireEvent('equipped', localPlr);
  }

  // Built-in presets passive stat boosts (e.g. speed coil, gravity coil)
  const preset = (toolBlock as any).toolPreset || (toolBlock as any).preset;
  const nameLower = (toolBlock.name || '').toLowerCase();
  if (!playerObj && (preset === 'coil' || nameLower.includes('coil'))) {
    if (nameLower.includes('gravity') || nameLower.includes('jump')) {
      activeSession.localPlayerJumpPower = 95;
    } else {
      activeSession.localPlayerState?.setWalkSpeed(30);
    }
  }

  emitWorldEvent('toolequipped', ent || toolBlock, localPlr);
};

export const dispatchToolUnequipped = (toolBlock: Block, playerObj?: any) => {
  if (!playerObj) {
    if (activeSession.equippedTool?.id === toolBlock.id) {
      activeSession.equippedTool = null;
      activeSession.onEquippedToolChange?.(null);
    }

    if (activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
      activeSession.sendClientCommand('TOOL_UNEQUIPPED', {
        toolId: toolBlock.id,
        toolName: toolBlock.name,
        toolPreset: (toolBlock as any).toolPreset,
        toolBlock
      });
    }
  }

  let ent = activeSession.wrappedBlocksMap.get(toolBlock.id);
  if (!ent && (activeSession as any).wrapEntity) {
    ent = (activeSession as any).wrapEntity(toolBlock);
  }
  const localPlr = playerObj || activeSession.localPlayerInstance;
  if (ent && !ent._isDestroyed) {
    ent._fireEvent('unequipped', localPlr);
  }

  // Restore passive stat boosts if coil unequipped
  const preset = (toolBlock as any).toolPreset || (toolBlock as any).preset;
  const nameLower = (toolBlock.name || '').toLowerCase();
  if (!playerObj && (preset === 'coil' || nameLower.includes('coil'))) {
    activeSession.localPlayerJumpPower = 50;
    activeSession.localPlayerState?.setWalkSpeed(16);
  }

  emitWorldEvent('toolunequipped', ent || toolBlock, localPlr);
};

export const dispatchToolActivated = (
  toolBlock: Block,
  hitPoint?: { x: number; y: number; z: number } | null,
  hitEntity?: any,
  playerObj?: any,
  aimDirection?: { x: number; y: number; z: number } | null
) => {
  let finalHitPoint = hitPoint || null;
  let finalHitEntity = hitEntity || null;
  let finalAimDir = aimDirection || null;

  triggerToolSwing(playerObj);

  if (!playerObj) {
    if (!finalHitPoint || !finalAimDir) {
      const ray = activeSession.getCameraRay?.(activeSession.mouseState.x, activeSession.mouseState.y);
      if (ray) {
        if (!finalAimDir) {
          finalAimDir = { x: ray.direction.x, y: ray.direction.y, z: ray.direction.z };
        }
        if (!finalHitPoint) {
          const hit = (activeSession as any).World?.raycast?.(
            createVec3(ray.origin.x, ray.origin.y, ray.origin.z),
            createVec3(ray.direction.x, ray.direction.y, ray.direction.z),
            1000,
            { ignore: [activeSession.localPlayerInstance] }
          );
          if (hit) {
            finalHitPoint = hit.point || hit.position;
            finalHitEntity = hit.entity;
          } else {
            finalHitPoint = {
              x: ray.origin.x + ray.direction.x * 150,
              y: ray.origin.y + ray.direction.y * 150,
              z: ray.origin.z + ray.direction.z * 150
            };
          }
        }
      } else if (activeSession.mouseState.hitPoint && !finalHitPoint) {
        finalHitPoint = activeSession.mouseState.hitPoint;
        finalHitEntity = activeSession.mouseState.hitEntity;
      }
    }
  }

  if (!playerObj && activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
    activeSession.sendClientCommand('TOOL_ACTIVATED', {
      toolId: toolBlock.id,
      toolName: toolBlock.name,
      toolPreset: (toolBlock as any).toolPreset,
      hitPoint: finalHitPoint || null,
      hitEntityId: finalHitEntity?._id || finalHitEntity?.id || null,
      aimDirection: finalAimDir || null,
      toolBlock
    });
    return;
  }

  let ent = activeSession.wrappedBlocksMap.get(toolBlock.id);
  if (!ent && (activeSession as any).wrapEntity) {
    ent = (activeSession as any).wrapEntity(toolBlock);
  }

  const ptVec = finalHitPoint ? createVec3(finalHitPoint.x, finalHitPoint.y, finalHitPoint.z) : null;
  const targetPlr = playerObj || activeSession.localPlayerInstance;

  const prevPlr = activeSession._currentExecutingPlayer;
  const prevAim = activeSession._currentExecutingPlayerAimDir;
  const prevPt = activeSession._currentExecutingPlayerHitPoint;
  const prevEnt = activeSession._currentExecutingPlayerHitEntity;
  if (playerObj) {
    activeSession._currentExecutingPlayer = playerObj;
    if (finalAimDir) {
      activeSession._currentExecutingPlayerAimDir = createVec3(finalAimDir.x, finalAimDir.y, finalAimDir.z);
    }
    if (finalHitPoint) {
      activeSession._currentExecutingPlayerHitPoint = finalHitPoint;
      activeSession._currentExecutingPlayerHitEntity = finalHitEntity;
    }
  }

  try {
    if (ent && !ent._isDestroyed) {
      ent._fireEvent('activated', targetPlr, ptVec, finalHitEntity);
    }

    emitWorldEvent('toolactivated', ent || toolBlock, targetPlr, ptVec, finalHitEntity);
  } finally {
    activeSession._currentExecutingPlayer = prevPlr;
    activeSession._currentExecutingPlayerAimDir = prevAim;
    activeSession._currentExecutingPlayerHitPoint = prevPt;
    activeSession._currentExecutingPlayerHitEntity = prevEnt;
  }

  // If preset is potion, apply default heal
  const preset = (toolBlock as any).toolPreset || (toolBlock as any).preset;
  if (preset === 'potion' || (toolBlock.name || '').toLowerCase().includes('potion')) {
    targetPlr?.heal?.(35);
  }
};

export const dispatchToolDeactivated = (toolBlock: Block, playerObj?: any) => {
  if (!playerObj && activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
    activeSession.sendClientCommand('TOOL_DEACTIVATED', {
      toolId: toolBlock.id,
      toolName: toolBlock.name,
      toolPreset: (toolBlock as any).toolPreset,
      toolBlock
    });
    return;
  }
  let ent = activeSession.wrappedBlocksMap.get(toolBlock.id);
  if (!ent && (activeSession as any).wrapEntity) {
    ent = (activeSession as any).wrapEntity(toolBlock);
  }
  const targetPlr = playerObj || activeSession.localPlayerInstance;
  if (ent && !ent._isDestroyed) {
    ent._fireEvent('deactivated', targetPlr);
  }
};

export const dispatchDropTool = (toolBlock: Block, playerObj?: any) => {
  if (!playerObj && activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
    activeSession.sendClientCommand('TOOL_DROP', {
      toolId: toolBlock.id,
      toolName: toolBlock.name,
      toolPreset: (toolBlock as any).toolPreset,
      toolBlock
    });
    if (activeSession.playerBackpack) {
      activeSession.playerBackpack = activeSession.playerBackpack.filter(b => b.id !== toolBlock.id);
      activeSession.onBackpackChange?.(activeSession.playerBackpack);
    }
    if (activeSession.equippedTool?.id === toolBlock.id) {
      activeSession.equippedTool = null;
      activeSession.onEquippedToolChange?.(null);
    }
    return;
  }
  if (activeSession.onDropToolCallback && !playerObj) {
    activeSession.onDropToolCallback(toolBlock);
    return;
  }
  if (activeSession.playerBackpack) {
    activeSession.playerBackpack = activeSession.playerBackpack.filter(b => b.id !== toolBlock.id);
    activeSession.onBackpackChange?.(activeSession.playerBackpack);
  }
  if (activeSession.equippedTool?.id === toolBlock.id) {
    dispatchToolUnequipped(toolBlock, playerObj);
  }
  let ent = activeSession.wrappedBlocksMap.get(toolBlock.id);
  if (!ent && (activeSession as any).wrapEntity) {
    ent = (activeSession as any).wrapEntity(toolBlock);
  }
  if (ent && !ent._isDestroyed) {
    ent._fireEvent('dropped', playerObj || activeSession.localPlayerInstance);
  }
};

export const createRaycastResult = (
  entity: any,
  hitPoint: any,
  hitNormal: any,
  distance: number,
  material = 'plastic'
) => {
  return {
    _id: `RaycastResult_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    _isRaycastResult: true,
    entity: entity,
    instance: entity,
    part: entity,
    position: hitPoint,
    normal: hitNormal,
    distance: distance,
    material: material,
    toString: () => `[RaycastResult: ${entity?.name || 'Entity'} at ${hitPoint.toString()}, dist: ${distance.toFixed(2)}]`
  };
};

const applyEasing = (type: string, t: number): number => {
  switch (type.toLowerCase()) {
    case 'quad':
    case 'easeout':
    case 'easeoutquad':
      return t * (2 - t);
    case 'easein':
    case 'easeinquad':
      return t * t;
    case 'easeinout':
    case 'easeinoutquad':
      return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    case 'cubic':
    case 'easeoutcubic': {
      const f = t - 1;
      return f * f * f + 1;
    }
    case 'easeincubic':
      return t * t * t;
    case 'easeinoutcubic':
      return t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1;
    case 'sine':
    case 'easeoutsine':
      return Math.sin((t * Math.PI) / 2);
    case 'easeinsine':
      return 1 - Math.cos((t * Math.PI) / 2);
    case 'easeinoutsine':
      return -(Math.cos(Math.PI * t) - 1) / 2;
    case 'expo':
    case 'easeoutexpo':
      return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
    case 'easeinexpo':
      return t === 0 ? 0 : Math.pow(2, 10 * t - 10);
    case 'back':
    case 'easeoutback': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case 'bounce':
    case 'easeoutbounce': {
      const n1 = 7.5625;
      const d1 = 2.75;
      if (t < 1 / d1) return n1 * t * t;
      if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
      if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
      return n1 * (t -= 2.625 / d1) * t + 0.984375;
    }
    case 'elastic':
    case 'easeoutelastic': {
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    }
    case 'linear':
    default:
      return t;
  }
};

const stepTweens = (dt: number) => {
  if (activeSession.tweens.length === 0) return;
  const finishedTweens: any[] = [];

  for (let i = activeSession.tweens.length - 1; i >= 0; i--) {
    const tw = activeSession.tweens[i];
    if (!tw || !tw.active) continue;

    try {
      tw.elapsed += dt;
      const safeDuration = tw.duration > 0 ? tw.duration : 0.0001;
      const progress = Math.min(1, tw.elapsed / safeDuration);
      const factor = applyEasing(tw.easing, progress);

      const tgt = tw.target;
      if (tgt && !tgt._isDestroyed) {
        const guiEl: HTMLElement | null = tgt._guiEl || null;
        if (tw.props.position !== undefined && tw.startProps.position !== undefined) {
          if (guiEl) {
            const sp = tw.startProps.position;
            const ep = tw.props.position;
            if (typeof sp.x === 'number' && typeof ep.x === 'number') {
              setGuiElementProp(guiEl, 'position', { x: sp.x + (ep.x - sp.x) * factor, y: sp.y + (ep.y - sp.y) * factor });
            } else if (progress >= 1) {
              setGuiElementProp(guiEl, 'position', ep);
            }
          } else {
            const sp = tw.startProps.position;
            const ep = tw.props.position;
            const nx = sp.x + (ep.x - sp.x) * factor;
            const ny = sp.y + (ep.y - sp.y) * factor;
            const nz = sp.z + (ep.z - sp.z) * factor;
            if (typeof tgt.setPosition === 'function') tgt.setPosition(nx, ny, nz);
            else tgt.position = { x: nx, y: ny, z: nz };
          }
        }
        if (tw.props.size !== undefined && tw.startProps.size !== undefined) {
          if (guiEl) {
            const sp = tw.startProps.size;
            const ep = tw.props.size;
            if (typeof sp.x === 'number' && typeof ep.x === 'number') {
              setGuiElementProp(guiEl, 'size', { x: sp.x + (ep.x - sp.x) * factor, y: sp.y + (ep.y - sp.y) * factor });
            } else if (progress >= 1) {
              setGuiElementProp(guiEl, 'size', ep);
            }
          } else {
            const sp = tw.startProps.size;
            const ep = tw.props.size;
            tgt.setSize?.(
              sp.x + (ep.x - sp.x) * factor,
              sp.y + (ep.y - sp.y) * factor,
              sp.z + (ep.z - sp.z) * factor
            );
          }
        }
        if (tw.props.rotation !== undefined && tw.startProps.rotation !== undefined) {
          const sp = tw.startProps.rotation;
          const ep = tw.props.rotation;
          const rx = sp.x + (ep.x - sp.x) * factor;
          const ry = sp.y + (ep.y - sp.y) * factor;
          const rz = sp.z + (ep.z - sp.z) * factor;
          if (typeof tgt.setRotation === 'function') tgt.setRotation(rx, ry, rz);
          else tgt.rotation = { x: rx, y: ry, z: rz };
        }
        if (tw.props.fov !== undefined && tw.startProps.fov !== undefined) {
          const nextFov = tw.startProps.fov + (tw.props.fov - tw.startProps.fov) * factor;
          if (typeof tgt.setFov === 'function') tgt.setFov(nextFov);
          else tgt.fov = nextFov;
        }
        if (tw.props.brightness !== undefined && tw.startProps.brightness !== undefined) {
          tgt.brightness = tw.startProps.brightness + (tw.props.brightness - tw.startProps.brightness) * factor;
        }
        if (tw.props.time !== undefined && tw.startProps.time !== undefined) {
          tgt.time = tw.startProps.time + (tw.props.time - tw.startProps.time) * factor;
        }
        if (tw.props.fogStart !== undefined && tw.startProps.fogStart !== undefined) {
          tgt.fogStart = tw.startProps.fogStart + (tw.props.fogStart - tw.startProps.fogStart) * factor;
        }
        if (tw.props.fogEnd !== undefined && tw.startProps.fogEnd !== undefined) {
          tgt.fogEnd = tw.startProps.fogEnd + (tw.props.fogEnd - tw.startProps.fogEnd) * factor;
        }
        if (tw.props.transparency !== undefined && tw.startProps.transparency !== undefined) {
          const nextT = tw.startProps.transparency + (tw.props.transparency - tw.startProps.transparency) * factor;
          if (guiEl) setGuiElementProp(guiEl, 'transparency', nextT);
          else tgt.setTransparency?.(nextT);
        }
        if (tw.props.color !== undefined && tw.startProps.color !== undefined) {
          const from = colorFromHex(resolveColorHex(tw.startProps.color, '#cccccc'));
          const to = colorFromHex(resolveColorHex(tw.props.color, '#cccccc'));
          const c = createColor(
            from.r + (to.r - from.r) * factor,
            from.g + (to.g - from.g) * factor,
            from.b + (to.b - from.b) * factor
          );
          if (guiEl) setGuiElementProp(guiEl, 'color', c);
          else tgt.setColor?.(c);
        }
        if (tw.props.ambient !== undefined && tw.startProps.ambient !== undefined) {
          const from = colorFromHex(resolveColorHex(tw.startProps.ambient, '#666666'));
          const to = colorFromHex(resolveColorHex(tw.props.ambient, '#666666'));
          tgt.ambient = createColor(from.r + (to.r - from.r) * factor, from.g + (to.g - from.g) * factor, from.b + (to.b - from.b) * factor);
        }
        if (tw.props.fogColor !== undefined && tw.startProps.fogColor !== undefined) {
          const from = colorFromHex(resolveColorHex(tw.startProps.fogColor, '#87ceeb'));
          const to = colorFromHex(resolveColorHex(tw.props.fogColor, '#87ceeb'));
          tgt.fogColor = createColor(from.r + (to.r - from.r) * factor, from.g + (to.g - from.g) * factor, from.b + (to.b - from.b) * factor);
        }
        if (tw.props.skyColor !== undefined && tw.startProps.skyColor !== undefined) {
          const from = colorFromHex(resolveColorHex(tw.startProps.skyColor, '#87ceeb'));
          const to = colorFromHex(resolveColorHex(tw.props.skyColor, '#87ceeb'));
          tgt.skyColor = createColor(from.r + (to.r - from.r) * factor, from.g + (to.g - from.g) * factor, from.b + (to.b - from.b) * factor);
        }
      }

      if (progress >= 1) {
        tw.active = false;
        finishedTweens.push(tw);
        activeSession.tweens.splice(i, 1);
      }
    } catch (err) {
      console.error('[stepTweens]', err);
      tw.active = false;
      activeSession.tweens.splice(i, 1);
    }
  }

  for (let i = 0; i < finishedTweens.length; i++) {
    const tw = finishedTweens[i];
    try {
      if (typeof tw.onCompleteCallback === 'function') {
        callLuaCallback(tw.onCompleteCallback);
      }
      tw._fireCompleted?.();
    } catch (err) {
      console.error('[stepTweens:complete]', err);
    }
  }
};

const stepZones = () => {
  if (activeSession.zones.length === 0) return;
  const localPos = activeSession.localPlayerState?.getPosition?.() || { x: 0, y: 0, z: 0 };
  const isHost = activeSession.isHostAuthority !== false;
  const remotes = isHost ? (activeSession.getRemotePlayers?.() || []) : [];

  const checkPlayerInZone = (zone: any, key: string, px: number, py: number, pz: number, getPlayerObj: () => any) => {
    const isInside =
      px >= zone.min.x && px <= zone.max.x &&
      py >= zone.min.y && py <= zone.max.y &&
      pz >= zone.min.z && pz <= zone.max.z;

    const hadPlayer = zone.playersInside.has(key);
    if (isInside && !hadPlayer) {
      zone.playersInside.add(key);
      const plr = getPlayerObj();
      const enterCbs = Array.isArray(zone.onEnter) ? zone.onEnter.slice() : [];
      enterCbs.forEach((cb: any) => {
        try { callLuaCallback(cb, plr); } catch (err) { console.error('[stepZones:enter]', err); }
      });
    } else if (!isInside && hadPlayer) {
      zone.playersInside.delete(key);
      const plr = getPlayerObj();
      const leaveCbs = Array.isArray(zone.onLeave) ? zone.onLeave.slice() : [];
      leaveCbs.forEach((cb: any) => {
        try { callLuaCallback(cb, plr); } catch (err) { console.error('[stepZones:leave]', err); }
      });
    }
  };

  const zonesSnapshot = activeSession.zones.slice();
  for (let i = 0; i < zonesSnapshot.length; i++) {
    const zone = zonesSnapshot[i];
    if (!zone || zone.isDestroyed) continue;
    try {
      // Zones backed by an entity follow it (position/size can be changed or tweened from Lua)
      if (zone.entity && !zone.entity._isDestroyed) {
        const zp = zone.entity.position;
        const zs = zone.entity.size;
        if (zp && zs) {
          zone.min = { x: zp.x - zs.x / 2, y: zp.y - zs.y / 2, z: zp.z - zs.z / 2 };
          zone.max = { x: zp.x + zs.x / 2, y: zp.y + zs.y / 2, z: zp.z + zs.z / 2 };
        }
      }

      checkPlayerInZone(zone, 'local', localPos.x, localPos.y, localPos.z, () => activeSession.localPlayerInstance);

      if (isHost && remotes.length > 0) {
        for (let r = 0; r < remotes.length; r++) {
          const rp: any = remotes[r];
          if (!rp || !rp.uid) continue;
          const rpx = unitsToStuds(rp.x ?? 0);
          const rpy = unitsToStuds(rp.y ?? 0);
          const rpz = unitsToStuds(rp.z ?? 0);
          checkPlayerInZone(zone, rp.uid, rpx, rpy, rpz, () => createRemotePlayerProxy(rp));
        }
      }
    } catch (err) {
      console.error('[stepZones]', err);
    }
  }
};

export const dispatchFrameUpdate = (dt: number) => {
  if (activeSession.isPaused || activeSession.isRuntimeActive === false) return;
  const clampedDt = Math.min(Math.max(0, dt || 0), 0.1);
  const scaledDt = clampedDt * (activeSession.timeScale ?? 1.0);
  const dtVal = scaledDt > 0 ? scaledDt : (activeSession.lastDt || 0.016666);
  activeSession.lastDt = dtVal;

  // Step Tweens
  try { stepTweens(scaledDt); } catch (err) { console.error('[stepTweens]', err); }

  // Extended systems (movers, welds, flags, seats, billboards, render/heartbeat events, health events, ...)
  try { stepExtended(scaledDt); } catch (err) { console.error('[stepExtended]', err); }

  // Step Zones
  try { stepZones(); } catch (err) { console.error('[stepZones]', err); }

  // Step Camera Shake
  if (activeSession.cameraState.shakeDuration > 0) {
    activeSession.cameraState.shakeElapsed += scaledDt;
    if (activeSession.cameraState.shakeElapsed >= activeSession.cameraState.shakeDuration) {
      activeSession.cameraState.shakeDuration = 0;
      activeSession.cameraState.shakeIntensity = 0;
      activeSession.cameraState.shakeElapsed = 0;
    }
  }

  const updateCbs = activeSession.worldUpdateCallbacks.slice();
  for (let i = 0; i < updateCbs.length; i++) {
    try { callLuaCallback(updateCbs[i], dtVal); } catch (err) { console.error('[worldUpdateCallback]', err); }
  }
  try { emitWorldEvent('update', dtVal); } catch (err) { console.error('[emitWorldEvent:update]', err); }

  const wrappedSnapshot = activeSession.activeWrappedBlocks.slice();
  for (let i = 0; i < wrappedSnapshot.length; i++) {
    const ent = wrappedSnapshot[i];
    if (ent && !ent._isDestroyed) {
      try { ent._fireEvent('update', dtVal); } catch (err) { console.error('[entityUpdate]', err); }
    }
  }
};

export const dispatchNetworkMessage = (senderName: string, name: string, data: any, senderUid?: string) => {
  const codecDeps = activeSession._netCodecDeps;
  const senderPlayer =
    (senderUid ? playerRegistry.get(senderUid) : undefined) ||
    playerRegistry.find(senderName) ||
    (senderUid ? createRemotePlayerProxy({ uid: senderUid, displayName: senderName }) : null);

  // Reserved __brk.res (Host -> Requesting Client unicast RPC response)
  if (name === '__brk.res' && data?.id) {
    const pending = activeSession.pendingAskRequests?.get(data.id);
    if (pending) {
      clearTimeout(pending.timer);
      activeSession.pendingAskRequests?.delete(data.id);
      const decoded = codecDeps ? decodeNetArgs(data.data, codecDeps) : [data.data];
      pending.resolve?.(decoded.length <= 1 ? decoded[0] : decoded);
      if (pending.cb) {
        callLuaCallback(pending.cb, ...decoded);
      }
    }
    return;
  }

  // Reserved __brk.req (Client -> Host RPC handled strictly on Host, reply sent unicast via sendToUid)
  if (name === '__brk.req' && data?.id && data?.channel) {
    if (activeSession.isHostAuthority === false) return;
    const reqId = String(data.id);
    const reqChannel = String(data.channel);
    const replyUid = senderUid || senderPlayer?.uid || '';
    const decodedArgs = codecDeps ? decodeNetArgs(data.args ?? [], codecDeps) : (Array.isArray(data.args) ? data.args : [data.args]);

    const prevPlayer = activeSession._currentExecutingPlayer;
    if (senderPlayer) activeSession._currentExecutingPlayer = senderPlayer;
    try {
      let replied = false;
      const sendReply = (resVal: any) => {
        if (replied) return;
        replied = true;
        const encoded = codecDeps ? encodeNetArgs([resVal], codecDeps) : [resVal];
        if (replyUid && activeSession.sendNetworkMessageToUid) {
          activeSession.sendNetworkMessageToUid(replyUid, '__brk.res', { id: reqId, data: encoded });
        } else {
          activeSession.sendNetworkMessage?.('__brk.res', { id: reqId, data: encoded });
        }
      };

      const directHandler = activeSession.networkHandlers?.[reqChannel];
      if (typeof directHandler === 'function') {
        const ret = callLuaCallback(directHandler, senderPlayer, ...decodedArgs);
        if (ret !== undefined) sendReply(ret);
        return;
      }

      const srvListeners = activeSession.scopedNetworkListeners?.server?.[reqChannel] || [];
      if (srvListeners.length > 0) {
        for (const cb of srvListeners.slice()) {
          const ret = callLuaCallback(cb, senderPlayer, ...decodedArgs, sendReply);
          if (ret !== undefined && !replied) {
            sendReply(ret);
          }
        }
      }
    } finally {
      activeSession._currentExecutingPlayer = prevPlayer;
    }
    return;
  }

  // Legacy Network:request / respond envelopes (extendedApi)
  if (handleNetworkEnvelope(senderName, name, data, senderUid)) return;

  // Directional channels (B1)
  if (data && typeof data === 'object' && data.__brkDir === 'c2s') {
    if (activeSession.isHostAuthority === false) return;
    const srvListeners = activeSession.scopedNetworkListeners?.server?.[name] || [];
    const legacyListeners = (activeSession.networkListeners[name] || []).filter(
      (cb: any) => getCallbackScope(cb) !== 'client'
    );
    const decodedArgs = codecDeps ? decodeNetArgs(data.args ?? [], codecDeps) : (Array.isArray(data.args) ? data.args : [data.args]);
    const prevPlayer = activeSession._currentExecutingPlayer;
    if (senderPlayer) activeSession._currentExecutingPlayer = senderPlayer;
    try {
      srvListeners.slice().forEach(cb => callLuaCallback(cb, senderPlayer, ...decodedArgs));
      legacyListeners.slice().forEach(cb => callLuaCallback(cb, ...decodedArgs, senderPlayer?.name || senderName));
    } finally {
      activeSession._currentExecutingPlayer = prevPlayer;
    }
    return;
  }

  if (data && typeof data === 'object' && data.__brkDir === 's2c') {
    const cliListeners = activeSession.scopedNetworkListeners?.client?.[name] || [];
    const legacyListeners = activeSession.isHostAuthority === false
      ? (activeSession.networkListeners[name] || [])
      : (activeSession.networkListeners[name] || []).filter((cb: any) => getCallbackScope(cb) !== 'server');
    const decodedArgs = codecDeps ? decodeNetArgs(data.args ?? [], codecDeps) : (Array.isArray(data.args) ? data.args : [data.args]);
    cliListeners.slice().forEach(cb => callLuaCallback(cb, ...decodedArgs));
    legacyListeners.slice().forEach(cb => callLuaCallback(cb, ...decodedArgs, senderPlayer?.name || senderName));
    return;
  }

  // Unified legacy Network.send codec envelope
  if (data && typeof data === 'object' && data.__brkLegacy === true) {
    const decodedArgs = codecDeps
      ? decodeNetArgs(data.args ?? [], codecDeps)
      : (Array.isArray(data.args) ? data.args : [data.args]);
    const listeners = activeSession.networkListeners[name] || [];
    const prevPlayer = activeSession._currentExecutingPlayer;
    if (senderPlayer) activeSession._currentExecutingPlayer = senderPlayer;
    try {
      listeners.slice().forEach(cb => callLuaCallback(cb, ...decodedArgs, senderPlayer?.name || senderName));
      if (activeSession.isHostAuthority !== false) {
        const srvListeners = activeSession.scopedNetworkListeners?.server?.[name] || [];
        srvListeners.slice().forEach(cb => callLuaCallback(cb, senderPlayer, ...decodedArgs));
      } else {
        const cliListeners = activeSession.scopedNetworkListeners?.client?.[name] || [];
        cliListeners.slice().forEach(cb => callLuaCallback(cb, ...decodedArgs));
      }
    } finally {
      activeSession._currentExecutingPlayer = prevPlayer;
    }
    return;
  }

  // Legacy Network.on listeners (plain payloads)
  const listeners = activeSession.networkListeners[name] || [];
  const prevPlayer = activeSession._currentExecutingPlayer;
  if (senderPlayer) activeSession._currentExecutingPlayer = senderPlayer;
  try {
    listeners.slice().forEach(cb => callLuaCallback(cb, data, senderPlayer?.name || senderName));
    if (activeSession.isHostAuthority !== false) {
      const srvListeners = activeSession.scopedNetworkListeners?.server?.[name] || [];
      srvListeners.slice().forEach(cb => callLuaCallback(cb, senderPlayer, data));
    } else {
      const cliListeners = activeSession.scopedNetworkListeners?.client?.[name] || [];
      cliListeners.slice().forEach(cb => callLuaCallback(cb, data));
    }
  } finally {
    activeSession._currentExecutingPlayer = prevPlayer;
  }
};

export const dispatchMapLoaded = () => emitWorldEvent('maploaded');
export const dispatchLeavingMap = () => emitWorldEvent('leavingmap');

export const createPlayerCharacterModel = (playerObj: any) => {
  const head: any = {
    _id: `Head_${playerObj.name || 'Player'}`,
    _isEntity: true,
    _player: playerObj,
    name: 'Head',
    Name: 'Head',
    get position() {
      const p = playerObj.position;
      return createVec3(p.x, p.y + 1.5, p.z);
    },
    get Position() {
      return head.position;
    },
    toString: () => '[CharacterPart: Head]'
  };

  const torso: any = {
    _id: `Torso_${playerObj.name || 'Player'}`,
    _isEntity: true,
    _player: playerObj,
    name: 'Torso',
    Name: 'Torso',
    get position() { return playerObj.position; },
    get Position() { return playerObj.position; },
    toString: () => '[CharacterPart: Torso]'
  };

  const humanoidRootPart: any = {
    _id: `HumanoidRootPart_${playerObj.name || 'Player'}`,
    _isEntity: true,
    _player: playerObj,
    name: 'HumanoidRootPart',
    Name: 'HumanoidRootPart',
    get position() { return playerObj.position; },
    get Position() { return playerObj.position; },
    toString: () => '[CharacterPart: HumanoidRootPart]'
  };

  const humanoid: any = {
    _id: `Humanoid_${playerObj.name || 'Player'}`,
    _isEntity: true,
    _player: playerObj,
    className: 'Humanoid',
    ClassName: 'Humanoid',
    name: 'Humanoid',
    Name: 'Humanoid',
    get health() { return playerObj.health; },
    set health(v: number) { playerObj.setHealth(v); },
    get Health() { return playerObj.health; },
    set Health(v: number) { playerObj.setHealth(v); },
    get maxHealth() { return playerObj.maxHealth; },
    set maxHealth(v: number) { playerObj.setMaxHealth(v); },
    get MaxHealth() { return playerObj.maxHealth; },
    set MaxHealth(v: number) { playerObj.setMaxHealth(v); },
    get walkSpeed() { return playerObj.speed; },
    set walkSpeed(v: number) { playerObj.setSpeed(v); },
    get WalkSpeed() { return playerObj.speed; },
    set WalkSpeed(v: number) { playerObj.setSpeed(v); },
    get speed() { return playerObj.speed; },
    set speed(v: number) { playerObj.setSpeed(v); },
    get Speed() { return playerObj.speed; },
    set Speed(v: number) { playerObj.setSpeed(v); },
    get jumpPower() { return playerObj.jumpPower ?? 50; },
    set jumpPower(v: number) { if (typeof playerObj.setJumpPower === 'function') playerObj.setJumpPower(v); },
    get JumpPower() { return humanoid.jumpPower; },
    set JumpPower(v: number) { humanoid.jumpPower = v; },
    toString: () => '[Humanoid]'
  };
  humanoid.takeDamage = bindMethod(humanoid, (amt: any) => playerObj.takeDamage(amt));
  humanoid.TakeDamage = humanoid.takeDamage;
  humanoid.kill = bindMethod(humanoid, () => playerObj.kill());
  humanoid.Kill = humanoid.kill;
  humanoid.heal = bindMethod(humanoid, (amt: any) => playerObj.heal(amt));
  humanoid.Heal = humanoid.heal;
  humanoid.setHealth = bindMethod(humanoid, (v: any) => playerObj.setHealth(v));
  humanoid.SetHealth = humanoid.setHealth;
  humanoid.setSpeed = bindMethod(humanoid, (v: any) => playerObj.setSpeed(v));
  humanoid.SetSpeed = humanoid.setSpeed;

  const parts: Record<string, any> = {
    Head: head, head,
    Torso: torso, torso,
    HumanoidRootPart: humanoidRootPart, humanoidRootPart,
    Humanoid: humanoid, humanoid
  };

  const charModel: any = {
    _id: `Character_${playerObj.name || 'Player'}`,
    _isEntity: true,
    _player: playerObj,
    parent: playerObj,
    Parent: playerObj,
    get name() { return playerObj.name || 'Player'; },
    get Name() { return playerObj.name || 'Player'; },
    head,
    Head: head,
    torso,
    Torso: torso,
    humanoid,
    Humanoid: humanoid,
    humanoidRootPart,
    HumanoidRootPart: humanoidRootPart,
    get position() { return playerObj.position; },
    get Position() { return playerObj.position; },
    toString: () => `[Character: ${playerObj.name || 'Player'}]`
  };
  charModel.getChildren = bindMethod(charModel, () => {
    const list = [head, torso, humanoidRootPart, humanoid];
    if (!playerObj._isRemotePlayer && activeSession.equippedTool && (activeSession as any).wrapEntity) {
      list.push((activeSession as any).wrapEntity(activeSession.equippedTool));
    }
    return list;
  });
  charModel.GetChildren = charModel.getChildren;
  charModel.find = bindMethod(charModel, (nameArg: any) => {
    const n = String(nameArg ?? '').trim();
    if (!n) return null;
    if (parts[n]) return parts[n];
    const lower = n.toLowerCase();
    for (const key of Object.keys(parts)) {
      if (key.toLowerCase() === lower) return parts[key];
    }
    if (!playerObj._isRemotePlayer && activeSession.equippedTool && (activeSession.equippedTool.name === n || activeSession.equippedTool.id === n) && (activeSession as any).wrapEntity) {
      return (activeSession as any).wrapEntity(activeSession.equippedTool);
    }
    return null;
  });
  charModel.Find = charModel.find;
  charModel.findFirstChild = charModel.find;
  charModel.FindFirstChild = charModel.find;
  charModel.waitForChild = charModel.find;
  charModel.WaitForChild = charModel.find;
  charModel.findFirstChildOfClass = bindMethod(charModel, (clsArg: any) => {
    const cls = String(clsArg ?? '').trim().toLowerCase();
    if (cls === 'humanoid') return humanoid;
    if (cls === 'part' || cls === 'basepart') return torso;
    return null;
  });
  charModel.FindFirstChildOfClass = charModel.findFirstChildOfClass;
  charModel.findFirstChildWhichIsA = charModel.findFirstChildOfClass;
  charModel.FindFirstChildWhichIsA = charModel.findFirstChildOfClass;

  head.parent = charModel;
  head.Parent = charModel;
  torso.parent = charModel;
  torso.Parent = charModel;
  humanoidRootPart.parent = charModel;
  humanoidRootPart.Parent = charModel;
  humanoid.parent = charModel;
  humanoid.Parent = charModel;

  return charModel;
};

const attachCharacterModelToPlayer = (playerObj: any) => {
  if (!playerObj || playerObj.character) return playerObj;
  const builder = activeSession.createCharacterModel || createPlayerCharacterModel;
  const charModel = builder(playerObj);
  playerObj.character = charModel;
  playerObj.Character = charModel;
  if (charModel?.humanoid) {
    playerObj.humanoid = charModel.humanoid;
    playerObj.Humanoid = charModel.humanoid;
  }
  return playerObj;
};

export const createRemotePlayerProxy = (rp: any): any => {
  if (!rp) return null;
  const uid = rp.uid || rp.id || rp._id || '';
  if (uid && playerRegistry.get(uid)) {
    const existing = playerRegistry.get(uid);
    if (typeof existing._updateBacking === 'function') {
      existing._updateBacking(rp);
    }
    attachCharacterModelToPlayer(existing);
    return existing;
  }
  let backingRp = rp;
  const vec3Ctor = createVec3Constructor();
  const isHostAutorityHere = () => activeSession.isHostAuthority !== false;
  const warnClientPlayerWrite = (apiName: string) => {
    assertScope(
      { scope: activeSession.scriptExecutionScope, scriptId: activeSession.scriptExecutionId, scriptName: activeSession.scriptExecutionName },
      apiName,
      'server',
      (msg, src, sName) => pushDevConsoleLog(msg, 'warning', src, sName)
    );
  };

  const getLatestBacking = () => {
    const remotes = activeSession.getRemotePlayers?.() || [];
    return remotes.find((p: any) =>
      (uid && p.uid === uid) ||
      (backingRp.displayName && (p.displayName || '').toLowerCase() === String(backingRp.displayName).toLowerCase())
    ) || backingRp;
  };

  const getAuthoritative = () => (uid ? playerStateStore.getState(uid) : undefined);

  const proxy: any = {
    _id: uid || `RemotePlayer_${rp.displayName || 'Player'}`,
    _remoteUid: uid,
    _isRemotePlayer: true,
    id: uid,
    uid,
    _updateBacking(nextRp: any) {
      if (nextRp) backingRp = nextRp;
    },
    get name() {
      return backingRp.displayName || backingRp.name || backingRp.Name || 'Player';
    },
    get Name() {
      return proxy.name;
    },
    get health() {
      return getAuthoritative()?.health ?? getLatestBacking().health ?? 100;
    },
    set health(val: number) {
      proxy.setHealth(val);
    },
    get Health() {
      return proxy.health;
    },
    set Health(val: number) {
      proxy.setHealth(val);
    },
    get maxHealth() {
      return getAuthoritative()?.maxHealth ?? getLatestBacking().maxHealth ?? 100;
    },
    set maxHealth(val: number) {
      proxy.setMaxHealth(val);
    },
    get MaxHealth() {
      return proxy.maxHealth;
    },
    set MaxHealth(val: number) {
      proxy.setMaxHealth(val);
    },
    get speed() {
      return getAuthoritative()?.walkSpeed ?? getLatestBacking().walkSpeed ?? 16;
    },
    set speed(val: number) {
      proxy.setSpeed(val);
    },
    get Speed() {
      return proxy.speed;
    },
    set Speed(val: number) {
      proxy.setSpeed(val);
    },
    get walkSpeed() {
      return proxy.speed;
    },
    set walkSpeed(val: number) {
      proxy.setSpeed(val);
    },
    get WalkSpeed() {
      return proxy.speed;
    },
    set WalkSpeed(val: number) {
      proxy.setSpeed(val);
    },
    get scale() {
      return getAuthoritative()?.scale ?? getLatestBacking().scale ?? 1.0;
    },
    set scale(val: number) {
      proxy.setScale(val);
    },
    get Scale() {
      return proxy.scale;
    },
    set Scale(val: number) {
      proxy.setScale(val);
    },
    get alive() {
      return proxy.health > 0;
    },
    get Alive() {
      return proxy.health > 0;
    },
    get position() {
      const latest = getLatestBacking();
      const rawX = latest.x ?? backingRp.x ?? 0;
      const rawY = latest.y ?? backingRp.y ?? 0;
      const rawZ = latest.z ?? backingRp.z ?? 0;
      return vec3Ctor(unitsToStuds(rawX), unitsToStuds(rawY), unitsToStuds(rawZ));
    },
    set position(val: any) {
      proxy.teleport(val);
    },
    get Position() {
      return proxy.position;
    },
    set Position(val: any) {
      proxy.teleport(val);
    },
    get team() {
      const authState = getAuthoritative();
      const latest = getLatestBacking();
      const tName = authState ? authState.teamName : latest.teamName;
      if (!tName) return null;
      return activeSession.teamsMap?.get(tName) || { name: tName, color: authState?.teamColor || latest.teamColor || '#ffffff' };
    },
    set team(val: any) {
      proxy.setTeam(val);
    },
    get Team() {
      return proxy.team;
    },
    set Team(val: any) {
      proxy.setTeam(val);
    },
    get neutral() {
      return !proxy.team;
    },
    set neutral(val: boolean) {
      if (val) proxy.setTeam(null);
    },
    get Neutral() {
      return !proxy.team;
    },
    set Neutral(val: boolean) {
      if (val) proxy.setTeam(null);
    },
    GetName: () => proxy.name,
    GetPosition: () => proxy.position,
    GetHealth: () => proxy.health,
    GetWalkSpeed: () => proxy.speed,
    toString: () => `[RemotePlayer: ${proxy.name}]`
  };

  const proxyChattedSignal = createSignalUtil('chatted', proxy);
  proxy.Chatted = proxyChattedSignal;
  proxy.chatted = proxyChattedSignal;
  proxy.onChatted = bindMethod(proxy, (cb: any) => proxyChattedSignal.connect(cb));
  proxy.OnChatted = proxy.onChatted;
  proxy.chat = bindMethod(proxy, (msg: any, color?: any) => {
    if (activeSession.chatService) {
      activeSession.chatService.chat(proxy, msg, color);
    }
  });
  proxy.Chat = proxy.chat;
  proxy.say = proxy.chat;
  proxy.Say = proxy.chat;

  const sendUnicastPlayerAction = (payload: any) => {
    if (uid && activeSession.sendNetworkMessageToUid) {
      activeSession.sendNetworkMessageToUid(uid, 'REMOTE_PLAYER_ACTION', payload);
    } else {
      activeSession.sendNetworkMessage?.('REMOTE_PLAYER_ACTION', payload);
    }
  };

  proxy.setHealth = bindMethod(proxy, (h: any) => {
    warnClientPlayerWrite('Player.setHealth');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const maxH = proxy.maxHealth ?? 100;
    const num = Math.max(0, Math.min(maxH, Number(h ?? maxH)));
    backingRp.health = num;
    const latestRp = getLatestBacking();
    if (latestRp) latestRp.health = num;
    playerStateStore.setHealth(uid, num);
  });
  proxy.SetHealth = proxy.setHealth;

  proxy.setMaxHealth = bindMethod(proxy, (mh: any) => {
    warnClientPlayerWrite('Player.setMaxHealth');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const val = Math.max(1, Number(mh ?? 100) || 100);
    backingRp.maxHealth = val;
    const latestRp = getLatestBacking();
    if (latestRp) latestRp.maxHealth = val;
    playerStateStore.setMaxHealth(uid, val);
  });
  proxy.SetMaxHealth = proxy.setMaxHealth;

  proxy.takeDamage = bindMethod(proxy, (amount: any) => {
    warnClientPlayerWrite('Player.takeDamage');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    if (uid && activeSession.isPlayerForceFielded?.(uid)) return;
    const dmg = Math.max(0, Number(amount ?? 0) || 0);
    const cur = Number(proxy.health ?? 100);
    const nextH = Math.max(0, cur - dmg);
    backingRp.health = nextH;
    const latestRp = getLatestBacking();
    if (latestRp) latestRp.health = nextH;
    playerStateStore.setHealth(uid, nextH);
  });
  proxy.TakeDamage = proxy.takeDamage;

  proxy.heal = bindMethod(proxy, (amount: any) => {
    warnClientPlayerWrite('Player.heal');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const healAmt = Math.max(0, Number(amount ?? 0) || 0);
    const maxH = proxy.maxHealth ?? 100;
    const nextH = Math.min(maxH, Number(proxy.health ?? 100) + healAmt);
    backingRp.health = nextH;
    const latestRp = getLatestBacking();
    if (latestRp) latestRp.health = nextH;
    playerStateStore.setHealth(uid, nextH);
  });
  proxy.Heal = proxy.heal;

  proxy.kill = bindMethod(proxy, () => {
    proxy.setHealth(0);
  });
  proxy.Kill = proxy.kill;

  proxy.respawn = bindMethod(proxy, () => {
    warnClientPlayerWrite('Player.respawn');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const maxH = proxy.maxHealth ?? 100;
    backingRp.health = maxH;
    const latestRp = getLatestBacking();
    if (latestRp) latestRp.health = maxH;
    playerStateStore.setHealth(uid, maxH);
    sendUnicastPlayerAction({
      targetUid: uid,
      targetName: proxy.name,
      action: 'respawn'
    });
  });
  proxy.Respawn = proxy.respawn;

  proxy.setSpeed = bindMethod(proxy, (s: any) => {
    warnClientPlayerWrite('Player.setSpeed');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const spdNum = Number(s ?? 16);
    const spd = Math.max(0, Math.min(100, isNaN(spdNum) ? 16 : spdNum));
    backingRp.walkSpeed = spd;
    const latestRp = getLatestBacking();
    if (latestRp) latestRp.walkSpeed = spd;
    playerStateStore.setWalkSpeed(uid, spd);
  });
  proxy.SetSpeed = proxy.setSpeed;

  proxy.setScale = bindMethod(proxy, (s: any) => {
    warnClientPlayerWrite('Player.setScale');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const factor = Math.max(0.1, Math.min(5, Number(s ?? 1) || 1));
    backingRp.scale = factor;
    const latestRp = getLatestBacking();
    if (latestRp) latestRp.scale = factor;
    playerStateStore.setScale(uid, factor);
  });
  proxy.SetScale = proxy.setScale;

  proxy.teleport = bindMethod(proxy, (...args: any[]) => {
    warnClientPlayerWrite('Player.teleport');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const pos = parseVec3OrComponents(args, { x: 0, y: 5, z: 0 });
    sendUnicastPlayerAction({
      targetUid: uid,
      targetName: proxy.name,
      action: 'teleport',
      position: { x: pos.x, y: pos.y, z: pos.z }
    });
  });
  proxy.Teleport = proxy.teleport;

  proxy.setStat = bindMethod(proxy, (nameArg: any, valArg: any) => {
    warnClientPlayerWrite('Player.setStat');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const sName = String(nameArg ?? '').trim();
    if (!sName) return;
    if (!backingRp.leaderstats) backingRp.leaderstats = {};
    backingRp.leaderstats[sName] = valArg;
    const latestRp = getLatestBacking();
    if (latestRp && latestRp !== backingRp) {
      if (!latestRp.leaderstats) latestRp.leaderstats = {};
      latestRp.leaderstats[sName] = valArg;
    }
    playerStateStore.setStat(uid, sName, valArg);
  });
  proxy.SetStat = proxy.setStat;

  proxy.getStat = bindMethod(proxy, (nameArg: any) => {
    const sName = String(nameArg ?? '').trim();
    const auth = getAuthoritative();
    if (auth && auth.leaderstats && sName in auth.leaderstats) {
      return auth.leaderstats[sName];
    }
    return getLatestBacking().leaderstats?.[sName] ?? 0;
  });
  proxy.GetStat = proxy.getStat;

  proxy.addStat = bindMethod(proxy, (nameArg: any, amtArg: any) => {
    warnClientPlayerWrite('Player.addStat');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const sName = String(nameArg ?? '').trim();
    if (!sName) return;
    const delta = Number(amtArg ?? 0) || 0;
    playerStateStore.addStat(uid, sName, delta);
    const updatedVal = playerStateStore.getStat(uid, sName);
    if (!backingRp.leaderstats) backingRp.leaderstats = {};
    backingRp.leaderstats[sName] = updatedVal;
    const latestRp = getLatestBacking();
    if (latestRp && latestRp !== backingRp) {
      if (!latestRp.leaderstats) latestRp.leaderstats = {};
      latestRp.leaderstats[sName] = updatedVal;
    }
  });
  proxy.AddStat = proxy.addStat;

  const leaderstatsProxy = new Proxy({}, {
    get(_target, prop: string) {
      if (prop === '_id') return `Leaderstats_${proxy.name}`;
      if (prop === 'toString') return () => `[Leaderstats: ${proxy.name}]`;
      return proxy.getStat(prop);
    },
    set(_target, prop: string, value: any) {
      proxy.setStat(prop, value);
      return true;
    }
  });

  proxy.leaderstats = leaderstatsProxy;
  proxy.Leaderstats = leaderstatsProxy;

  proxy.setTeam = bindMethod(proxy, (teamArg: any) => {
    warnClientPlayerWrite('Player.setTeam');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const latestRp = getLatestBacking();
    if (!teamArg) {
      backingRp.teamName = null;
      backingRp.teamColor = undefined;
      if (latestRp) {
        latestRp.teamName = null;
        latestRp.teamColor = undefined;
      }
      playerStateStore.setTeam(uid, null, undefined);
      return;
    }
    const tName = typeof teamArg === 'string' ? teamArg : teamArg.name;
    const tObj = activeSession.teamsMap?.get(tName) || (typeof teamArg === 'object' ? teamArg : null);
    const tColor = tObj?.color || '#ffffff';
    backingRp.teamName = tName;
    backingRp.teamColor = tColor;
    if (latestRp) {
      latestRp.teamName = tName;
      latestRp.teamColor = tColor;
    }
    playerStateStore.setTeam(uid, tName, tColor);
  });
  proxy.SetTeam = proxy.setTeam;

  proxy.travelTo = bindMethod(proxy, (mapId: any, spawnName?: any) => {
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const cleanId = String(typeof mapId === 'object' ? (mapId?.sequentialId ?? mapId?.mapId ?? mapId?.id ?? '') : (mapId ?? '')).trim().replace(/^#/, '');
    if (!cleanId) return;
    sendUnicastPlayerAction({
      targetUid: uid,
      targetName: proxy.name,
      action: 'travelTo',
      mapId: cleanId,
      spawnName: typeof spawnName === 'string' && spawnName.trim() ? spawnName.trim() : undefined
    });
  });
  proxy.TravelTo = proxy.travelTo;

  const getRemoteBackpackList = (): Block[] => {
    if (!activeSession.remoteBackpacks) activeSession.remoteBackpacks = new Map();
    let list = activeSession.remoteBackpacks.get(uid);
    if (!list) {
      const live = activeSession.getLiveBlocks?.() || activeSession.activeWrappedBlocks.map((w: any) => w._raw).filter(Boolean);
      list = live.filter((b: Block) => {
        const pLower = (b.parentId || '').toLowerCase();
        return b.type === 'Tool' && (pLower === 'initialitems' || pLower === 'starterpack');
      });
      activeSession.remoteBackpacks.set(uid, [...list]);
    }
    return activeSession.remoteBackpacks.get(uid)!;
  };

  proxy.getBackpack = bindMethod(proxy, () => {
    const wrapFn = (activeSession as any).wrapEntity;
    return getRemoteBackpackList().map(b => (wrapFn ? wrapFn(b) : b));
  });
  proxy.GetBackpack = proxy.getBackpack;
  proxy.getTools = proxy.getBackpack;
  proxy.GetTools = proxy.getBackpack;

  proxy.getEquippedTool = bindMethod(proxy, () => {
    const eq = getLatestBacking().equippedTool;
    if (!eq) return null;
    const wrapFn = (activeSession as any).wrapEntity;
    return wrapFn ? wrapFn(eq) : eq;
  });
  proxy.GetEquippedTool = proxy.getEquippedTool;

  proxy.giveTool = bindMethod(proxy, (toolArg: any) => {
    warnClientPlayerWrite('Player.giveTool');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client' || !toolArg) return null;
    const wrapFn = (activeSession as any).wrapEntity;
    const live = activeSession.getLiveBlocks?.() || activeSession.activeWrappedBlocks.map((w: any) => w._raw).filter(Boolean);
    let toolBlock: Block | null = null;

    const cloneToolVirtual = (srcBlock: Block): Block => {
      const newToolId = 'tool_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      const clonedTool: Block = {
        ...globalThis.JSON.parse(globalThis.JSON.stringify(srcBlock)),
        id: newToolId,
        name: srcBlock.name || 'Tool',
        parentId: undefined,
        isVirtual: true,
        localOnly: true
      };
      const liveChildren = activeSession.activeWrappedBlocks
        .filter(c => !c._isDestroyed && c._raw?.parentId === srcBlock.id)
        .map(c => c._raw as Block);
      const childBlocks = liveChildren.length > 0 ? liveChildren : live.filter((b: Block) => b.parentId === srcBlock.id);
      const clonedScriptsToRun: Block[] = [];
      childBlocks.forEach((cb: Block) => {
        const clonedChild: Block = {
          ...globalThis.JSON.parse(globalThis.JSON.stringify(cb)),
          id: 'tool_child_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          parentId: newToolId,
          isVirtual: true,
          localOnly: true
        };
        wrapFn?.(clonedChild);
        if (clonedChild.type === 'Script' && clonedChild.source && activeSession.isHostAuthority !== false) {
          clonedScriptsToRun.push(clonedChild);
        }
      });
      if (wrapFn) wrapFn(clonedTool);
      if (clonedScriptsToRun.length > 0) {
        const liveNow = activeSession.activeWrappedBlocks.map(w => w._raw as Block).filter(Boolean);
        clonedScriptsToRun.forEach(cs => {
          if (shouldRunScriptOnStartup(cs, liveNow, cs.source)) {
            activeSession.runLuaSource?.(cs.source!, cs);
          }
        });
      }
      return clonedTool;
    };

    if (typeof toolArg === 'string') {
      const q = toolArg.trim().toLowerCase();
      const fromInitial = live.find((b: Block) => {
        const p = (b.parentId || '').toLowerCase();
        return (p === 'initialitems' || p === 'starterpack') && (b.id === toolArg || (b.name || '').toLowerCase() === q);
      });
      if (fromInitial) {
        toolBlock = cloneToolVirtual(fromInitial);
      } else {
        const preset = q;
        toolBlock = {
          id: 'tool_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          name: preset.charAt(0).toUpperCase() + preset.slice(1),
          type: 'Tool' as any,
          toolPreset: preset as any,
          x: 0, y: 0, z: 0,
          scale: [1, 1, 1],
          color: preset === 'sword' ? '#4a90e2' : preset === 'gun' ? '#e74c3c' : preset === 'potion' ? '#2ecc71' : '#f39c12'
        };
      }
    } else if (toolArg._isEntity && toolArg._raw) {
      const p = (toolArg._raw.parentId || '').toLowerCase();
      if (p === 'initialitems' || p === 'starterpack') {
        toolBlock = cloneToolVirtual(toolArg._raw);
      } else {
        toolBlock = toolArg._raw;
      }
    } else if (typeof toolArg === 'object') {
      toolBlock = {
        id: toolArg.id || ('tool_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)),
        name: toolArg.name || 'Tool',
        type: 'Tool' as any,
        toolPreset: (toolArg.toolPreset || toolArg.preset || undefined) as any,
        x: 0, y: 0, z: 0,
        scale: toolArg.scale || [1, 1, 1],
        color: toolArg.color || '#3b82f6',
        ...toolArg
      };
    }

    if (!toolBlock) return null;
    const list = getRemoteBackpackList();
    if (!list.some(b => b.id === toolBlock!.id)) {
      list.push(toolBlock);
    }
    const wrappedTool = wrapFn ? wrapFn(toolBlock) : toolBlock;
    activeSession.onRemoteToolGranted?.(uid, toolBlock.id);
    const cleanTool: any = { ...toolBlock };
    delete cleanTool.source;
    sendUnicastPlayerAction({
      targetUid: uid,
      targetName: proxy.name,
      action: 'giveTool',
      toolBlock: cleanTool
    });
    return wrappedTool;
  });
  proxy.GiveTool = proxy.giveTool;

  proxy.removeTool = bindMethod(proxy, (toolArg: any) => {
    warnClientPlayerWrite('Player.removeTool');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client' || !toolArg) return;
    const targetId = typeof toolArg === 'string' ? toolArg : (toolArg._id || toolArg.id || toolArg._raw?.id);
    const targetName = typeof toolArg === 'string' ? toolArg.toLowerCase() : '';
    const list = getRemoteBackpackList();
    const removed = list.filter(b => b.id === targetId || (targetName && (b.name || '').toLowerCase() === targetName));
    if (removed.length > 0 && activeSession.remoteBackpacks) {
      activeSession.remoteBackpacks.set(uid, list.filter(b => !removed.includes(b)));
      const removedIds = new Set(removed.map(r => r.id));
      const latestRp = getLatestBacking();
      let clearedEquipped = false;
      if (backingRp.equippedTool && removedIds.has(backingRp.equippedTool.id)) {
        backingRp.equippedTool = null;
        backingRp.equippedToolVisual = null;
        clearedEquipped = true;
      }
      if (latestRp && latestRp.equippedTool && removedIds.has(latestRp.equippedTool.id)) {
        latestRp.equippedTool = null;
        latestRp.equippedToolVisual = null;
        clearedEquipped = true;
      }
      if (clearedEquipped && activeSession.p2pManager?.remotePlayers) {
        activeSession.p2pManager.onRemotePlayersChange?.(new Map(activeSession.p2pManager.remotePlayers));
      }
      removed.forEach(r => {
        activeSession.onRemoteToolRemoved?.(uid, r.id);
        sendUnicastPlayerAction({
          targetUid: uid,
          targetName: proxy.name,
          action: 'removeTool',
          toolId: r.id
        });
      });
    }
  });
  proxy.RemoveTool = proxy.removeTool;

  proxy.clearBackpack = bindMethod(proxy, () => {
    warnClientPlayerWrite('Player.clearBackpack');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    if (!activeSession.remoteBackpacks) activeSession.remoteBackpacks = new Map();
    activeSession.remoteBackpacks.set(uid, []);
    backingRp.equippedTool = null;
    backingRp.equippedToolVisual = null;
    const latestRp = getLatestBacking();
    if (latestRp) {
      latestRp.equippedTool = null;
      latestRp.equippedToolVisual = null;
    }
    if (activeSession.p2pManager?.remotePlayers) {
      activeSession.p2pManager.onRemotePlayersChange?.(new Map(activeSession.p2pManager.remotePlayers));
    }
    activeSession.onRemoteToolsCleared?.(uid);
    sendUnicastPlayerAction({
      targetUid: uid,
      targetName: proxy.name,
      action: 'clearTools'
    });
  });
  proxy.ClearBackpack = proxy.clearBackpack;
  proxy.clearTools = proxy.clearBackpack;
  proxy.ClearTools = proxy.clearBackpack;

  proxy.giveForceField = bindMethod(proxy, (durationArg?: any) => {
    warnClientPlayerWrite('Player.giveForceField');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    const dur = durationArg === undefined ? 5 : (typeof durationArg === 'number' ? Math.max(0, durationArg) : (Number(durationArg) || 0));
    return spawnForceField(proxy, dur);
  });
  proxy.GiveForceField = proxy.giveForceField;

  proxy.removeForceField = bindMethod(proxy, () => {
    warnClientPlayerWrite('Player.removeForceField');
    if (!isHostAutorityHere() || activeSession.scriptExecutionScope === 'client') return;
    removeForceFieldsForPlayer(proxy);
  });
  proxy.RemoveForceField = proxy.removeForceField;

  Object.defineProperty(proxy, 'hasForceField', {
    get: () => isPlayerForceFieldedByUid(uid),
    enumerable: true,
    configurable: true
  });
  Object.defineProperty(proxy, 'HasForceField', {
    get: () => isPlayerForceFieldedByUid(uid),
    enumerable: true,
    configurable: true
  });

  attachCharacterModelToPlayer(proxy);

  return proxy;
};

export const syncRemoteTeamsList = (teamsData: any[]) => {
  if (!Array.isArray(teamsData)) return;
  if (!activeSession.teamsMap) activeSession.teamsMap = new Map();

  teamsData.forEach(td => {
    if (!td || !td.name) return;
    const tName = String(td.name);
    const existing = activeSession.teamsMap?.get(tName);
    if (existing) {
      if (td.color) existing._setColorSilent?.(td.color);
      if (td.autoHide !== undefined) existing._setAutoHideSilent?.(Boolean(td.autoHide));
      if (td.hasExplicitScore || td.score !== undefined) {
        existing._setScoreSilent?.(td.score ?? null, Boolean(td.hasExplicitScore));
      }
    } else {
      let colHex = td.color || '#ffffff';
      let autoHide = Boolean(td.autoHide);
      let teamScore: number | null = td.hasExplicitScore ? (Number(td.score) || 0) : (td.score !== undefined ? Number(td.score) : null);
      const playersList: any[] = [];
      const teamObj: any = {
        _id: `Team_${tName}`,
        get name() { return tName; },
        get color() { return colHex; },
        set color(val: any) { colHex = resolveColorHex(val, colHex); },
        _setColorSilent(val: string) { colHex = val; },
        get autoHide() { return autoHide; },
        set autoHide(val: boolean) { autoHide = Boolean(val); },
        _setAutoHideSilent(val: boolean) { autoHide = val; },
        get score() { return teamScore ?? 0; },
        set score(val: number) { teamScore = Number(val) || 0; },
        _setScoreSilent(val: number | null, explicit: boolean) { teamScore = explicit ? (Number(val) || 0) : null; },
        get hasExplicitScore() { return teamScore !== null; },
        _removePlayerInternal: (p: any) => {
          const idx = playersList.indexOf(p);
          if (idx !== -1) playersList.splice(idx, 1);
        },
        toString: () => `[Team: ${tName}]`
      };
      teamObj.setScore = bindMethod(teamObj, (s: any) => { teamScore = Number(s) || 0; });
      teamObj.addScore = bindMethod(teamObj, (d: any) => { teamScore = (teamScore ?? 0) + (Number(d) || 0); });
      teamObj.getScore = bindMethod(teamObj, () => teamScore ?? 0);
      teamObj.addPlayer = bindMethod(teamObj, (p: any) => {
        if (p && typeof p.setTeam === 'function') p.setTeam(teamObj);
      });
      teamObj.removePlayer = bindMethod(teamObj, (p: any) => {
        if (p && typeof p.setTeam === 'function') p.setTeam(null);
      });
      teamObj.getPlayers = bindMethod(teamObj, () => [...playersList]);
      teamObj.destroy = bindMethod(teamObj, () => { activeSession.teamsMap?.delete(tName); });
      activeSession.teamsMap!.set(tName, teamObj);
    }
  });

  const allTeams = Array.from(activeSession.teamsMap.values());
  activeSession.onTeamsListChangeCallbacks?.forEach(cb => cb(allTeams));
};

export const syncRemoteLighting = (data: any) => {
  if (!data || typeof data !== 'object') return;
  if (data.brightness !== undefined) activeSession.lighting.brightness = numOr(data.brightness, 1);
  if (data.ambient !== undefined && data.ambient !== null) {
    if (typeof data.ambient === 'number' && Number.isFinite(data.ambient)) {
      const c = Math.max(0, Math.min(255, Math.round((data.ambient <= 1 ? data.ambient * 255 : data.ambient))));
      const hex = c.toString(16).padStart(2, '0');
      activeSession.lighting.ambient = `#${hex}${hex}${hex}`;
    } else if (typeof data.ambient === 'string' && data.ambient.trim()) {
      activeSession.lighting.ambient = resolveColorHex(data.ambient, '#666666');
    }
  }
  const timeVal = data.time !== undefined ? data.time : data.timeOfDay;
  if (timeVal !== undefined) activeSession.lighting.time = numOr(timeVal, 14);
  if (data.fogColor !== undefined && data.fogColor !== null) activeSession.lighting.fogColor = String(data.fogColor);
  if (data.fogStart !== undefined) activeSession.lighting.fogStart = numOr(data.fogStart, 80);
  if (data.fogEnd !== undefined) activeSession.lighting.fogEnd = Number(data.fogEnd) || 500;
  if (data.skyColor !== undefined && data.skyColor !== null) activeSession.lighting.skyColor = String(data.skyColor);
  if (data.skybox && typeof data.skybox === 'object') {
    const s = (activeSession.sky ||= {});
    const faces: Array<'bk' | 'dn' | 'ft' | 'lf' | 'rt' | 'up'> = ['bk', 'dn', 'ft', 'lf', 'rt', 'up'];
    let anyPending = false;
    faces.forEach((f) => {
      const rawVal = data.skybox[f];
      if (rawVal === undefined) return;
      const trimmed = String(rawVal || '').trim();
      if (!trimmed) {
        s[f] = undefined;
        return;
      }
      if (/^(1|2)\/\d+$/.test(trimmed)) {
        anyPending = true;
        resolveBricklaAsset(trimmed).then((url) => {
          if (url) {
            s[f] = url;
            activeSession.onSkyChange?.({ bk: s.bk, dn: s.dn, ft: s.ft, lf: s.lf, rt: s.rt, up: s.up });
            s.onChangeCallbacks?.forEach(cb => cb());
            activeSession.lighting.onChangeCallbacks?.forEach(cb => cb());
          }
        }).catch(() => {});
      } else {
        s[f] = trimmed;
      }
    });
    if (!anyPending) {
      activeSession.onSkyChange?.({ bk: s.bk, dn: s.dn, ft: s.ft, lf: s.lf, rt: s.rt, up: s.up });
      s.onChangeCallbacks?.forEach(cb => cb());
    }
  }
  activeSession.lighting.onChangeCallbacks?.forEach(cb => cb());
};

export const dispatchPlayerAdded = (playerInfo: any, migrated = false) => {
  const uid = playerInfo?.uid || playerInfo?.id || playerInfo?._id || '';
  if (activeSession.isHostAuthority !== false && uid) {
    playerStateStore.ensurePlayer(uid, {
      leaderstats: playerInfo?.leaderstats,
      teamName: playerInfo?.teamName,
      teamColor: playerInfo?.teamColor,
      health: playerInfo?.health,
      maxHealth: playerInfo?.maxHealth,
      walkSpeed: playerInfo?.walkSpeed,
      scale: playerInfo?.scale
    });
  }
  const { proxy, isNew } = playerInfo?._id === 'PlayerLocal'
    ? { proxy: playerInfo, isNew: true }
    : playerRegistry.upsertRemote(playerInfo, createRemotePlayerProxy);

  if (proxy && !proxy.character && activeSession.createCharacterModel) {
    proxy.character = activeSession.createCharacterModel(proxy);
  }

  if (isNew || migrated) {
    activeSession.playerAddedSignals?.slice().forEach(cb => {
      if (typeof cb === 'function') callLuaCallback(cb, proxy, migrated);
      else if (typeof cb?.fire === 'function') cb.fire(proxy, migrated);
    });
  }
};

export const dispatchPlayerRemoving = (playerInfoOrUid: any) => {
  const uid = typeof playerInfoOrUid === 'string'
    ? playerInfoOrUid
    : (playerInfoOrUid?.uid || playerInfoOrUid?._remoteUid || playerInfoOrUid?.id || '');
  const removed = uid ? playerRegistry.remove(uid) : undefined;
  const wrapped = removed || (typeof playerInfoOrUid === 'object' ? createRemotePlayerProxy(playerInfoOrUid) : null);
  if (!wrapped) return;
  activeSession.playerRemovingSignals?.slice().forEach(cb => {
    if (typeof cb === 'function') callLuaCallback(cb, wrapped);
    else if (typeof cb?.fire === 'function') cb.fire(wrapped);
  });
  if (uid) {
    playerStateStore.removePlayer(uid);
  }
};

const BUILTIN_WORLD_EVENTS = new Set(['update', 'heartbeat', 'render', 'keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'toolequipped', 'toolunequipped', 'toolactivated', 'tooldropped', 'leavingmap', 'maploaded', 'childadded', 'childremoved']);
export const BUILTIN_ENTITY_EVENTS = new Set([
  'touch', 'click', 'mousedown', 'mouseup', 'update', 'destroy',
  'equipped', 'equip', 'unequipped', 'unequip', 'activated', 'activate',
  'deactivated', 'deactivate', 'dropped', 'drop',
  // extended instance model / classes (see extendedApi.ts)
  'childadded', 'childremoved', 'destroying', 'changed',
  'nearby', 'interact', 'enter', 'leave', 'ended', 'played', 'paused', 'stopped', 'hit',
  'seated', 'dismounted', 'pickedup', 'captured', 'returned', 'reachedtarget',
  'mouseenter', 'mouseleave', 'focuslost', 'textchanged'
]);



export const createGameApi = (
  blocks: Block[],
  updateBlocks: (action: 'add' | 'update' | 'delete', b: Block) => void,
  logOutput: (msg: string) => void,
  profileName: string,
  playerState?: {
    getHealth: () => number;
    setHealth: (h: number) => void;
    getWalkSpeed: () => number;
    setWalkSpeed: (s: number) => void;
  },
  currentBlock?: Block,
  triggerEvent?: 'touch' | 'none'
): Record<string, any> => {
  const cachedSession = activeSession._cachedSessionApi;
  if (cachedSession) {
    activeSession.logOutputCallback = logOutput;
    const targetBlock = currentBlock
      ? (currentBlock.type === 'Script' && currentBlock.parentId
          ? (activeSession.wrappedBlocksMap.get(currentBlock.parentId)?._raw || blocks.find(b => b.id === currentBlock.parentId) || currentBlock)
          : currentBlock)
      : undefined;
    const currentEntity = targetBlock ? cachedSession.wrapEntity(targetBlock) : (currentBlock ? cachedSession.wrapEntity(currentBlock) : null);
    const scriptEntity = currentBlock ? cachedSession.wrapEntity(currentBlock) : null;
    return {
      ...cachedSession.globals,
      entity: currentEntity,
      tool: currentEntity,
      script: scriptEntity
    };
  }

  activeSession.isRuntimeActive = true;
  const vec3 = createVec3Constructor();
  const color = createColorConstructor();
  activeSession.logOutputCallback = logOutput;

  const checkApiScope = (apiName: string, expected: ApiScopeKind, detail?: string) => {
    assertScope(
      {
        scope: activeSession.scriptExecutionScope,
        scriptId: activeSession.scriptExecutionId,
        scriptName: activeSession.scriptExecutionName
      },
      apiName,
      expected,
      (msg, src, sName) => pushDevConsoleLog(msg, 'warning', src, sName),
      detail
    );
  };

  // Every entity mutation funnels through updateBlocks. Wrap it so that
  //  - "changed" events fire for tracked properties,
  //  - runtime-only (virtual) instances such as values / GUI / effects never reach the map state or the network.
  const hostUpdateBlocks = updateBlocks;
  updateBlocks = (action, b) => {
    if (action === 'update') {
      const wrapped = activeSession.wrappedBlocksMap.get(b.id);
      if (wrapped && typeof wrapped._notifyChanged === 'function') wrapped._notifyChanged();
    }
    if ((b as any).isVirtual) return;
    hostUpdateBlocks(action, b);
  };

  const myUid =
    activeSession.p2pManager?.getMyUid?.() ||
    activeSession.p2pManager?.myUid ||
    'local_host';
  const myIsHost = activeSession.isHostAuthority !== false;
  const hostUid = activeSession.p2pManager?.serverId
    ? (myIsHost ? myUid : (activeSession.p2pManager?.hostUid || null))
    : myUid;
  playerRegistry.setIdentity(myUid, hostUid);
  if (myIsHost) {
    playerStateStore.ensurePlayer(myUid, {
      leaderstats: { ...(activeSession.leaderstats || {}) },
      teamName: activeSession.localPlayerTeam?.name ?? null,
      teamColor: activeSession.localPlayerTeam?.color,
      health: activeSession.localPlayerHealth ?? 100,
      maxHealth: activeSession.localPlayerMaxHealth ?? 100,
      walkSpeed: (activeSession.localPlayerState || playerState)?.getWalkSpeed?.() ?? 16,
      scale: activeSession.localPlayerScale ?? 1.0
    });
  }

  // Player.local implementation
  const localPlayer: any = {
    _id: 'PlayerLocal',
    _uid: myUid,
    uid: myUid,
    get _isHost() {
      return activeSession.isHostAuthority !== false;
    },
    get isHost() {
      return activeSession.isHostAuthority !== false;
    },
    get name() {
      return profileName || 'Player';
    },
    set name(val: string) {
      profileName = String(val || 'Player');
    },
    get Name() {
      return localPlayer.name;
    },
    set Name(val: string) {
      localPlayer.name = val;
    },
    get health() {
      const auth = playerStateStore.getState(myUid);
      if (auth && typeof auth.health === 'number') {
        if (
          auth.health <= 0 &&
          activeSession.isHostAuthority === false &&
          activeSession.spawnProtectionUntil &&
          Date.now() < activeSession.spawnProtectionUntil &&
          typeof activeSession.localPlayerHealth === 'number' &&
          activeSession.localPlayerHealth > 0
        ) {
          return activeSession.localPlayerHealth;
        }
        return auth.health;
      }
      if (typeof activeSession.localPlayerHealth === 'number') {
        return activeSession.localPlayerHealth;
      }
      const state = activeSession.localPlayerState || playerState;
      return state ? state.getHealth() : 100;
    },
    set health(val: number) {
      localPlayer.setHealth(val);
    },
    get Health() {
      return localPlayer.health;
    },
    set Health(val: number) {
      localPlayer.setHealth(val);
    },
    get maxHealth() {
      const auth = playerStateStore.getState(myUid);
      return auth?.maxHealth ?? activeSession.localPlayerMaxHealth ?? 100;
    },
    set maxHealth(val: number) {
      localPlayer.setMaxHealth(val);
    },
    get MaxHealth() {
      return localPlayer.maxHealth;
    },
    set MaxHealth(val: number) {
      localPlayer.setMaxHealth(val);
    },
    get speed() {
      const auth = playerStateStore.getState(myUid);
      if (auth && typeof auth.walkSpeed === 'number') return auth.walkSpeed;
      const state = activeSession.localPlayerState || playerState;
      return state ? state.getWalkSpeed() : 16;
    },
    set speed(val: number) {
      localPlayer.setSpeed(val);
    },
    get Speed() {
      return localPlayer.speed;
    },
    set Speed(val: number) {
      localPlayer.setSpeed(val);
    },
    get walkSpeed() {
      return localPlayer.speed;
    },
    set walkSpeed(val: number) {
      localPlayer.setSpeed(val);
    },
    get WalkSpeed() {
      return localPlayer.speed;
    },
    set WalkSpeed(val: number) {
      localPlayer.setSpeed(val);
    },
    get jumpPower() {
      return activeSession.localPlayerJumpPower ?? 50;
    },
    set jumpPower(val: number) {
      localPlayer.setJumpPower(val);
    },
    get JumpPower() {
      return localPlayer.jumpPower;
    },
    set JumpPower(val: number) {
      localPlayer.setJumpPower(val);
    },
    get position() {
      if (activeSession.localPlayerState?.getPosition) {
        const pos = activeSession.localPlayerState.getPosition();
        return createVec3(pos.x, pos.y, pos.z);
      }
      return createVec3(0, 0, 0);
    },
    set position(val: any) {
      localPlayer.teleport(val);
    },
    get Position() {
      return localPlayer.position;
    },
    set Position(val: any) {
      localPlayer.teleport(val);
    },
    get alive() {
      return localPlayer.health > 0;
    },
    get Alive() {
      return localPlayer.health > 0;
    },
    get scale() {
      const auth = playerStateStore.getState(myUid);
      return auth?.scale ?? activeSession.localPlayerScale ?? 1.0;
    },
    set scale(val: number) {
      localPlayer.setScale(val);
    },
    get Scale() {
      return localPlayer.scale;
    },
    set Scale(val: number) {
      localPlayer.setScale(val);
    },
    toString() {
      return `[Player: ${profileName || 'Player'}]`;
    }
  };

  const localChattedSignal = createSignalUtil('chatted', localPlayer);
  localPlayer.Chatted = localChattedSignal;
  localPlayer.chatted = localChattedSignal;
  localPlayer.onChatted = bindMethod(localPlayer, (cb: any) => localPlayer.on ? localPlayer.on('chatted', cb) : localChattedSignal.connect(cb));
  localPlayer.OnChatted = localPlayer.onChatted;
  localPlayer.chat = bindMethod(localPlayer, (msg: any, color?: any) => {
    if (activeSession.chatService) {
      activeSession.chatService.chat(localPlayer, msg, color);
    }
  });
  localPlayer.Chat = localPlayer.chat;
  localPlayer.say = localPlayer.chat;
  localPlayer.Say = localPlayer.chat;

  activeSession.localPlayerInstance = localPlayer;

  localPlayer.setHealth = bindMethod(localPlayer, (h: any) => {
    checkApiScope('Player.setHealth', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const maxH = localPlayer.maxHealth ?? 100;
    const num = Number(h ?? maxH);
    if (num > maxH || num < 0) {
      logAntiCheatEvent(`Health value ${num} out of bounds, clamped to [0, ${maxH}]`);
    }
    const clampedH = clamp(isNaN(num) ? maxH : num, 0, maxH);
    activeSession.localPlayerHealth = clampedH;
    playerStateStore.setHealth(myUid, clampedH);
    const state = activeSession.localPlayerState || playerState;
    if (state) state.setHealth(clampedH);
  });
  localPlayer.SetHealth = localPlayer.setHealth;

  localPlayer.setMaxHealth = bindMethod(localPlayer, (mh: any) => {
    checkApiScope('Player.setMaxHealth', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const val = Math.max(1, Number(mh ?? 100) || 100);
    activeSession.localPlayerMaxHealth = val;
    playerStateStore.setMaxHealth(myUid, val);
  });
  localPlayer.SetMaxHealth = localPlayer.setMaxHealth;

  localPlayer.setSpeed = bindMethod(localPlayer, (s: any) => {
    checkApiScope('Player.setSpeed', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const num = Number(s ?? 16);
    if (num > 100 || num < 0) {
      logAntiCheatEvent(`Speed value ${num} out of bounds, clamped to [0, 100]`);
    }
    const clampedS = clamp(isNaN(num) ? 16 : num, 0, 100);
    playerStateStore.setWalkSpeed(myUid, clampedS);
    const state = activeSession.localPlayerState || playerState;
    if (state) state.setWalkSpeed(clampedS);
  });
  localPlayer.SetSpeed = localPlayer.setSpeed;

  localPlayer.setJumpPower = bindMethod(localPlayer, (p: any) => {
    const num = Math.max(0, Math.min(200, numOr(p, 50)));
    activeSession.localPlayerJumpPower = num;
  });
  localPlayer.SetJumpPower = localPlayer.setJumpPower;

  localPlayer.teleport = bindMethod(localPlayer, (...args: any[]) => {
    checkApiScope('Player.teleport', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const pos = parseVec3OrComponents(args, { x: 0, y: 0, z: 0 });
    if (activeSession.teleportPlayerCallback) {
      activeSession.teleportPlayerCallback(pos);
    }
  });
  localPlayer.Teleport = localPlayer.teleport;

  localPlayer.takeDamage = bindMethod(localPlayer, (amount: any) => {
    checkApiScope('Player.takeDamage', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    if (isLocalForceFielded() || (myUid && isPlayerForceFieldedByUid(myUid))) return;
    const dmg = Math.max(0, Number(amount ?? 0) || 0);
    const maxH = localPlayer.maxHealth ?? 100;
    const currentH = localPlayer.health;
    const nextH = clamp(currentH - dmg, 0, maxH);
    activeSession.localPlayerHealth = nextH;
    playerStateStore.setHealth(myUid, nextH);
    const state = activeSession.localPlayerState || playerState;
    if (state) {
      state.setHealth(nextH);
    }
  });
  localPlayer.TakeDamage = localPlayer.takeDamage;

  localPlayer.heal = bindMethod(localPlayer, (amount: any) => {
    checkApiScope('Player.heal', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const healAmt = Math.max(0, Number(amount ?? 0) || 0);
    const maxH = localPlayer.maxHealth ?? 100;
    const currentH = localPlayer.health;
    const nextH = clamp(currentH + healAmt, 0, maxH);
    activeSession.localPlayerHealth = nextH;
    playerStateStore.setHealth(myUid, nextH);
    const state = activeSession.localPlayerState || playerState;
    if (state) {
      state.setHealth(nextH);
    }
  });
  localPlayer.Heal = localPlayer.heal;

  localPlayer.kill = bindMethod(localPlayer, () => {
    localPlayer.setHealth(0);
  });
  localPlayer.Kill = localPlayer.kill;

  localPlayer.respawn = bindMethod(localPlayer, () => {
    checkApiScope('Player.respawn', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    if (activeSession.respawnPlayerCallback) {
      activeSession.respawnPlayerCallback();
    }
  });
  localPlayer.Respawn = localPlayer.respawn;

  localPlayer.giveForceField = bindMethod(localPlayer, (durationArg?: any) => {
    checkApiScope('Player.giveForceField', 'server');
    const dur = durationArg === undefined ? 5 : (typeof durationArg === 'number' ? Math.max(0, durationArg) : (Number(durationArg) || 0));
    return spawnForceField(localPlayer, dur);
  });
  localPlayer.GiveForceField = localPlayer.giveForceField;

  localPlayer.removeForceField = bindMethod(localPlayer, () => {
    checkApiScope('Player.removeForceField', 'server');
    removeForceFieldsForPlayer(localPlayer);
  });
  localPlayer.RemoveForceField = localPlayer.removeForceField;

  Object.defineProperty(localPlayer, 'hasForceField', {
    get: () => isLocalForceFielded() || (myUid ? isPlayerForceFieldedByUid(myUid) : false),
    enumerable: true,
    configurable: true
  });
  Object.defineProperty(localPlayer, 'HasForceField', {
    get: () => isLocalForceFielded() || (myUid ? isPlayerForceFieldedByUid(myUid) : false),
    enumerable: true,
    configurable: true
  });

  localPlayer.sit = bindMethod(localPlayer, () => {
    activeSession.localPlayerSitting = true;
    activeSession.onSitChangeCallbacks?.forEach(cb => cb(true));
  });

  localPlayer.setScale = bindMethod(localPlayer, (s: any) => {
    checkApiScope('Player.setScale', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const factor = Math.max(0.1, Math.min(5, Number(s ?? 1) || 1));
    activeSession.localPlayerScale = factor;
    playerStateStore.setScale(myUid, factor);
    activeSession.onAvatarChangeCallbacks?.forEach(cb => cb());
  });
  localPlayer.SetScale = localPlayer.setScale;

  const triggerTeleport = (mapIdArg: any, spawnNameArg?: any) => {
    if (mapIdArg === undefined || mapIdArg === null) return;

    let resolvedMapId: any = mapIdArg;
    if (typeof mapIdArg === 'object') {
      if (mapIdArg._id === 'World' || mapIdArg._isSystemObject) {
        logOutput('[Warn] travelTo: ID ou nome do mapa destino inválido.');
        return;
      }
      resolvedMapId = mapIdArg.sequentialId ?? mapIdArg.mapId ?? mapIdArg.id;
    }

    let cleanMapId = String(resolvedMapId ?? '').trim();
    if (/^#\d+$/.test(cleanMapId)) cleanMapId = cleanMapId.slice(1);
    if (!cleanMapId || cleanMapId === '[World]') {
      logOutput('[Warn] travelTo: informe o ID numérico ou nome do mapa destino.');
      return;
    }

    const spawnName = typeof spawnNameArg === 'string' && spawnNameArg.trim() !== ''
      ? spawnNameArg.trim()
      : null;

    activeSession.pendingSpawnName = spawnName;
    if (activeSession.travelToCallback) {
      activeSession.travelToCallback(cleanMapId, spawnName ?? undefined);
    } else {
      logOutput('[Warn] travelTo: travelToCallback not registered in current viewport.');
    }
  };

  localPlayer.travelTo = bindMethod(localPlayer, (mapId: any, spawnName?: any) => {
    triggerTeleport(mapId, spawnName);
  });
  localPlayer.TravelTo = localPlayer.travelTo;

  localPlayer.setCheckpoint = bindMethod(localPlayer, (cpArg: any) => {
    if (!cpArg) return;
    activeSession.lastCheckpointEntity = cpArg;
    const pos = cpArg.position ? toVec3(cpArg.position) : toVec3(cpArg);
    if (!activeSession.checkpointsMap) activeSession.checkpointsMap = new Map();
    activeSession.checkpointsMap.set(9999, { x: pos.x, y: pos.y + 1, z: pos.z });
    activeSession.localPlayerCheckpoint = 9999;
  });

  localPlayer.setStat = bindMethod(localPlayer, (nameArg: any, valArg: any) => {
    checkApiScope('Player.setStat', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const sName = String(nameArg ?? '').trim();
    if (!sName) return;
    playerStateStore.setStat(myUid, sName, valArg);
    if (!activeSession.leaderstats) activeSession.leaderstats = {};
    activeSession.leaderstats[sName] = valArg;
    activeSession.onLeaderstatsChangeCallbacks?.forEach(cb => cb({ ...activeSession.leaderstats! }));
  });

  localPlayer.getStat = bindMethod(localPlayer, (nameArg: any) => {
    const sName = String(nameArg ?? '').trim();
    const auth = playerStateStore.getState(myUid);
    if (auth && auth.leaderstats && sName in auth.leaderstats) {
      return auth.leaderstats[sName];
    }
    return activeSession.leaderstats?.[sName] ?? 0;
  });

  localPlayer.addStat = bindMethod(localPlayer, (nameArg: any, amtArg: any) => {
    checkApiScope('Player.addStat', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const sName = String(nameArg ?? '').trim();
    if (!sName) return;
    const delta = Number(amtArg ?? 0) || 0;
    playerStateStore.addStat(myUid, sName, delta);
    const updatedVal = playerStateStore.getStat(myUid, sName);
    if (!activeSession.leaderstats) activeSession.leaderstats = {};
    activeSession.leaderstats[sName] = updatedVal;
    activeSession.onLeaderstatsChangeCallbacks?.forEach(cb => cb({ ...activeSession.leaderstats! }));
  });

  const leaderstatsProxy = new Proxy({}, {
    get(target, prop: string) {
      if (prop === '_id') return 'LeaderstatsProxy';
      if (prop === 'toString') return () => '[Leaderstats]';
      return localPlayer.getStat(prop);
    },
    set(target, prop: string, value: any) {
      localPlayer.setStat(prop, value);
      return true;
    }
  });

  localPlayer.leaderstats = leaderstatsProxy;
  localPlayer.Leaderstats = leaderstatsProxy;

  localPlayer.setTeam = bindMethod(localPlayer, (teamArg: any) => {
    checkApiScope('Player.setTeam', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    if (!teamArg) {
      if (activeSession.localPlayerTeam && typeof activeSession.localPlayerTeam.removePlayer === 'function') {
        activeSession.localPlayerTeam.removePlayer(localPlayer);
      } else {
        activeSession.localPlayerTeam = undefined;
        playerStateStore.setTeam(myUid, null, undefined);
        activeSession.onTeamChangeCallbacks?.forEach(cb => cb(undefined));
        activeSession.onTeamsListChangeCallbacks?.forEach(cb => cb(Array.from(activeSession.teamsMap?.values() || [])));
      }
      return;
    }
    const targetTeam = typeof teamArg === 'string'
      ? activeSession.teamsMap?.get(teamArg)
      : teamArg;
    if (targetTeam && typeof targetTeam.addPlayer === 'function') {
      targetTeam.addPlayer(localPlayer);
    }
  });

  Object.defineProperty(localPlayer, 'team', {
    get: () => activeSession.localPlayerTeam || null,
    set: (val: any) => localPlayer.setTeam(val),
    enumerable: true
  });

  Object.defineProperty(localPlayer, 'neutral', {
    get: () => !activeSession.localPlayerTeam,
    set: (val: boolean) => {
      if (val) localPlayer.setTeam(null);
    },
    enumerable: true
  });

  localPlayer.getBackpack = bindMethod(localPlayer, () => {
    return (activeSession.playerBackpack || []).map(b => wrapEntity(b));
  });

  localPlayer.getTools = bindMethod(localPlayer, () => {
    return localPlayer.getBackpack();
  });

  localPlayer.getEquippedTool = bindMethod(localPlayer, () => {
    return activeSession.equippedTool ? wrapEntity(activeSession.equippedTool) : null;
  });

  const cloneLocalToolVirtual = (srcBlock: Block): Block => {
    const newToolId = 'tool_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const clonedTool: Block = {
      ...globalThis.JSON.parse(globalThis.JSON.stringify(srcBlock)),
      id: newToolId,
      name: srcBlock.name || 'Tool',
      parentId: undefined,
      isVirtual: true,
      localOnly: true
    };
    const liveChildren = activeSession.activeWrappedBlocks
      .filter(c => !c._isDestroyed && c._raw?.parentId === srcBlock.id)
      .map(c => c._raw as Block);
    const childBlocks = liveChildren.length > 0 ? liveChildren : blocks.filter(b => b.parentId === srcBlock.id);
    const clonedScriptsToRun: Block[] = [];
    childBlocks.forEach(cb => {
      const clonedChild: Block = {
        ...globalThis.JSON.parse(globalThis.JSON.stringify(cb)),
        id: 'tool_child_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        parentId: newToolId,
        isVirtual: true,
        localOnly: true
      };
      wrapEntity(clonedChild);
      if (clonedChild.type === 'Script' && clonedChild.source && activeSession.isHostAuthority !== false) {
        clonedScriptsToRun.push(clonedChild);
      }
    });
    wrapEntity(clonedTool);
    if (clonedScriptsToRun.length > 0) {
      const liveNow = activeSession.activeWrappedBlocks.map(w => w._raw as Block).filter(Boolean);
      clonedScriptsToRun.forEach(cs => {
        if (shouldRunScriptOnStartup(cs, liveNow, cs.source)) {
          activeSession.runLuaSource?.(cs.source!, cs);
        }
      });
    }
    return clonedTool;
  };

  localPlayer.giveTool = bindMethod(localPlayer, (toolArg: any) => {
    if (!toolArg) return null;
    let toolBlock: Block;
    if (typeof toolArg === 'string') {
      const q = toolArg.trim().toLowerCase();
      const fromInitial = blocks.find(b => {
        const p = (b.parentId || '').toLowerCase();
        return (p === 'initialitems' || p === 'starterpack') && (b.id === toolArg || (b.name || '').toLowerCase() === q);
      });
      if (fromInitial) {
        toolBlock = cloneLocalToolVirtual(fromInitial);
      } else {
        const preset = toolArg.toLowerCase();
        toolBlock = {
          id: 'tool_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          name: preset.charAt(0).toUpperCase() + preset.slice(1),
          type: 'Tool' as any,
          toolPreset: preset as any,
          x: 0, y: 0, z: 0,
          scale: [1, 1, 1],
          color: preset === 'sword' ? '#4a90e2' : preset === 'gun' ? '#e74c3c' : preset === 'potion' ? '#2ecc71' : '#f39c12'
        };
      }
    } else if (toolArg._isEntity && toolArg._raw) {
      const p = (toolArg._raw.parentId || '').toLowerCase();
      if (p === 'initialitems' || p === 'starterpack') {
        toolBlock = cloneLocalToolVirtual(toolArg._raw);
      } else {
        toolBlock = toolArg._raw;
      }
    } else if (typeof toolArg === 'object') {
      toolBlock = {
        id: toolArg.id || ('tool_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)),
        name: toolArg.name || 'Tool',
        type: 'Tool' as any,
        toolPreset: (toolArg.toolPreset || toolArg.preset || undefined) as any,
        x: 0, y: 0, z: 0,
        scale: toolArg.scale || [1, 1, 1],
        color: toolArg.color || '#3b82f6',
        ...toolArg
      };
    } else {
      return null;
    }

    if (!activeSession.playerBackpack) {
      activeSession.playerBackpack = [];
    }
    const exists = activeSession.playerBackpack.some(b => b.id === toolBlock.id);
    if (!exists) {
      activeSession.playerBackpack.push(toolBlock);
      activeSession.onBackpackChange?.([...activeSession.playerBackpack]);
    }
    return wrapEntity(toolBlock);
  });

  localPlayer.equipTool = bindMethod(localPlayer, (toolArg: any) => {
    if (!toolArg) {
      if (activeSession.equippedTool) {
        dispatchToolUnequipped(activeSession.equippedTool);
      }
      return;
    }
    let targetBlock: Block | null = null;
    if (typeof toolArg === 'string') {
      targetBlock = (activeSession.playerBackpack || []).find(b => b.id === toolArg || b.name?.toLowerCase() === toolArg.toLowerCase()) || null;
    } else if (toolArg._isEntity && toolArg._raw) {
      targetBlock = toolArg._raw;
    } else if (typeof toolArg === 'object' && toolArg.id) {
      targetBlock = toolArg;
    }

    if (targetBlock) {
      if (activeSession.equippedTool && activeSession.equippedTool.id !== targetBlock.id) {
        dispatchToolUnequipped(activeSession.equippedTool);
      }
      dispatchToolEquipped(targetBlock);
    }
  });

  localPlayer.unequipTool = bindMethod(localPlayer, () => {
    if (activeSession.equippedTool) {
      dispatchToolUnequipped(activeSession.equippedTool);
    }
  });

  localPlayer.dropTool = bindMethod(localPlayer, (toolArg?: any) => {
    const toDrop = toolArg 
      ? (typeof toolArg === 'string' ? (activeSession.playerBackpack || []).find(b => b.id === toolArg) : (toolArg._raw || toolArg))
      : activeSession.equippedTool;
    if (toDrop) {
      dispatchDropTool(toDrop);
    }
  });

  localPlayer.clearBackpack = bindMethod(localPlayer, () => {
    if (activeSession.equippedTool) {
      dispatchToolUnequipped(activeSession.equippedTool);
    }
    activeSession.playerBackpack = [];
    activeSession.onBackpackChange?.([]);
  });
  localPlayer.clearTools = localPlayer.clearBackpack;

  Object.defineProperty(localPlayer, 'equippedTool', {
    get: () => activeSession.equippedTool ? wrapEntity(activeSession.equippedTool) : null,
    set: (t: any) => localPlayer.equipTool(t),
    enumerable: true
  });

  const backpackContainer: any = {
    _id: 'BackpackSystem',
    get name() { return 'Backpack'; },
    get Name() { return 'Backpack'; },
    toString() { return '[Backpack]'; }
  };
  backpackContainer.getChildren = bindMethod(backpackContainer, () => localPlayer.getBackpack());
  backpackContainer.GetChildren = backpackContainer.getChildren;
  backpackContainer.getAll = backpackContainer.getChildren;
  backpackContainer.GetAll = backpackContainer.getChildren;
  backpackContainer.find = bindMethod(backpackContainer, (name: any) => {
    const q = String(name || '').trim().toLowerCase();
    return (localPlayer.getBackpack() as any[]).find(t => t.name?.toLowerCase() === q || t._id === q) || null;
  });
  backpackContainer.Find = backpackContainer.find;
  backpackContainer.findFirstChild = backpackContainer.find;
  backpackContainer.FindFirstChild = backpackContainer.find;
  backpackContainer.waitForChild = backpackContainer.find;
  backpackContainer.WaitForChild = backpackContainer.find;
  backpackContainer.clear = bindMethod(backpackContainer, () => localPlayer.clearBackpack());
  backpackContainer.Clear = backpackContainer.clear;

  const createCharacterModel = createPlayerCharacterModel;

  activeSession.createCharacterModel = createCharacterModel;

  const localChar = createCharacterModel(localPlayer);
  localPlayer.character = localChar;
  localPlayer.Character = localChar;
  localPlayer.humanoid = localChar.humanoid;
  localPlayer.Humanoid = localChar.Humanoid;
  playerRegistry.registerLocal(localPlayer, myUid, myIsHost);
  (activeSession.getRemotePlayers?.() || []).forEach(rp => {
    const { proxy } = playerRegistry.upsertRemote(rp, createRemotePlayerProxy);
    if (proxy && !proxy.character) {
      const rc = createCharacterModel(proxy);
      proxy.character = rc;
      proxy.Character = rc;
      proxy.humanoid = rc.humanoid;
      proxy.Humanoid = rc.Humanoid;
    }
  });

  const Player: any = {
    _id: 'PlayerSystem',
    get host() {
      return playerRegistry.getHost() || localPlayer;
    },
    get Host() {
      return playerRegistry.getHost() || localPlayer;
    },
    get local() {
      if (activeSession.scriptExecutionScope === 'server' && !activeSession._currentExecutingPlayer) {
        const key = `${activeSession.scriptExecutionId || 'global'}::Player.local::server`;
        emitScopedWarningOnce(
          key,
          "[Scope] 'Player.local' accessed in server scope outside a player event; use the event player argument or Player.host.",
          'server',
          activeSession.scriptExecutionName,
          (msg, src, sName) => pushDevConsoleLog(msg, 'warning', src, sName)
        );
      }
      return activeSession._currentExecutingPlayer || localPlayer;
    },
    get _local() {
      return activeSession._currentExecutingPlayer || localPlayer;
    }
  };
  localPlayer.parent = Player;

  Player.getPlayers = bindMethod(Player, () => {
    (activeSession.getRemotePlayers?.() || []).forEach(rp => {
      playerRegistry.upsertRemote(rp, createRemotePlayerProxy);
    });
    return playerRegistry.getAll().map(p => {
      if (p && !p.character) {
        const rc = createCharacterModel(p);
        p.character = rc;
        p.Character = rc;
        p.humanoid = rc.humanoid;
        p.Humanoid = rc.Humanoid;
      }
      return p;
    });
  });
  Player.GetPlayers = Player.getPlayers;

  Player.find = bindMethod(Player, (nameArg: any) => {
    const target = String(nameArg ?? '').trim();
    if (!target) return null;
    (activeSession.getRemotePlayers?.() || []).forEach(rp => {
      playerRegistry.upsertRemote(rp, createRemotePlayerProxy);
    });
    const proxy = playerRegistry.find(target) || null;
    if (proxy && !proxy.character) {
      const rc = createCharacterModel(proxy);
      proxy.character = rc;
      proxy.Character = rc;
      proxy.humanoid = rc.humanoid;
      proxy.Humanoid = rc.Humanoid;
    }
    return proxy;
  });
  Player.Find = Player.find;

  Player.getPlayerFromCharacter = bindMethod(Player, (charOrPart: any) => {
    if (!charOrPart) return null;
    if (charOrPart._player) return charOrPart._player;
    if (charOrPart.parent?._player) return charOrPart.parent._player;
    if (charOrPart._isRemotePlayer || charOrPart._id === 'PlayerLocal' || typeof charOrPart.setHealth === 'function') {
      return charOrPart;
    }
    const all = Player.getPlayers();
    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      const ch = p?.Character || p?.character;
      if (
        ch &&
        (ch === charOrPart ||
          ch.head === charOrPart ||
          ch.torso === charOrPart ||
          ch.humanoidRootPart === charOrPart ||
          ch.humanoid === charOrPart ||
          (charOrPart._id && ch._id === charOrPart._id))
      ) {
        return p;
      }
    }
    return null;
  });
  Player.GetPlayerFromCharacter = Player.getPlayerFromCharacter;

  Player.travelTo = bindMethod(Player, (mapId: any, spawnName?: any) => {
    triggerTeleport(mapId, spawnName);
  });
  Player.TravelTo = Player.travelTo;

  Player.onPlayerAdded = bindMethod(Player, (cb: any) => {
    if (typeof cb === 'function') {
      bindCallback(cb);
      if (!activeSession.playerAddedSignals) activeSession.playerAddedSignals = [];
      activeSession.playerAddedSignals.push(cb);
      const existing = Player.getPlayers();
      existing.forEach((p: any) => {
        callLuaCallback(cb, p, Boolean(activeSession._migratingStartup));
      });
      const disconnect = () => {
        const list = activeSession.playerAddedSignals || [];
        const idx = list.indexOf(cb);
        if (idx >= 0) list.splice(idx, 1);
      };
      return { disconnect, Disconnect: disconnect };
    }
    return { disconnect: () => {}, Disconnect: () => {} };
  });

  Player.onPlayerRemoving = bindMethod(Player, (cb: any) => {
    if (typeof cb === 'function') {
      bindCallback(cb);
      if (!activeSession.playerRemovingSignals) activeSession.playerRemovingSignals = [];
      activeSession.playerRemovingSignals.push(cb);
      const disconnect = () => {
        const list = activeSession.playerRemovingSignals || [];
        const idx = list.indexOf(cb);
        if (idx >= 0) list.splice(idx, 1);
      };
      return { disconnect, Disconnect: disconnect };
    }
    return { disconnect: () => {}, Disconnect: () => {} };
  });

  const playersChattedSignal = createSignalUtil('chatted', Player);
  activeSession.playersChattedSignal = playersChattedSignal;
  Player.Chatted = playersChattedSignal;
  Player.chatted = playersChattedSignal;
  Player.onChatted = bindMethod(Player, (cb: any) => playersChattedSignal.connect(cb));
  Player.OnChatted = Player.onChatted;

  Player.giveForceField = bindMethod(Player, (durationArg?: any) => {
    return (activeSession._currentExecutingPlayer || localPlayer).giveForceField?.(durationArg);
  });
  Player.GiveForceField = Player.giveForceField;

  Player.removeForceField = bindMethod(Player, () => {
    return (activeSession._currentExecutingPlayer || localPlayer).removeForceField?.();
  });
  Player.RemoveForceField = Player.removeForceField;

  // Entity wrapper implementation
  const wrapEntity = (block: Block) => {
    if (activeSession.wrappedBlocksMap.has(block.id)) {
      const existing = activeSession.wrappedBlocksMap.get(block.id);
      if (existing) {
        existing._raw = block;
        if (!existing._physicsBody && activeSession.physicsEngine && !(block as any).isVirtual) {
          existing._physicsBody = activeSession.physicsEngine.bodies.get(block.id) || null;
        }
      }
      return existing;
    }

    const _tags: string[] = Array.isArray((block as any).tags) ? [...(block as any).tags] : [];
    const _events: { [key: string]: Function[] } = {};
    let _isDestroyed = false;
    let _visible = (block as any).visible !== undefined ? Boolean((block as any).visible) : true;
    let _savedTransparency = block.transparency !== undefined ? block.transparency : (block.opacity !== undefined ? 1 - block.opacity : 0);

    const normalizeEntityEvent = (evt: string) => {
      const lower = String(evt || '').toLowerCase();
      if (lower === 'activate') return 'activated';
      if (lower === 'equip') return 'equipped';
      if (lower === 'unequip') return 'unequipped';
      if (lower === 'deactivate') return 'deactivated';
      if (lower === 'drop') return 'dropped';
      return BUILTIN_ENTITY_EVENTS.has(lower) ? lower : String(evt || '');
    };

    const raw = (): Block => obj._raw as Block;

    const getBody = (): CANNON.Body | null => {
      const curRaw = raw();
      if ((curRaw as any).isVirtual) return null;
      if (obj._physicsBody) return obj._physicsBody;
      const body = activeSession.physicsEngine?.bodies?.get(curRaw.id) || null;
      if (body) obj._physicsBody = body;
      return body;
    };

    // Build an immutable next snapshot before calling updateBlocks so prevBlock !== nextBlock
    // and blockReplication.ts diffing & Host React BlockMesh re-renders never miss property changes.
    const commitBlockPatch = (patch: Partial<Block>) => {
      const curRaw = raw();
      const body = getBody();
      const isDyn = Boolean(body && !(curRaw.pinned ?? curRaw.anchored ?? curRaw.pin ?? true));
      let baseX = curRaw.x;
      let baseY = curRaw.y;
      let baseZ = curRaw.z;
      let baseRot = curRaw.rotation;
      if (isDyn && body) {
        baseX = unitsToStuds(body.position.x);
        baseY = unitsToStuds(body.position.y);
        baseZ = unitsToStuds(body.position.z);
        const q = new THREE.Quaternion(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
        const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
        baseRot = [
          THREE.MathUtils.radToDeg(e.x),
          THREE.MathUtils.radToDeg(e.y),
          THREE.MathUtils.radToDeg(e.z)
        ];
      }
      const nextBlock: Block = {
        ...curRaw,
        x: baseX,
        y: baseY,
        z: baseZ,
        ...(baseRot ? { rotation: baseRot } : {}),
        ...patch
      };
      obj._raw = nextBlock;
      updateBlocks('update', nextBlock);
      return nextBlock;
    };

    const obj: any = {
      _id: block.id,
      _isEntity: true,
      _raw: block,
      _commitPatch: commitBlockPatch,
      _tags,
      _events,
      _localPlayer: localPlayer,
      _physicsBody: (block as any).isVirtual ? null : (activeSession.physicsEngine?.bodies?.get(block.id) || null),
      get _isDestroyed() {
        return _isDestroyed;
      },
      set _isDestroyed(val: boolean) {
        _isDestroyed = Boolean(val);
      },

      _fireEvent(evt: string, ...args: any[]) {
        if (_isDestroyed && evt !== 'destroy') return;
        const key = normalizeEntityEvent(evt);
        const list = _events[key] || [];
        const prevPlayer = activeSession._currentExecutingPlayer;
        if (args[0] && (args[0]._isRemotePlayer || args[0]._id === 'PlayerLocal' || args[0].getHealth)) {
          activeSession._currentExecutingPlayer = args[0];
        }
        try {
          list.forEach(cb => callLuaCallback(cb, ...args));
        } finally {
          activeSession._currentExecutingPlayer = prevPlayer;
        }
      },

      get name() {
        return raw().name || 'Block';
      },
      set name(val: string) {
        if (_isDestroyed) return;
        commitBlockPatch({ name: String(val ?? 'Block') });
      },
      get Name() {
        return obj.name;
      },
      set Name(val: string) {
        obj.name = val;
      },

      get shape() {
        return raw().shape || 'cube';
      },
      set shape(val: string) {
        if (_isDestroyed) return;
        commitBlockPatch({ shape: String(val ?? 'cube') as any });
      },
      get Shape() {
        return obj.shape;
      },
      set Shape(val: string) {
        obj.shape = val;
      },

      get material() {
        return raw().material || 'plastic';
      },
      set material(val: string) {
        if (_isDestroyed) return;
        commitBlockPatch({ material: String(val ?? 'plastic') as any });
      },
      get Material() {
        return obj.material;
      },
      set Material(val: string) {
        obj.material = val;
      },

      get position() {
        const curRaw = raw();
        const body = getBody();
        if (body && !obj.pinned) {
          return createVec3(
            unitsToStuds(body.position.x),
            unitsToStuds(body.position.y),
            unitsToStuds(body.position.z)
          );
        }
        if (curRaw.type === 'Tool' || (curRaw.shape as string) === 'tool' || (curRaw.parentId || '').toLowerCase() === 'initialitems' || (curRaw.parentId || '').toLowerCase() === 'starterpack') {
          let holder: any = null;
          if (activeSession._currentExecutingPlayer) {
            holder = activeSession._currentExecutingPlayer;
          } else if (activeSession.equippedTool?.id === curRaw.id) {
            holder = activeSession.localPlayerInstance;
          } else {
            const remotes = activeSession.getRemotePlayers?.() || [];
            const matchingRemote = remotes.find((rp: any) => rp.equippedTool?.id === curRaw.id);
            if (matchingRemote) {
              holder = createRemotePlayerProxy(matchingRemote);
            }
          }
          if (holder && holder.position) {
            const hp = holder.position;
            return createVec3(hp.x, hp.y + 1.5, hp.z);
          }
        }
        return createVec3(curRaw.x ?? 0, curRaw.y ?? 0, curRaw.z ?? 0);
      },
      set position(val: any) {
        obj.setPosition(val);
      },
      get Position() {
        return obj.position;
      },
      set Position(val: any) {
        obj.setPosition(val);
      },

      get size() {
        const curRaw = raw();
        return createVec3(curRaw.scale?.[0] ?? 1, curRaw.scale?.[1] ?? 1, curRaw.scale?.[2] ?? 1);
      },
      set size(val: any) {
        obj.setSize(val);
      },
      get Size() {
        return obj.size;
      },
      set Size(val: any) {
        obj.setSize(val);
      },
      get scale() {
        return obj.size;
      },
      set scale(val: any) {
        obj.setSize(val);
      },

      get rotation() {
        const curRaw = raw();
        const body = getBody();
        if (body && !obj.pinned) {
          const quat = new THREE.Quaternion(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
          const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
          return createVec3(
            THREE.MathUtils.radToDeg(euler.x),
            THREE.MathUtils.radToDeg(euler.y),
            THREE.MathUtils.radToDeg(euler.z)
          );
        }
        return createVec3(curRaw.rotation?.[0] ?? 0, curRaw.rotation?.[1] ?? 0, curRaw.rotation?.[2] ?? 0);
      },
      set rotation(val: any) {
        obj.setRotation(val);
      },
      get Rotation() {
        return obj.rotation;
      },
      set Rotation(val: any) {
        obj.setRotation(val);
      },

      get color() {
        return raw().color || '#cccccc';
      },
      set color(val: any) {
        obj.setColor(val);
      },
      get Color() {
        return obj.color;
      },
      set Color(val: any) {
        obj.setColor(val);
      },

      get transparency() {
        const curRaw = raw();
        if (curRaw.transparency !== undefined) return curRaw.transparency;
        if (curRaw.opacity !== undefined) return 1 - curRaw.opacity;
        return 0;
      },
      set transparency(val: number) {
        obj.setTransparency(val);
      },
      get Transparency() {
        return obj.transparency;
      },
      set Transparency(val: number) {
        obj.setTransparency(val);
      },

      get solid() {
        return raw().solid ?? true;
      },
      set solid(val: boolean) {
        if (_isDestroyed) return;
        const b = Boolean(val);
        const curId = raw().id;
        const body = getBody();
        if (body) {
          body.collisionResponse = b;
        }
        commitBlockPatch({ solid: b, canCollide: b, CanCollide: b } as any);
        if (activeSession.physicsEngine) {
          activeSession.physicsEngine.setBlockSolid(curId, b);
        }
      },
      get Solid() {
        return obj.solid;
      },
      set Solid(val: boolean) {
        obj.solid = val;
      },
      get canCollide() {
        return obj.solid;
      },
      set canCollide(val: boolean) {
        obj.solid = val;
      },
      get CanCollide() {
        return obj.solid;
      },
      set CanCollide(val: boolean) {
        obj.solid = val;
      },

      get pinned() {
        const curRaw = raw();
        return curRaw.pinned ?? curRaw.anchored ?? curRaw.pin ?? true;
      },
      set pinned(val: boolean) {
        if (_isDestroyed) return;
        const b = Boolean(val);
        const curId = raw().id;
        if (activeSession.physicsEngine) {
          const body = activeSession.physicsEngine.setBlockPinned(curId, b);
          if (body) obj._physicsBody = body;
        } else if (obj._physicsBody) {
          if (b) {
            obj._physicsBody.type = CANNON.Body.STATIC;
            obj._physicsBody.mass = 0;
            obj._physicsBody.velocity.set(0, 0, 0);
            obj._physicsBody.angularVelocity.set(0, 0, 0);
            obj._physicsBody.updateMassProperties();
          } else {
            obj._physicsBody.type = CANNON.Body.DYNAMIC;
            obj._physicsBody.mass = 1.0;
            obj._physicsBody.wakeUp();
            obj._physicsBody.updateMassProperties();
          }
        }
        commitBlockPatch({ pinned: b, anchored: b, pin: b });
      },
      get Pinned() {
        return obj.pinned;
      },
      set Pinned(val: boolean) {
        obj.pinned = val;
      },
      get anchored() {
        return obj.pinned;
      },
      set anchored(val: boolean) {
        obj.pinned = val;
      },
      get Anchored() {
        return obj.pinned;
      },
      set Anchored(val: boolean) {
        obj.pinned = val;
      },

      get velocity() {
        const body = getBody();
        if (body) {
          return createVec3(
            unitsToStuds(body.velocity.x),
            unitsToStuds(body.velocity.y),
            unitsToStuds(body.velocity.z)
          );
        }
        return createVec3(0, 0, 0);
      },
      set velocity(val: any) {
        if (_isDestroyed) return;
        const v = toVec3(val, { x: 0, y: 0, z: 0 });
        if (obj.pinned) {
          obj.pinned = false;
        }
        const body = getBody();
        if (body) {
          body.wakeUp();
          body.velocity.set(studsToUnits(v.x), studsToUnits(v.y), studsToUnits(v.z));
        }
      },
      get Velocity() {
        return obj.velocity;
      },
      set Velocity(val: any) {
        obj.velocity = val;
      },

      get angularVelocity() {
        const body = getBody();
        if (body) {
          return createVec3(body.angularVelocity.x, body.angularVelocity.y, body.angularVelocity.z);
        }
        return createVec3(0, 0, 0);
      },
      set angularVelocity(val: any) {
        if (_isDestroyed) return;
        const v = toVec3(val, { x: 0, y: 0, z: 0 });
        if (obj.pinned) {
          obj.pinned = false;
        }
        const body = getBody();
        if (body) {
          body.wakeUp();
          body.angularVelocity.set(v.x, v.y, v.z);
        }
      },
      get AngularVelocity() {
        return obj.angularVelocity;
      },
      set AngularVelocity(val: any) {
        obj.angularVelocity = val;
      },

      get visible() {
        return _visible;
      },
      set visible(val: boolean) {
        if (_isDestroyed) return;
        _visible = Boolean(val);
        if (!_visible) {
          _savedTransparency = obj.transparency;
          commitBlockPatch({ visible: false, transparency: 1, opacity: 0 } as any);
        } else {
          const restored = _savedTransparency >= 1 ? 0 : _savedTransparency;
          commitBlockPatch({ visible: true, transparency: restored, opacity: 1 - restored } as any);
        }
      },
      get Visible() {
        return obj.visible;
      },
      set Visible(val: boolean) {
        obj.visible = val;
      },

      get light() {
        const curRaw = raw();
        if (curRaw.lightEnabled !== undefined) return Boolean(curRaw.lightEnabled);
        return curRaw.shape === 'light' || curRaw.shape === 'lamp';
      },
      set light(val: boolean) {
        if (_isDestroyed) return;
        commitBlockPatch({ lightEnabled: Boolean(val) });
      },
      get lightEnabled() {
        return obj.light;
      },
      set lightEnabled(val: boolean) {
        obj.light = val;
      },

      get lightBrightness() {
        const curRaw = raw();
        return curRaw.lightBrightness ?? (curRaw.shape === 'lamp' ? 1.5 : 2);
      },
      set lightBrightness(val: number) {
        if (_isDestroyed) return;
        const curRaw = raw();
        const b = Math.max(0, Number(val ?? 2) || 0);
        const patch: Partial<Block> = { lightBrightness: b };
        if (b > 0 && curRaw.lightEnabled === undefined) {
          patch.lightEnabled = true;
        }
        commitBlockPatch(patch);
      },
      get brightness() {
        return obj.lightBrightness;
      },
      set brightness(val: number) {
        obj.lightBrightness = val;
      },

      get lightRange() {
        const curRaw = raw();
        return curRaw.lightRange ?? (curRaw.shape === 'lamp' ? 12 : 20);
      },
      set lightRange(val: number) {
        if (_isDestroyed) return;
        const curRaw = raw();
        const patch: Partial<Block> = { lightRange: Math.max(1, Number(val ?? 20) || 20) };
        if (curRaw.lightEnabled === undefined) {
          patch.lightEnabled = true;
        }
        commitBlockPatch(patch);
      },
      get range() {
        return obj.lightRange;
      },
      set range(val: number) {
        obj.lightRange = val;
      },

      get lightColor() {
        const curRaw = raw();
        return curRaw.lightColor || curRaw.color || '#facc15';
      },
      set lightColor(val: any) {
        if (_isDestroyed) return;
        const curRaw = raw();
        const patch: Partial<Block> = { lightColor: resolveColorHex(val, curRaw.color || '#facc15') };
        if (curRaw.lightEnabled === undefined) {
          patch.lightEnabled = true;
        }
        commitBlockPatch(patch);
      },

      get tags() {
        return [..._tags];
      },

      toString() {
        return `[Entity: ${raw().name || 'Block'}]`;
      }
    };

    obj.setLight = bindMethod(obj, (enabledArg?: any, brightnessArg?: any, rangeArg?: any, colorArg?: any) => {
      if (_isDestroyed) return;
      const curRaw = raw();
      const patch: Partial<Block> = {};
      if (enabledArg !== undefined && typeof enabledArg === 'object' && !enabledArg._isColor) {
        const cfg = luaToJs(enabledArg) || {};
        patch.lightEnabled = cfg.enabled !== undefined ? Boolean(cfg.enabled) : true;
        if (cfg.brightness !== undefined || cfg.intensity !== undefined) {
          patch.lightBrightness = Math.max(0, Number(cfg.brightness ?? cfg.intensity ?? 2) || 0);
        }
        if (cfg.range !== undefined || cfg.distance !== undefined) {
          patch.lightRange = Math.max(1, Number(cfg.range ?? cfg.distance ?? 20) || 20);
        }
        if (cfg.color !== undefined) {
          patch.lightColor = resolveColorHex(cfg.color, curRaw.color || '#facc15');
        }
      } else {
        patch.lightEnabled = enabledArg !== undefined ? Boolean(enabledArg) : true;
        if (brightnessArg !== undefined) {
          patch.lightBrightness = Math.max(0, Number(brightnessArg) || 0);
        }
        if (rangeArg !== undefined) {
          patch.lightRange = Math.max(1, Number(rangeArg) || 20);
        }
        if (colorArg !== undefined) {
          patch.lightColor = resolveColorHex(colorArg, curRaw.color || '#facc15');
        }
      }
      commitBlockPatch(patch);
    });
    obj.SetLight = obj.setLight;

    obj.getTransparency = bindMethod(obj, () => obj.transparency);
    obj.GetTransparency = obj.getTransparency;

    obj.setAnchored = bindMethod(obj, (val: any) => { obj.pinned = Boolean(val); });
    obj.SetAnchored = obj.setAnchored;
    obj.setPinned = obj.setAnchored;
    obj.SetPinned = obj.setAnchored;
    obj.setSolid = bindMethod(obj, (val: any) => { obj.solid = Boolean(val); });
    obj.SetSolid = obj.setSolid;
    obj.setCanCollide = obj.setSolid;
    obj.SetCanCollide = obj.setSolid;
    obj.setMaterial = bindMethod(obj, (val: any) => { obj.material = String(val ?? 'plastic'); });
    obj.SetMaterial = obj.setMaterial;

    obj.applyImpulse = bindMethod(obj, (...args: any[]) => {
      if (_isDestroyed) return;
      const imp = parseVec3OrComponents(args, { x: 0, y: 0, z: 0 });
      if (obj.pinned) {
        obj.pinned = false;
      }
      const body = getBody();
      if (body) {
        body.wakeUp();
        body.applyImpulse(new CANNON.Vec3(studsToUnits(imp.x), studsToUnits(imp.y), studsToUnits(imp.z)));
      } else if (activeSession.physicsEngine) {
        activeSession.physicsEngine.applyImpulse(raw().id, {
          x: studsToUnits(imp.x),
          y: studsToUnits(imp.y),
          z: studsToUnits(imp.z)
        });
      }
    });
    obj.ApplyImpulse = obj.applyImpulse;

    obj.applyAngularImpulse = bindMethod(obj, (...args: any[]) => {
      if (_isDestroyed) return;
      const ang = parseVec3OrComponents(args, { x: 0, y: 0, z: 0 });
      if (obj.pinned) {
        obj.pinned = false;
      }
      const body = getBody();
      if (body) {
        body.wakeUp();
        body.angularVelocity.x += ang.x;
        body.angularVelocity.y += ang.y;
        body.angularVelocity.z += ang.z;
      }
    });
    obj.ApplyAngularImpulse = obj.applyAngularImpulse;

    obj.setPosition = bindMethod(obj, (...args: any[]) => {
      if (_isDestroyed) return;
      const curRaw = raw();
      const prevPos = obj.position;
      const pos = parseVec3OrComponents(args, { x: prevPos.x ?? 0, y: prevPos.y ?? 0, z: prevPos.z ?? 0 });
      const deltaX = pos.x - (prevPos.x ?? 0);
      const deltaY = pos.y - (prevPos.y ?? 0);
      const deltaZ = pos.z - (prevPos.z ?? 0);

      const nextBlock: Block = {
        ...curRaw,
        x: pos.x,
        y: pos.y,
        z: pos.z
      };
      obj._raw = nextBlock;

      const body = getBody();
      if (body) {
        body.position.set(studsToUnits(pos.x), studsToUnits(pos.y), studsToUnits(pos.z));
        if (typeof body.wakeUp === 'function' && body.type !== CANNON.Body.STATIC) {
          body.wakeUp();
        }
      }

      if (activeSession.fastUpdateBlockVisual) {
        activeSession.fastUpdateBlockVisual(nextBlock, 'transform');
      } else {
        updateBlocks('update', nextBlock);
      }

      if (curRaw.type === 'Model') {
        activeSession.activeWrappedBlocks.forEach(child => {
          if (!child._isDestroyed && child._raw.parentId === curRaw.id) {
            const cp = child.position;
            child.setPosition(cp.x + deltaX, cp.y + deltaY, cp.z + deltaZ);
          }
        });
      }
    });
    obj.SetPosition = obj.setPosition;

    obj.setSize = bindMethod(obj, (...args: any[]) => {
      if (_isDestroyed) return;
      const curRaw = raw();
      const sc = parseVec3OrComponents(args, {
        x: curRaw.scale?.[0] ?? 1,
        y: curRaw.scale?.[1] ?? 1,
        z: curRaw.scale?.[2] ?? 1
      });
      const nextScale: [number, number, number] = [Math.max(0.05, sc.x), Math.max(0.05, sc.y), Math.max(0.05, sc.z)];
      if (activeSession.physicsEngine && typeof activeSession.physicsEngine.setBlockSize === 'function') {
        activeSession.physicsEngine.setBlockSize(curRaw.id, nextScale);
      }
      commitBlockPatch({ scale: nextScale });
    });
    obj.SetSize = obj.setSize;
    obj.setScale = obj.setSize;
    obj.SetScale = obj.setSize;

    obj.setRotation = bindMethod(obj, (...args: any[]) => {
      if (_isDestroyed) return;
      const curRaw = raw();
      const prevRot = obj.rotation;
      const rot = parseVec3OrComponents(args, {
        x: prevRot.x ?? 0,
        y: prevRot.y ?? 0,
        z: prevRot.z ?? 0
      });
      const nextBlock: Block = {
        ...curRaw,
        rotation: [rot.x, rot.y, rot.z]
      };
      obj._raw = nextBlock;

      const body = getBody();
      if (body) {
        const euler = new THREE.Euler(
          THREE.MathUtils.degToRad(rot.x),
          THREE.MathUtils.degToRad(rot.y),
          THREE.MathUtils.degToRad(rot.z),
          'XYZ'
        );
        const quat = new THREE.Quaternion().setFromEuler(euler);
        body.quaternion.set(quat.x, quat.y, quat.z, quat.w);
        if (typeof body.wakeUp === 'function' && body.type !== CANNON.Body.STATIC) {
          body.wakeUp();
        }
      }
      if (activeSession.fastUpdateBlockVisual) {
        activeSession.fastUpdateBlockVisual(nextBlock, 'transform');
      } else {
        updateBlocks('update', nextBlock);
      }
    });
    obj.SetRotation = obj.setRotation;

    obj.setColor = bindMethod(obj, (...args: any[]) => {
      if (_isDestroyed) return;
      const curRaw = raw();
      let nextColor: string;
      if (args.length >= 3 && typeof args[0] === 'number' && typeof args[1] === 'number' && typeof args[2] === 'number') {
        nextColor = createColor(args[0], args[1], args[2]).toHex();
      } else {
        nextColor = resolveColorHex(args[0], curRaw.color || '#cccccc');
      }
      commitBlockPatch({ color: nextColor });
    });
    obj.SetColor = obj.setColor;

    obj.setTransparency = bindMethod(obj, (val: any) => {
      if (_isDestroyed) return;
      const curRaw = raw();
      const clamped = Math.max(0, Math.min(1, isNaN(Number(val)) ? 0 : Number(val)));
      _savedTransparency = clamped;
      commitBlockPatch({ transparency: clamped, opacity: 1 - clamped });

      if (curRaw.type === 'Model') {
        activeSession.activeWrappedBlocks.forEach(child => {
          if (!child._isDestroyed && child._raw.parentId === curRaw.id) {
            child.setTransparency(clamped);
          }
        });
      }
    });
    obj.SetTransparency = obj.setTransparency;

    obj.getTouchingParts = bindMethod(obj, () => {
      if (_isDestroyed) return [];
      return World.getPartsInPart(obj, [obj]);
    });
    obj.GetTouchingParts = obj.getTouchingParts;

    obj.destroy = bindMethod(obj, () => {
      if (_isDestroyed) return;
      const curRaw = raw();
      const formerParent = obj.parent;
      obj._fireEvent('destroying');
      // Destroy descendants first (Models/Folders used to leave orphaned children behind)
      activeSession.activeWrappedBlocks
        .filter(b => !b._isDestroyed && (b._raw.parentId === curRaw.id || b._virtualParent === obj))
        .forEach(child => child.destroy());
      _isDestroyed = true;
      obj._fireEvent('destroy');
      (obj._onDestroyHooks || []).forEach((fn: Function) => { try { fn(); } catch (e) { console.error(e); } });
      if (!(curRaw as any).isVirtual) {
        if (activeSession.physicsEngine) {
          activeSession.physicsEngine.removeBlockBody(curRaw.id);
        }
        if (curRaw.type === 'Script' || curRaw.source) {
          scriptReplicationService.handleScriptRemovedOrDisabled(
            curRaw.id,
            activeSession.isHostAuthority !== false
          );
        }
        updateBlocks('delete', curRaw);
      }
      activeSession.wrappedBlocksMap.delete(curRaw.id);
      activeSession.activeWrappedBlocks = activeSession.activeWrappedBlocks.filter(b => b._id !== curRaw.id);
      notifyChildRemoved(formerParent, obj);
    });
    obj.Destroy = obj.destroy;

    obj.clone = bindMethod(obj, () => {
      if (_isDestroyed) return null;
      const curRaw = raw();
      const livePos = obj.position;
      const liveRot = obj.rotation;
      const newBlockId = `block_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const clonedBlock: Block = {
        ...globalThis.JSON.parse(globalThis.JSON.stringify(curRaw)),
        id: newBlockId,
        name: `${curRaw.name || 'Block'}_Clone`,
        x: livePos.x,
        y: livePos.y,
        z: livePos.z,
        rotation: [liveRot.x, liveRot.y, liveRot.z]
      };
      (clonedBlock as any).tags = [..._tags];
      if (!(curRaw as any).isVirtual) {
        updateBlocks('add', clonedBlock);
      }

      // Clone child blocks (such as scripts inside tools). Use the live registry, not the start-up snapshot.
      const liveChildren = activeSession.activeWrappedBlocks
        .filter(c => !c._isDestroyed && c._raw.parentId === curRaw.id)
        .map(c => c._raw as Block);
      const childBlocks = liveChildren.length > 0 ? liveChildren : blocks.filter(b => b.parentId === curRaw.id);
      const clonedScriptsToRun: Block[] = [];
      childBlocks.forEach(cb => {
        const clonedChild: Block = {
          ...globalThis.JSON.parse(globalThis.JSON.stringify(cb)),
          id: `child_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
          parentId: newBlockId
        };
        if (!(cb as any).isVirtual) {
          updateBlocks('add', clonedChild);
        }
        wrapEntity(clonedChild);
        if (clonedChild.type === 'Script' && clonedChild.source && activeSession.isHostAuthority !== false) {
          clonedScriptsToRun.push(clonedChild);
        }
      });

      const newEnt = wrapEntity(clonedBlock);
      notifyChildAdded(newEnt.parent, newEnt);
      if (clonedScriptsToRun.length > 0) {
        const liveNow = activeSession.activeWrappedBlocks.map(w => w._raw as Block).filter(Boolean);
        clonedScriptsToRun.forEach(cs => {
          if (shouldRunScriptOnStartup(cs, liveNow, cs.source)) {
            activeSession.runLuaSource?.(cs.source!, cs);
          }
        });
      }
      return newEnt;
    });
    obj.Clone = obj.clone;

    obj.getChildren = bindMethod(obj, () => {
      const curId = raw().id;
      return activeSession.activeWrappedBlocks.filter(
        b => !b._isDestroyed && b._raw.parentId === curId
      );
    });
    obj.GetChildren = obj.getChildren;

    obj.findFirstChild = bindMethod(obj, (childName: any) => {
      const target = String(childName ?? '');
      const curId = raw().id;
      return activeSession.activeWrappedBlocks.find(
        b => !b._isDestroyed && b._raw.parentId === curId && (b.name === target || b._raw.name === target)
      ) || null;
    });
    obj.FindFirstChild = obj.findFirstChild;
    obj.find = obj.findFirstChild;
    obj.Find = obj.findFirstChild;

    obj.findByType = bindMethod(obj, (typeArg: any) => {
      const t = String(typeArg ?? '').toLowerCase();
      if (!t) return [];
      const curId = raw().id;
      return activeSession.activeWrappedBlocks.filter(
        b => !b._isDestroyed && b._raw.parentId === curId && (b.isA?.(t) || String(b._raw.shape || '').toLowerCase() === t)
      );
    });
    obj.FindByType = obj.findByType;

    obj.findByTag = bindMethod(obj, (tagArg: any) => {
      const tag = String(tagArg ?? '').trim();
      if (!tag) return [];
      const curId = raw().id;
      return activeSession.activeWrappedBlocks.filter(
        b => !b._isDestroyed && b._raw.parentId === curId && typeof b.hasTag === 'function' && b.hasTag(tag)
      );
    });
    obj.FindByTag = obj.findByTag;

    obj.findAll = bindMethod(obj, (nameArg: any) => {
      const target = String(nameArg ?? '');
      if (!target) return [];
      const curId = raw().id;
      return activeSession.activeWrappedBlocks.filter(
        b => !b._isDestroyed && b._raw.parentId === curId && (b.name === target || b._raw.name === target)
      );
    });
    obj.FindAll = obj.findAll;

    obj.findFirstChildWhichIsA = bindMethod(obj, (classNameArg: any) => {
      const targetCls = String(classNameArg ?? '').toLowerCase();
      const curId = raw().id;
      return activeSession.activeWrappedBlocks.find(
        b => !b._isDestroyed && b._raw.parentId === curId && typeof b.isA === 'function' && b.isA(targetCls)
      ) || null;
    });
    obj.FindFirstChildWhichIsA = obj.findFirstChildWhichIsA;
    obj.findFirstChildOfClass = obj.findFirstChildWhichIsA;
    obj.FindFirstChildOfClass = obj.findFirstChildWhichIsA;

    obj.waitForChild = bindMethod(obj, (childName: any, timeoutArg?: any) => {
      return obj.findFirstChild(childName);
    });
    obj.WaitForChild = obj.waitForChild;

    obj.getDescendants = bindMethod(obj, () => {
      const list: any[] = [];
      const collect = (parentId: string) => {
        activeSession.activeWrappedBlocks.forEach(b => {
          if (!b._isDestroyed && b._raw.parentId === parentId) {
            list.push(b);
            collect(b._id);
          }
        });
      };
      collect(raw().id);
      return list;
    });
    obj.GetDescendants = obj.getDescendants;

    obj.isDescendantOf = bindMethod(obj, (ancestor: any) => {
      if (!ancestor) return false;
      const ancId = ancestor._id || ancestor.id;
      let curr = obj.parent;
      while (curr && curr !== World) {
        if (curr._id === ancId || curr.id === ancId) return true;
        curr = curr.parent;
      }
      return ancestor === World || ancestor?._id === 'World';
    });
    obj.IsDescendantOf = obj.isDescendantOf;

    obj.isA = bindMethod(obj, (className: any) => {
      const c = String(className ?? '').toLowerCase();
      const curRaw = raw();
      // Entities created through the extended spawn types carry an explicit className: use the class hierarchy only.
      if ((curRaw as any).className) return classIsA((curRaw as any).className, c);
      const myType = String(curRaw.type || 'Part').toLowerCase();
      const myShape = String(curRaw.shape || '').toLowerCase();
      if (c === 'instance') return true;
      if (c === 'basepart' || c === 'part') return myType === 'part' || myType === 'brick' || myType === 'meshpart';
      if (c === 'model') return myType === 'model';
      if (c === 'tool') return myType === 'tool' || (curRaw as any).isTool === true;
      if (c === 'script') return myType === 'script';
      if (c === 'folder') return myType === 'folder';
      if (c === 'sound') return myShape === 'sound';
      if (c === 'light' || c === 'pointlight') return myShape === 'light' || myShape === 'lamp' || Boolean(curRaw.lightEnabled);
      if (c === 'wedge') return myShape === 'ramp';
      if (c === 'cornerwedge') return myShape === 'wedge_corner';
      if (c === 'seat') return myShape === 'chair';
      if (c === 'spawnlocation') return myShape === 'spawn';
      return myType === c || myShape === c;
    });
    obj.IsA = obj.isA;

    Object.defineProperty(obj, 'className', {
      get: () => {
        const curRaw = raw();
        return (curRaw as any).className || curRaw.type || 'Part';
      },
      enumerable: true
    });
    Object.defineProperty(obj, 'ClassName', {
      get: () => obj.className,
      enumerable: true
    });

    const _attributes: Record<string, any> = {};
    obj.setAttribute = bindMethod(obj, (name: any, val: any) => {
      const k = String(name ?? '').trim();
      if (k) {
        if (isLuaProxyRef(val)) {
          activeSession._luaCallbackRefCount = (activeSession._luaCallbackRefCount || 0) + 1;
        }
        _attributes[k] = val;
      }
    });
    obj.SetAttribute = obj.setAttribute;
    obj.getAttribute = bindMethod(obj, (name: any) => {
      const k = String(name ?? '').trim();
      return _attributes[k];
    });
    obj.GetAttribute = obj.getAttribute;
    obj.getAttributes = bindMethod(obj, () => ({ ..._attributes }));
    obj.GetAttributes = obj.getAttributes;

    obj.addTag = bindMethod(obj, (tag: any) => {
      const t = String(tag ?? '').trim();
      if (t && !_tags.includes(t)) {
        _tags.push(t);
        commitBlockPatch({ tags: [..._tags] } as any);
      }
    });
    obj.AddTag = obj.addTag;

    obj.removeTag = bindMethod(obj, (tag: any) => {
      const t = String(tag ?? '').trim();
      const idx = _tags.indexOf(t);
      if (idx !== -1) {
        _tags.splice(idx, 1);
        commitBlockPatch({ tags: [..._tags] } as any);
      }
    });
    obj.RemoveTag = obj.removeTag;

    obj.hasTag = bindMethod(obj, (tag: any) => {
      const t = String(tag ?? '').trim();
      return _tags.includes(t);
    });
    obj.HasTag = obj.hasTag;

    obj.on = bindMethod(obj, (event: any, callback: any) => {
      const key = normalizeEntityEvent(String(event ?? ''));
      if (!key || typeof callback !== 'function') return undefined;
      bindCallback(callback);
      if (!_events[key]) _events[key] = [];
      if (triggerEvent === 'touch' && key === 'touch') {
        _events[key] = [callback];
      } else {
        _events[key].push(callback);
      }
      const curRaw = raw();
      if (key === 'touch') {
        activeSession._touchCandidatesVersion = (activeSession._touchCandidatesVersion || 0) + 1;
        if (activeSession.isHostAuthority !== false) {
          const wasTouchMarked = Boolean((curRaw as any).hasServerScript);
          if (!wasTouchMarked && !(curRaw as any).isVirtual) {
            commitBlockPatch({ hasServerScript: true } as any);
          } else {
            (curRaw as any).hasServerScript = true;
          }
        }
      }
      const disconnect = () => {
        const list = _events[key] || [];
        const idx = list.indexOf(callback);
        if (idx >= 0) {
          list.splice(idx, 1);
          if (key === 'touch') {
            activeSession._touchCandidatesVersion = (activeSession._touchCandidatesVersion || 0) + 1;
          }
        }
      };
      return { disconnect, Disconnect: disconnect };
    });
    obj.On = obj.on;
    obj.off = bindMethod(obj, (event: any, callback: any) => {
      const key = normalizeEntityEvent(String(event ?? ''));
      const list = _events[key] || [];
      const idx = list.indexOf(callback);
      if (idx >= 0) {
        list.splice(idx, 1);
        if (key === 'touch') {
          activeSession._touchCandidatesVersion = (activeSession._touchCandidatesVersion || 0) + 1;
        }
      }
    });
    obj.Off = obj.off;

    obj.emit = bindMethod(obj, (event: any, data?: any) => {
      const key = normalizeEntityEvent(String(event ?? ''));
      if (!key) return;
      obj._fireEvent(key, data);
    });
    // Tool properties and methods
    Object.defineProperty(obj, 'isTool', {
      get: () => {
        const curRaw = raw();
        return curRaw.type === 'Tool' || (curRaw as any).isTool === true;
      },
      set: (val: boolean) => {
        if (_isDestroyed) return;
        commitBlockPatch({ type: val ? 'Tool' : 'Brick', isTool: Boolean(val) } as any);
      },
      enumerable: true
    });

    Object.defineProperty(obj, 'toolPreset', {
      get: () => {
        const curRaw = raw();
        return (curRaw as any).toolPreset || (curRaw as any).preset || 'generic';
      },
      set: (val: string) => {
        if (_isDestroyed) return;
        commitBlockPatch({ toolPreset: String(val || 'generic') } as any);
      },
      enumerable: true
    });

    Object.defineProperty(obj, 'canBeDropped', {
      get: () => (raw() as any).canBeDropped !== false,
      set: (val: boolean) => {
        if (_isDestroyed) return;
        commitBlockPatch({ canBeDropped: Boolean(val) } as any);
      },
      enumerable: true
    });

    Object.defineProperty(obj, 'cooldown', {
      get: () => Number((raw() as any).cooldown ?? 0.5),
      set: (val: number) => {
        if (_isDestroyed) return;
        commitBlockPatch({ cooldown: Math.max(0, Number(val ?? 0.5)) } as any);
      },
      enumerable: true
    });

    Object.defineProperty(obj, 'grip', {
      get: () => {
        const g = (raw() as any).grip || { x: 0, y: 0, z: 0 };
        return createVec3(g.x ?? 0, g.y ?? 0, g.z ?? 0);
      },
      set: (val: any) => {
        if (_isDestroyed) return;
        const v = toVec3(val, { x: 0, y: 0, z: 0 });
        commitBlockPatch({ grip: { x: v.x, y: v.y, z: v.z } } as any);
      },
      enumerable: true
    });

    Object.defineProperty(obj, 'iconUrl', {
      get: () => (raw() as any).iconUrl || '',
      set: (val: string) => {
        if (_isDestroyed) return;
        commitBlockPatch({ iconUrl: String(val || '') } as any);
      },
      enumerable: true
    });

    Object.defineProperty(obj, 'has3DModel', {
      get: () => (raw() as any).has3DModel !== false,
      set: (val: boolean) => {
        if (_isDestroyed) return;
        commitBlockPatch({ has3DModel: Boolean(val) } as any);
      },
      enumerable: true
    });

    Object.defineProperty(obj, 'isEquipped', {
      get: () => activeSession.equippedTool?.id === raw().id,
      enumerable: true
    });

    Object.defineProperty(obj, 'parent', {
      get: () => {
        if (obj._virtualParent) return obj._virtualParent;
        const curRaw = raw();
        if (!curRaw.parentId) return World;
        const pLower = curRaw.parentId.toLowerCase();
        if (pLower === 'initialitems' || pLower === 'starterpack') {
          return InitialItems;
        }
        if (pLower === 'backpack') {
          return localPlayer.Backpack;
        }
        // Look at the live registry first: `blocks` is only the snapshot taken when the script started,
        // so runtime-spawned parents were never found (and silently resolved to World).
        const liveParent = activeSession.wrappedBlocksMap.get(curRaw.parentId);
        if (liveParent) return liveParent;
        const parentBlock = blocks.find(b => b.id === curRaw.parentId);
        return parentBlock ? wrapEntity(parentBlock) : World;
      },
      set: (val: any) => {
        if (_isDestroyed) return;
        const oldParent = obj.parent;
        const finishReparent = () => {
          if (typeof obj._onReparent === 'function') obj._onReparent();
          const newParent = obj.parent;
          if (oldParent !== newParent) {
            notifyChildRemoved(oldParent, obj);
            notifyChildAdded(newParent, obj);
          }
        };
        obj._virtualParent = undefined;
        if (!val || val === World || val._id === 'WorldSystem' || val.name === 'Workspace') {
          commitBlockPatch({ parentId: undefined });
          finishReparent();
          return;
        }
        if (val === InitialItems || val._id === 'InitialItemsSystem' || val.name === 'InitialItems' || val.name === 'StarterPack') {
          commitBlockPatch({ parentId: 'InitialItems' });
          finishReparent();
          return;
        }
        if (val === localPlayer.Backpack || val.name === 'Backpack' || val === localPlayer || val._id === 'LocalPlayer') {
          localPlayer.giveTool(obj);
          return;
        }
        const targetId = val._raw?.id || (typeof val === 'string' ? val : undefined);
        if (targetId) {
          commitBlockPatch({ parentId: targetId });
          finishReparent();
          return;
        }
        // Non-block parents (player, character, humanoid, remote player, GUI instances, ...)
        if (typeof val === 'object') {
          commitBlockPatch({ parentId: undefined });
          obj._virtualParent = val;
          finishReparent();
        }
      },
      enumerable: true
    });
    Object.defineProperty(obj, 'Parent', {
      get: () => obj.parent,
      set: (val: any) => { obj.parent = val; },
      enumerable: true
    });

    const createSignal = (eventName: string) => {
      const sig: any = {
        _isSignal: true,
        name: eventName,
        fire: (...args: any[]) => {
          obj._fireEvent(eventName, ...args);
        }
      };
      sig.connect = bindMethod(sig, (selfArg: any, cbArg?: any) => {
        const cb = typeof selfArg === 'function' ? selfArg : cbArg;
        if (typeof cb === 'function') {
          obj.on(eventName, cb);
          return {
            disconnect: () => {
              const list = _events[eventName] || [];
              const idx = list.indexOf(cb);
              if (idx >= 0) {
                list.splice(idx, 1);
                if (eventName === 'touch') {
                  activeSession._touchCandidatesVersion = (activeSession._touchCandidatesVersion || 0) + 1;
                }
              }
            },
            Disconnect: () => {
              const list = _events[eventName] || [];
              const idx = list.indexOf(cb);
              if (idx >= 0) {
                list.splice(idx, 1);
                if (eventName === 'touch') {
                  activeSession._touchCandidatesVersion = (activeSession._touchCandidatesVersion || 0) + 1;
                }
              }
            }
          };
        }
        return null;
      });
      sig.Connect = sig.connect;
      sig.Fire = sig.fire;
      return sig;
    };

    obj.Activated = createSignal('activated');
    obj.activated = obj.Activated;
    obj.Equipped = createSignal('equipped');
    obj.equipped = obj.Equipped;
    obj.Unequipped = createSignal('unequipped');
    obj.unequipped = obj.Unequipped;
    obj.Touched = createSignal('touch');
    obj.touched = obj.Touched;
    obj.Dropped = createSignal('dropped');
    obj.dropped = obj.Dropped;
    obj.Deactivated = createSignal('deactivated');
    obj.deactivated = obj.Deactivated;

    obj.onActivated = bindMethod(obj, (cb: any) => obj.on('activated', cb));
    obj.OnActivated = obj.onActivated;
    obj.onEquipped = bindMethod(obj, (cb: any) => obj.on('equipped', cb));
    obj.OnEquipped = obj.onEquipped;
    obj.onUnequipped = bindMethod(obj, (cb: any) => obj.on('unequipped', cb));
    obj.OnUnequipped = obj.onUnequipped;
    obj.onTouched = bindMethod(obj, (cb: any) => obj.on('touch', cb));
    obj.OnTouched = obj.onTouched;
    obj.onDropped = bindMethod(obj, (cb: any) => obj.on('dropped', cb));
    obj.OnDropped = obj.onDropped;

    obj.connect = bindMethod(obj, (event: any, callback: any) => obj.on(event, callback));
    obj.Connect = obj.connect;

    obj.equip = bindMethod(obj, () => {
      dispatchToolEquipped(raw());
    });
    obj.Equip = obj.equip;

    obj.unequip = bindMethod(obj, () => {
      dispatchToolUnequipped(raw());
    });
    obj.Unequip = obj.unequip;

    obj.activate = bindMethod(obj, (hitPoint?: any, hitEntity?: any) => {
      dispatchToolActivated(raw(), hitPoint, hitEntity);
    });
    obj.Activate = obj.activate;

    obj.deactivate = bindMethod(obj, () => {
      dispatchToolDeactivated(raw());
    });
    obj.Deactivate = obj.deactivate;

    obj.swing = bindMethod(obj, () => {
      triggerToolSwing();
    });
    obj.Swing = obj.swing;

    obj.drop = bindMethod(obj, () => {
      dispatchDropTool(raw());
    });
    obj.Drop = obj.drop;

    obj._onDestroyHooks = [];
    if ((block as any).__vparent) {
      obj._virtualParent = (block as any).__vparent;
      delete (block as any).__vparent;
    }
    extendEntity(obj, block, { getBody, getWorld: () => World, isDestroyed: () => _isDestroyed, updateBlocks });

    activeSession.wrappedBlocksMap.set(block.id, obj);
    activeSession.activeWrappedBlocks.push(obj);

    return obj;
  };

  // childAdded / childRemoved plumbing (entity parents get an entity event, Workspace gets a world event)
  const notifyChildAdded = (parent: any, child: any) => {
    if (!parent || !child) return;
    if (parent === World) emitWorldEvent('childadded', child);
    else if (typeof parent._fireEvent === 'function') parent._fireEvent('childadded', child);
  };
  const notifyChildRemoved = (parent: any, child: any) => {
    if (!parent || !child) return;
    if (parent === World) emitWorldEvent('childremoved', child);
    else if (typeof parent._fireEvent === 'function') parent._fireEvent('childremoved', child);
  };

  (activeSession as any).wrapEntity = wrapEntity;

  // Initial block wrapping happens after all core systems + installExtendedApi + extSpawn are ready.

  // Camera implementation
  const Camera: any = {
    _id: 'CameraSystem',
    get type() {
      return activeSession.cameraState.type;
    },
    set type(val: string) {
      Camera.setType(val);
    },
    get subject() {
      return activeSession.cameraState.subject;
    },
    set subject(val: any) {
      Camera.setSubject(val);
    },
    get position() {
      if (activeSession.cameraState.type === 'follow' && (activeSession.cameraState as any)._actualPosition) {
        const ap = (activeSession.cameraState as any)._actualPosition;
        return createVec3(ap.x, ap.y, ap.z);
      }
      const p = activeSession.cameraState.position;
      return createVec3(p.x, p.y, p.z);
    },
    set position(val: any) {
      Camera.setPosition(val);
    },
    get rotation() {
      if ((activeSession.cameraState as any)._actualRotation) {
        const ar = (activeSession.cameraState as any)._actualRotation;
        return createVec3(ar.x, ar.y, ar.z);
      }
      const r = activeSession.cameraState.rotation;
      return createVec3(r.x, r.y, r.z);
    },
    set rotation(val: any) {
      const r = toVec3(val, { x: 0, y: 0, z: 0 });
      activeSession.cameraState.rotation = { ...r };
      delete (activeSession.cameraState as any)._actualRotation;
      if (activeSession.cameraState.type === 'follow') {
        activeSession.cameraState.type = 'scriptable';
      }
      activeSession.onCameraStateChange?.();
    },
    get fov() {
      return activeSession.cameraState.fov;
    },
    set fov(val: number) {
      Camera.setFov(val);
    },
    get Type() { return Camera.type; },
    set Type(v: string) { Camera.type = v; },
    get Subject() { return Camera.subject; },
    set Subject(v: any) { Camera.subject = v; },
    get Position() { return Camera.position; },
    set Position(v: any) { Camera.position = v; },
    get Rotation() { return Camera.rotation; },
    set Rotation(v: any) { Camera.rotation = v; },
    get FOV() { return Camera.fov; },
    set FOV(v: number) { Camera.fov = v; },
    get FieldOfView() { return Camera.fov; },
    set FieldOfView(v: number) { Camera.fov = v; },
    get fieldOfView() { return Camera.fov; },
    set fieldOfView(v: number) { Camera.fov = v; },
    get direction() {
      return Camera.getDirection();
    },
    get Direction() {
      return Camera.getDirection();
    },
    toString: () => `[Camera: ${activeSession.cameraState.type}]`
  };
  Camera.setType = bindMethod(Camera, (t: any) => {
    checkApiScope('Camera.setType', 'client');
    const s = String(t ?? '').toLowerCase();
    if (s === 'fixed' || s === 'scriptable' || s === 'follow') {
      activeSession.cameraState.type = s as any;
      activeSession.onCameraStateChange?.();
    }
  });
  Camera.SetType = Camera.setType;
  Camera.setSubject = bindMethod(Camera, (s: any) => {
    checkApiScope('Camera.setSubject', 'client');
    activeSession.cameraState.subject = s;
    activeSession.onCameraStateChange?.();
  });
  Camera.SetSubject = Camera.setSubject;
  Camera.setFov = bindMethod(Camera, (n: any) => {
    checkApiScope('Camera.setFOV', 'client');
    const num = Math.max(10, Math.min(120, Number(n ?? 75) || 75));
    activeSession.cameraState.fov = num;
    activeSession.onCameraStateChange?.();
  });
  Camera.SetFov = Camera.setFov;
  Camera.SetFOV = Camera.setFov;
  Camera.setPosition = bindMethod(Camera, (...args: any[]) => {
    checkApiScope('Camera.setPosition', 'client');
    const p = parseVec3OrComponents(args, { x: 0, y: 3, z: 6 });
    activeSession.cameraState.position = { ...p };
    if (activeSession.cameraState.type === 'follow') {
      activeSession.cameraState.type = 'scriptable';
    }
    activeSession.onCameraStateChange?.();
  });
  Camera.SetPosition = Camera.setPosition;
  Camera.lookAt = bindMethod(Camera, (...args: any[]) => {
    checkApiScope('Camera.lookAt', 'client');
    const p = parseVec3OrComponents(args, { x: 0, y: 0, z: 0 });
    activeSession.cameraState.lookAtTarget = { ...p };
    if (activeSession.cameraState.type === 'follow') {
      activeSession.cameraState.type = 'scriptable';
    }
    activeSession.onCameraStateChange?.();
  });
  Camera.LookAt = Camera.lookAt;
  Camera.shake = bindMethod(Camera, (intensity?: any, duration?: any) => {
    checkApiScope('Camera.shake', 'client');
    const intens = Math.max(0, numOr(intensity, 1));
    const dur = Math.max(0.05, Number(duration ?? 0.5) || 0.5);
    activeSession.cameraState.shakeIntensity = intens;
    activeSession.cameraState.shakeDuration = dur;
    activeSession.cameraState.shakeElapsed = 0;
  });
  Camera.Shake = Camera.shake;
  Camera.getDirection = bindMethod(Camera, () => {
    if (activeSession._currentExecutingPlayerAimDir) {
      return activeSession._currentExecutingPlayerAimDir;
    }
    const ray = activeSession.getCameraRay?.(activeSession.mouseState.x, activeSession.mouseState.y);
    if (ray) {
      return createVec3(ray.direction.x, ray.direction.y, ray.direction.z);
    }
    const ar = (activeSession.cameraState as any)._actualRotation || activeSession.cameraState.rotation;
    const pitch = THREE.MathUtils.degToRad(ar.x || 0);
    const yaw = THREE.MathUtils.degToRad(ar.y || 0);
    return createVec3(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch)
    );
  });
  Camera.GetDirection = Camera.getDirection;

  const broadcastLighting = () => {
    checkApiScope('Lighting.set', 'server');
    activeSession.lighting.onChangeCallbacks?.forEach(cb => cb());
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    activeSession.sendNetworkMessage?.('SYNC_LIGHTING', {
      brightness: activeSession.lighting.brightness,
      ambient: activeSession.lighting.ambient,
      time: activeSession.lighting.time,
      fogColor: activeSession.lighting.fogColor,
      fogStart: activeSession.lighting.fogStart,
      fogEnd: activeSession.lighting.fogEnd,
      skyColor: activeSession.lighting.skyColor
    });
  };

  // Lighting implementation
  const Lighting: any = {
    _id: 'LightingSystem',
    get brightness() {
      return activeSession.lighting.brightness;
    },
    set brightness(val: number) {
      activeSession.lighting.brightness = Math.max(0, numOr(val, 1));
      broadcastLighting();
    },
    get Brightness() { return Lighting.brightness; },
    set Brightness(v: number) { Lighting.brightness = v; },
    get ambient() {
      return activeSession.lighting.ambient;
    },
    set ambient(val: any) {
      activeSession.lighting.ambient = resolveColorHex(val, '#666666');
      broadcastLighting();
    },
    get Ambient() { return Lighting.ambient; },
    set Ambient(v: any) { Lighting.ambient = v; },
    get time() {
      return activeSession.lighting.time;
    },
    set time(val: number) {
      const t = Number(val ?? 14);
      activeSession.lighting.time = ((t % 24) + 24) % 24;
      broadcastLighting();
    },
    get Time() { return Lighting.time; },
    set Time(v: number) { Lighting.time = v; },
    get ClockTime() { return Lighting.time; },
    set ClockTime(v: number) { Lighting.time = v; },
    get clockTime() { return Lighting.time; },
    set clockTime(v: number) { Lighting.time = v; },
    get fogColor() {
      return activeSession.lighting.fogColor;
    },
    set fogColor(val: any) {
      activeSession.lighting.fogColor = resolveColorHex(val, '#87ceeb');
      broadcastLighting();
    },
    get FogColor() { return Lighting.fogColor; },
    set FogColor(v: any) { Lighting.fogColor = v; },
    get fogStart() {
      return activeSession.lighting.fogStart;
    },
    set fogStart(val: number) {
      activeSession.lighting.fogStart = Math.max(0, numOr(val, 80));
      broadcastLighting();
    },
    get FogStart() { return Lighting.fogStart; },
    set FogStart(v: number) { Lighting.fogStart = v; },
    get fogEnd() {
      return activeSession.lighting.fogEnd;
    },
    set fogEnd(val: number) {
      activeSession.lighting.fogEnd = Math.max(1, numOr(val, 500));
      broadcastLighting();
    },
    get FogEnd() { return Lighting.fogEnd; },
    set FogEnd(v: number) { Lighting.fogEnd = v; },
    get skyColor() {
      return activeSession.lighting.skyColor;
    },
    set skyColor(val: any) {
      activeSession.lighting.skyColor = resolveColorHex(val, '#87ceeb');
      broadcastLighting();
    },
    get SkyColor() { return Lighting.skyColor; },
    set SkyColor(v: any) { Lighting.skyColor = v; },
    toString: () => `[Lighting: Time=${activeSession.lighting.time.toFixed(1)}]`
  };
  Lighting.setBrightness = bindMethod(Lighting, (v: any) => { Lighting.brightness = v; });
  Lighting.SetBrightness = Lighting.setBrightness;
  Lighting.setAmbientLight = bindMethod(Lighting, (v: any) => { Lighting.ambient = v; });
  Lighting.SetAmbientLight = Lighting.setAmbientLight;
  Lighting.setAmbient = Lighting.setAmbientLight;
  Lighting.SetAmbient = Lighting.setAmbientLight;
  Lighting.setTimeOfDay = bindMethod(Lighting, (v: any) => { Lighting.time = v; });
  Lighting.SetTimeOfDay = Lighting.setTimeOfDay;
  Lighting.setTime = Lighting.setTimeOfDay;
  Lighting.SetTime = Lighting.setTimeOfDay;
  Lighting.setSkyColor = bindMethod(Lighting, (v: any) => { Lighting.skyColor = v; });
  Lighting.SetSkyColor = Lighting.setSkyColor;
  Lighting.setFog = bindMethod(Lighting, (startArg: any, endArg?: any, colorArg?: any) => {
    if (startArg !== undefined) activeSession.lighting.fogStart = Math.max(0, numOr(startArg, 80));
    if (endArg !== undefined) activeSession.lighting.fogEnd = Math.max(1, numOr(endArg, 500));
    if (colorArg !== undefined) activeSession.lighting.fogColor = resolveColorHex(colorArg, '#87ceeb');
    broadcastLighting();
  });
  Lighting.SetFog = Lighting.setFog;

  // Sound Global implementation (uses resolveBricklaAsset)
  const Sound: any = {
    _id: 'SoundSystem'
  };
  Sound.play = bindMethod(Sound, (idArg: any, volArg?: any, pitchArg?: any, loopedArg?: any) => {
    const raw = String(idArg ?? '').trim();
    if (!raw || typeof Audio === 'undefined') return null;

    const clean = raw.replace(/^#/, '').trim();
    const isDirectUrl = /^(https?:|data:|blob:)/i.test(clean) || clean.includes('://');
    if (isDirectUrl) {
      logOutput(`[Warn] Sound.play: external URLs are not allowed ("${raw}"). Only Brickla Asset IDs are permitted (e.g. "1/123" or "2/123").`);
      return null;
    }
    const idPart = clean.startsWith('1/') || clean.startsWith('2/') ? clean.slice(2).trim() : clean;
    if (!/^\d+$/.test(idPart)) {
      logOutput(`[Warn] Sound.play: invalid asset id "${raw}" (letters are not allowed in script asset IDs)`);
      return null;
    }

    const playGen = activeSession.sessionGeneration ?? 0;
    const vol = Math.max(0, Math.min(1, volArg !== undefined ? Number(volArg) : 1));
    const pitch = Math.max(0.5, Math.min(2, pitchArg !== undefined ? Number(pitchArg) : 1));
    const looped = Boolean(loopedArg);

    resolveBricklaAsset(raw).then(url => {
      if ((activeSession.sessionGeneration ?? 0) !== playGen || activeSession.isRuntimeActive === false) return;
      if (url) {
        const audio = new Audio(url);
        audio.volume = Math.max(0, Math.min(1, vol * (activeSession.masterVolume ?? 1.0)));
        audio.playbackRate = pitch;
        audio.loop = looped;
        const entry = { audio, getVolume: () => vol };
        activeSession.activeAudioElements?.add(entry);
        playAudioWithUnlock(audio);
        audio.onended = () => {
          activeSession.activeAudioElements?.delete(entry);
        };
      } else {
        logOutput(`[Warn] Sound.play: could not resolve sound "${raw}"`);
      }
    }).catch(err => {
      if ((activeSession.sessionGeneration ?? 0) !== playGen || activeSession.isRuntimeActive === false) return;
      logOutput(`[Warn] Sound.play: error resolving sound "${raw}": ${err?.message || err}`);
    });

    return null;
  });
  Sound.stop = bindMethod(Sound, (idArg?: any) => {
    if (!activeSession.activeAudioElements) return;
    activeSession.activeAudioElements.forEach((entry: any) => {
      try {
        cancelPendingAudio(entry.audio);
        entry.audio?.pause();
        entry.audio.currentTime = 0;
        entry.audio?.removeAttribute('src');
      } catch {}
    });
    activeSession.activeAudioElements.clear();
  });
  Sound.Stop = Sound.stop;
  Sound.stopAll = Sound.stop;
  Sound.StopAll = Sound.stop;
  Sound.setMasterVolume = bindMethod(Sound, (n: any) => {
    setMasterAudioVolume(Number(n ?? 1.0));
  });

  // Debris implementation
  const Debris: any = {
    _id: 'DebrisSystem'
  };
  Debris.add = bindMethod(Debris, (item: any, seconds?: any) => {
      const debrisGen = activeSession.sessionGeneration ?? 0;
      const sec = Math.max(0, Number(seconds ?? 0) || 0);
      const timer = setTimeout(() => {
        if ((activeSession.sessionGeneration ?? 0) !== debrisGen || activeSession.isRuntimeActive === false) return;
        try {
          if (item && typeof item.destroy === 'function') {
            item.destroy();
          } else if (item && typeof item.Destroy === 'function') {
            item.Destroy();
          }
        } catch (err) {
          console.error('[Debris Error]', err);
        }
      }, sec * 1000);
      activeSession.activeTimers.push(timer);
    });
  Debris.AddItem = Debris.add;
  Debris.addItem = Debris.add;

  // Teams implementation
  const isTeamsWriteAllowed = () => activeSession.isHostAuthority !== false && activeSession.scriptExecutionScope !== 'client';
  const notifyTeamsUpdated = (broadcast = true) => {
    const allTeams = Array.from(activeSession.teamsMap?.values() || []);
    activeSession.onTeamsListChangeCallbacks?.forEach(cb => cb(allTeams));
    if (broadcast && isTeamsWriteAllowed() && activeSession.sendNetworkMessage) {
      activeSession.sendNetworkMessage('SYNC_TEAMS_LIST', {
        teams: allTeams.map((t: any) => ({
          name: t.name,
          color: t.color,
          autoHide: Boolean(t.autoHide),
          score: t.score ?? 0,
          hasExplicitScore: Boolean(t.hasExplicitScore)
        }))
      });
    }
  };

  const Teams: any = {
    _id: 'TeamsSystem'
  };

  Teams.create = bindMethod(Teams, (nameArg: any, colorArg?: any, autoHideArg?: any) => {
    checkApiScope('Teams.create', 'server');
    const tName = String(nameArg ?? 'Neutral');
    const existing = activeSession.teamsMap?.get(tName);
    if (!isTeamsWriteAllowed()) {
      return existing || null;
    }
    let colHex = resolveColorHex(colorArg, '#ffffff');
    let teamScore: number | null = null;
    let autoHide = Boolean(autoHideArg);
    const playersList: any[] = [];

    if (existing) {
      if (colorArg !== undefined) existing.color = colHex;
      notifyTeamsUpdated(true);
      return existing;
    }

    const teamObj: any = {
      _id: `Team_${tName}`,
      get name() {
        return tName;
      },
      get Name() {
        return tName;
      },
      get color() {
        return colHex;
      },
      set color(val: any) {
        checkApiScope('Teams.create', 'server');
        if (!isTeamsWriteAllowed()) return;
        colHex = resolveColorHex(val, colHex);
        notifyTeamsUpdated(true);
      },
      get Color() {
        return colHex;
      },
      set Color(val: any) {
        checkApiScope('Teams.create', 'server');
        if (!isTeamsWriteAllowed()) return;
        colHex = resolveColorHex(val, colHex);
        notifyTeamsUpdated(true);
      },
      _setColorSilent(val: string) {
        colHex = val;
      },
      get autoHide() {
        return autoHide;
      },
      set autoHide(val: boolean) {
        checkApiScope('Teams.create', 'server');
        if (!isTeamsWriteAllowed()) return;
        autoHide = Boolean(val);
        notifyTeamsUpdated(true);
      },
      get AutoHide() {
        return autoHide;
      },
      set AutoHide(val: boolean) {
        checkApiScope('Teams.create', 'server');
        if (!isTeamsWriteAllowed()) return;
        autoHide = Boolean(val);
        notifyTeamsUpdated(true);
      },
      _setAutoHideSilent(val: boolean) {
        autoHide = val;
      },
      get score() {
        return teamScore ?? 0;
      },
      set score(val: number) {
        checkApiScope('Team.setScore', 'server');
        if (!isTeamsWriteAllowed()) return;
        teamScore = Number(val) || 0;
        notifyTeamsUpdated(true);
      },
      get Score() {
        return teamScore ?? 0;
      },
      set Score(val: number) {
        checkApiScope('Team.setScore', 'server');
        if (!isTeamsWriteAllowed()) return;
        teamScore = Number(val) || 0;
        notifyTeamsUpdated(true);
      },
      _setScoreSilent(val: number | null, explicit: boolean) {
        teamScore = explicit ? (Number(val) || 0) : null;
      },
      get hasExplicitScore() {
        return teamScore !== null;
      },
      _removePlayerInternal: (p: any) => {
        const idx = playersList.indexOf(p);
        if (idx !== -1) playersList.splice(idx, 1);
      },
      toString: () => `[Team: ${tName}]`
    };

    teamObj.setScore = bindMethod(teamObj, (s: any) => {
      checkApiScope('Team.setScore', 'server');
      if (!isTeamsWriteAllowed()) return;
      teamScore = Number(s) || 0;
      notifyTeamsUpdated(true);
    });
    teamObj.SetScore = teamObj.setScore;
    teamObj.addScore = bindMethod(teamObj, (d: any) => {
      checkApiScope('Team.addScore', 'server');
      if (!isTeamsWriteAllowed()) return;
      teamScore = (teamScore ?? 0) + (Number(d) || 0);
      notifyTeamsUpdated(true);
    });
    teamObj.AddScore = teamObj.addScore;
    teamObj.getScore = bindMethod(teamObj, () => teamScore ?? 0);
    teamObj.GetScore = teamObj.getScore;
    teamObj.addPlayer = bindMethod(teamObj, (p: any) => {
      checkApiScope('Team.addPlayer', 'server');
      if (!p || !isTeamsWriteAllowed()) return;
      activeSession.teamsMap?.forEach(otherTeam => {
        if (otherTeam !== teamObj && typeof otherTeam._removePlayerInternal === 'function') {
          otherTeam._removePlayerInternal(p);
        }
      });
      if (!playersList.includes(p)) playersList.push(p);
      if (p === localPlayer || p._id === 'PlayerLocal') {
        activeSession.localPlayerTeam = teamObj;
        activeSession.onTeamChangeCallbacks?.forEach(cb => cb(teamObj));
        playerStateStore.setTeam(myUid, tName, colHex);
      } else if (p._isRemotePlayer && typeof p.setTeam === 'function') {
        p.setTeam(teamObj);
      }
      notifyTeamsUpdated(true);
    });
    teamObj.AddPlayer = teamObj.addPlayer;
    teamObj.removePlayer = bindMethod(teamObj, (p: any) => {
      checkApiScope('Team.removePlayer', 'server');
      if (!isTeamsWriteAllowed()) return;
      const idx = playersList.indexOf(p);
      if (idx !== -1) playersList.splice(idx, 1);
      if ((p === localPlayer || p._id === 'PlayerLocal') && activeSession.localPlayerTeam === teamObj) {
        activeSession.localPlayerTeam = undefined;
        activeSession.onTeamChangeCallbacks?.forEach(cb => cb(undefined));
        playerStateStore.setTeam(myUid, null, undefined);
      } else if (p?._isRemotePlayer && typeof p.setTeam === 'function') {
        p.setTeam(null);
      }
      notifyTeamsUpdated(true);
    });
    teamObj.RemovePlayer = teamObj.removePlayer;
    teamObj.destroy = bindMethod(teamObj, () => {
      checkApiScope('Teams.remove', 'server');
      if (!isTeamsWriteAllowed()) return;
      activeSession.teamsMap?.delete(tName);
      if (activeSession.localPlayerTeam === teamObj) {
        activeSession.localPlayerTeam = undefined;
        playerStateStore.setTeam(myUid, null, undefined);
        activeSession.onTeamChangeCallbacks?.forEach(cb => cb(undefined));
      }
      notifyTeamsUpdated(true);
    });
    teamObj.Destroy = teamObj.destroy;
    teamObj.getPlayers = bindMethod(teamObj, () => [...playersList]);
    teamObj.GetPlayers = teamObj.getPlayers;

    if (!activeSession.teamsMap) activeSession.teamsMap = new Map();
    activeSession.teamsMap.set(tName, teamObj);
    notifyTeamsUpdated(true);
    return teamObj;
  });
  Teams.Create = Teams.create;

  Teams.remove = bindMethod(Teams, (nameArg: any) => {
    checkApiScope('Teams.remove', 'server');
    if (!isTeamsWriteAllowed()) return;
    const tName = typeof nameArg === 'string' ? nameArg : nameArg?.name;
    if (!tName) return;
    const t = activeSession.teamsMap?.get(tName);
    if (t && typeof t.destroy === 'function') {
      t.destroy();
    } else {
      activeSession.teamsMap?.delete(tName);
      notifyTeamsUpdated(true);
    }
  });
  Teams.Remove = Teams.remove;
  Teams.getTeams = bindMethod(Teams, () => Array.from(activeSession.teamsMap?.values() || []));
  Teams.GetTeams = Teams.getTeams;
  Teams.getTeam = bindMethod(Teams, (nameArg: any) => activeSession.teamsMap?.get(String(nameArg ?? '')) || null);
  Teams.GetTeam = Teams.getTeam;

  // Tween implementation
  const Tween: any = {
    _id: 'TweenSystem',
    toString: () => '[Tween]'
  };
  Tween.create = bindMethod(Tween, (target: any, durationArg: any, propsArg: any, easingArg?: any) => {
    const dur = Math.max(0.01, Number(durationArg ?? 1) || 1);
    const easing = String(easingArg || 'linear').toLowerCase();
    const rawProps = luaToJs(propsArg) || {};

    const normalizedProps: Record<string, any> = { ...rawProps };
    const isGuiTgt = Boolean(target?._guiEl);
    if (rawProps.position !== undefined || rawProps.Position !== undefined) {
      const pVal = rawProps.position ?? rawProps.Position;
      normalizedProps.position = isGuiTgt ? pVal : toVec3(pVal, target?.position || { x: 0, y: 0, z: 0 });
    }
    if (rawProps.size !== undefined || rawProps.Size !== undefined || rawProps.scale !== undefined) {
      const sVal = rawProps.size ?? rawProps.Size ?? rawProps.scale;
      normalizedProps.size = isGuiTgt ? sVal : toVec3(sVal, target?.size || { x: 1, y: 1, z: 1 });
    }
    if (rawProps.rotation !== undefined || rawProps.Rotation !== undefined) {
      normalizedProps.rotation = toVec3(rawProps.rotation ?? rawProps.Rotation, target?.rotation || { x: 0, y: 0, z: 0 });
    }
    if (rawProps.transparency !== undefined || rawProps.Transparency !== undefined || rawProps.backgroundTransparency !== undefined || rawProps.BackgroundTransparency !== undefined) {
      normalizedProps.transparency = Number(rawProps.transparency ?? rawProps.Transparency ?? rawProps.backgroundTransparency ?? rawProps.BackgroundTransparency ?? 0);
    }
    if (rawProps.color !== undefined || rawProps.Color !== undefined || rawProps.backgroundColor !== undefined || rawProps.backgroundColor3 !== undefined || rawProps.BackgroundColor3 !== undefined) {
      normalizedProps.color = resolveColorHex(rawProps.color ?? rawProps.Color ?? rawProps.backgroundColor ?? rawProps.backgroundColor3 ?? rawProps.BackgroundColor3, '#cccccc');
    }
    if (rawProps.fov !== undefined || rawProps.FOV !== undefined || rawProps.FieldOfView !== undefined) {
      normalizedProps.fov = Number(rawProps.fov ?? rawProps.FOV ?? rawProps.FieldOfView ?? 75);
    }
    if (rawProps.brightness !== undefined || rawProps.Brightness !== undefined) {
      normalizedProps.brightness = Number(rawProps.brightness ?? rawProps.Brightness ?? 1);
    }
    if (rawProps.time !== undefined || rawProps.Time !== undefined || rawProps.ClockTime !== undefined) {
      normalizedProps.time = Number(rawProps.time ?? rawProps.Time ?? rawProps.ClockTime ?? 14);
    }
    if (rawProps.fogStart !== undefined || rawProps.FogStart !== undefined) {
      normalizedProps.fogStart = Number(rawProps.fogStart ?? rawProps.FogStart ?? 80);
    }
    if (rawProps.fogEnd !== undefined || rawProps.FogEnd !== undefined) {
      normalizedProps.fogEnd = Number(rawProps.fogEnd ?? rawProps.FogEnd ?? 500);
    }
    if (rawProps.ambient !== undefined || rawProps.Ambient !== undefined) {
      normalizedProps.ambient = resolveColorHex(rawProps.ambient ?? rawProps.Ambient, '#666666');
    }
    if (rawProps.fogColor !== undefined || rawProps.FogColor !== undefined) {
      normalizedProps.fogColor = resolveColorHex(rawProps.fogColor ?? rawProps.FogColor, '#87ceeb');
    }
    if (rawProps.skyColor !== undefined || rawProps.SkyColor !== undefined) {
      normalizedProps.skyColor = resolveColorHex(rawProps.skyColor ?? rawProps.SkyColor, '#87ceeb');
    }

    const startProps: Record<string, any> = {};
    if (target) {
      if ('position' in normalizedProps) {
        if (isGuiTgt) {
          const el = target._guiEl as HTMLElement;
          startProps.position = { x: parseFloat(el.style.left) || 0, y: parseFloat(el.style.top) || 0 };
        } else if (target.position) {
          startProps.position = { x: target.position.x, y: target.position.y, z: target.position.z };
        }
      }
      if ('size' in normalizedProps) {
        if (isGuiTgt) {
          const el = target._guiEl as HTMLElement;
          startProps.size = { x: parseFloat(el.style.width) || el.offsetWidth || 100, y: parseFloat(el.style.height) || el.offsetHeight || 40 };
        } else if (target.size) {
          startProps.size = { x: target.size.x, y: target.size.y, z: target.size.z };
        }
      }
      if ('rotation' in normalizedProps && target.rotation) {
        startProps.rotation = { x: target.rotation.x, y: target.rotation.y, z: target.rotation.z };
      }
      if ('fov' in normalizedProps && target.fov !== undefined) {
        startProps.fov = Number(target.fov) || 75;
      }
      if ('brightness' in normalizedProps && target.brightness !== undefined) {
        startProps.brightness = Number(target.brightness) || 1;
      }
      if ('time' in normalizedProps && target.time !== undefined) {
        startProps.time = Number(target.time) || 14;
      }
      if ('fogStart' in normalizedProps && target.fogStart !== undefined) {
        startProps.fogStart = Number(target.fogStart) || 80;
      }
      if ('fogEnd' in normalizedProps && target.fogEnd !== undefined) {
        startProps.fogEnd = Number(target.fogEnd) || 500;
      }
      if ('ambient' in normalizedProps && target.ambient !== undefined) {
        startProps.ambient = target.ambient;
      }
      if ('fogColor' in normalizedProps && target.fogColor !== undefined) {
        startProps.fogColor = target.fogColor;
      }
      if ('skyColor' in normalizedProps && target.skyColor !== undefined) {
        startProps.skyColor = target.skyColor;
      }
      if ('transparency' in normalizedProps) {
        startProps.transparency = isGuiTgt ? Number(target._guiEl?.dataset?.bgAlpha ?? 0) : (target.transparency ?? 0);
      }
      if ('color' in normalizedProps) {
        startProps.color = isGuiTgt ? (target._guiEl?.dataset?.bg || '#cccccc') : (target.color ?? '#cccccc');
      }
    }

    const completedCallbacks: Function[] = [];
    const Completed: any = {
      _isSignal: true,
      name: 'Completed'
    };
    const connectCompleted = bindMethod(Completed, (selfOrCb: any, maybeCb?: any) => {
      const cb = typeof selfOrCb === 'function' ? selfOrCb : maybeCb;
      if (typeof cb === 'function') {
        bindCallback(cb);
        completedCallbacks.push(cb);
      }
      const disconnect = () => {
        const idx = completedCallbacks.indexOf(cb);
        if (idx !== -1) completedCallbacks.splice(idx, 1);
      };
      return { disconnect, Disconnect: disconnect };
    });
    Completed.connect = connectCompleted;
    Completed.Connect = connectCompleted;

    const tweenId = `tween_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const tweenItem: any = {
      _id: tweenId,
      id: tweenId,
      target,
      props: normalizedProps,
      startProps,
      duration: dur,
      elapsed: 0,
      easing,
      active: false,
      onCompleteCallback: null,
      Completed,
      completed: Completed,
      _fireCompleted: () => {
        completedCallbacks.forEach(cb => callLuaCallback(cb));
      }
    };
    tweenItem.play = bindMethod(tweenItem, () => {
      tweenItem.active = true;
      if (!activeSession.tweens.includes(tweenItem)) {
        activeSession.tweens.push(tweenItem);
      }
    });
    tweenItem.Play = tweenItem.play;
    tweenItem.stop = bindMethod(tweenItem, () => {
      tweenItem.active = false;
    });
    tweenItem.Stop = tweenItem.stop;
    tweenItem.pause = bindMethod(tweenItem, () => {
      tweenItem.active = false;
    });
    tweenItem.Pause = tweenItem.pause;
    tweenItem.resume = tweenItem.play;
    tweenItem.Resume = tweenItem.play;
    tweenItem.cancel = bindMethod(tweenItem, () => {
      tweenItem.active = false;
      const idx = activeSession.tweens.indexOf(tweenItem);
      if (idx !== -1) activeSession.tweens.splice(idx, 1);
    });
    tweenItem.Cancel = tweenItem.cancel;
    tweenItem.onComplete = bindMethod(tweenItem, (cb: any) => {
      if (typeof cb === 'function') {
        bindCallback(cb);
      }
      tweenItem.onCompleteCallback = cb;
    });
    tweenItem.OnComplete = tweenItem.onComplete;

    return tweenItem;
  });
  Tween.Create = Tween.create;

  // Timer globals implementation (must use bindMethod so Fengari does not consume arg 1 as `this`)
  const delay = bindMethod(null, (secondsArg: any, fnArg?: any) => {
    const cb = typeof secondsArg === 'function' ? secondsArg : fnArg;
    registerCallbackScope(cb);
    const rawSec = typeof secondsArg === 'function' ? Number(fnArg ?? 0) : Number(secondsArg ?? 0);
    const ms = Math.max(0, (isNaN(rawSec) ? 0 : rawSec) * 1000);
    const capturedGen = activeSession.sessionGeneration ?? 0;
    const capturedPlayer = activeSession._currentExecutingPlayer;
    const capturedAim = activeSession._currentExecutingPlayerAimDir;
    const t = setTimeout(() => {
      if ((activeSession.sessionGeneration ?? 0) !== capturedGen || activeSession.isRuntimeActive === false) return;
      if (typeof cb === 'function') {
        const prevPlr = activeSession._currentExecutingPlayer;
        const prevAim = activeSession._currentExecutingPlayerAimDir;
        if (capturedPlayer) {
          activeSession._currentExecutingPlayer = capturedPlayer;
          activeSession._currentExecutingPlayerAimDir = capturedAim;
        }
        try {
          const dtVal = (!isNaN(rawSec) && rawSec > 0) ? rawSec : (activeSession.lastDt || 0.016666);
          callLuaCallback(cb, dtVal);
        } finally {
          activeSession._currentExecutingPlayer = prevPlr;
          activeSession._currentExecutingPlayerAimDir = prevAim;
        }
      }
    }, ms);
    activeSession.activeTimers.push(t);
    return t;
  });

  const spawn = bindMethod(null, (fn: any, ...args: any[]) => {
    registerCallbackScope(fn);
    const capturedGen = activeSession.sessionGeneration ?? 0;
    const capturedPlayer = activeSession._currentExecutingPlayer;
    const capturedAim = activeSession._currentExecutingPlayerAimDir;
    const dtVal = activeSession.lastDt || 0.016666;
    const callArgs = args.length > 0 ? args : [dtVal];
    const t = setTimeout(() => {
      if ((activeSession.sessionGeneration ?? 0) !== capturedGen || activeSession.isRuntimeActive === false) return;
      if (typeof fn === 'function' || (fn && typeof fn.apply === 'function')) {
        const prevPlr = activeSession._currentExecutingPlayer;
        const prevAim = activeSession._currentExecutingPlayerAimDir;
        if (capturedPlayer) {
          activeSession._currentExecutingPlayer = capturedPlayer;
          activeSession._currentExecutingPlayerAimDir = capturedAim;
        }
        try {
          callLuaCallback(fn, ...callArgs);
        } finally {
          activeSession._currentExecutingPlayer = prevPlr;
          activeSession._currentExecutingPlayerAimDir = prevAim;
        }
      }
    }, 0);
    activeSession.activeTimers.push(t);
    return t;
  });

  const setTimeoutFn = bindMethod(null, (fnArg: any, msArg?: any) => {
    const cb = typeof fnArg === 'function' ? fnArg : msArg;
    registerCallbackScope(cb);
    const rawMs = typeof fnArg === 'function' ? Number(msArg ?? 0) : Number(fnArg ?? 0);
    const ms = Math.max(0, isNaN(rawMs) ? 0 : rawMs);
    const capturedGen = activeSession.sessionGeneration ?? 0;
    const capturedPlayer = activeSession._currentExecutingPlayer;
    const capturedAim = activeSession._currentExecutingPlayerAimDir;
    const t = setTimeout(() => {
      if ((activeSession.sessionGeneration ?? 0) !== capturedGen || activeSession.isRuntimeActive === false) return;
      if (typeof cb === 'function') {
        const prevPlr = activeSession._currentExecutingPlayer;
        const prevAim = activeSession._currentExecutingPlayerAimDir;
        if (capturedPlayer) {
          activeSession._currentExecutingPlayer = capturedPlayer;
          activeSession._currentExecutingPlayerAimDir = capturedAim;
        }
        try {
          callLuaCallback(cb);
        } finally {
          activeSession._currentExecutingPlayer = prevPlr;
          activeSession._currentExecutingPlayerAimDir = prevAim;
        }
      }
    }, ms);
    activeSession.activeTimers.push(t);
    return t;
  });

  const setIntervalFn = bindMethod(null, (fnArg: any, msArg?: any) => {
    const cb = typeof fnArg === 'function' ? fnArg : msArg;
    registerCallbackScope(cb);
    const rawMs = typeof fnArg === 'function' ? Number(msArg ?? 50) : Number(fnArg ?? 50);
    const ms = Math.max(10, isNaN(rawMs) ? 50 : rawMs);
    const capturedGen = activeSession.sessionGeneration ?? 0;
    const capturedPlayer = activeSession._currentExecutingPlayer;
    const capturedAim = activeSession._currentExecutingPlayerAimDir;
    const t = setInterval(() => {
      if ((activeSession.sessionGeneration ?? 0) !== capturedGen || activeSession.isRuntimeActive === false) {
        clearInterval(t);
        return;
      }
      if (typeof cb === 'function') {
        const prevPlr = activeSession._currentExecutingPlayer;
        const prevAim = activeSession._currentExecutingPlayerAimDir;
        if (capturedPlayer) {
          activeSession._currentExecutingPlayer = capturedPlayer;
          activeSession._currentExecutingPlayerAimDir = capturedAim;
        }
        try {
          callLuaCallback(cb);
        } finally {
          activeSession._currentExecutingPlayer = prevPlr;
          activeSession._currentExecutingPlayerAimDir = prevAim;
        }
      }
    }, ms);
    activeSession.activeTimers.push(t);
    return t;
  });

  const clearTimeoutFn = bindMethod(null, (id: any) => clearTimeout(id));
  const clearIntervalFn = bindMethod(null, (id: any) => clearInterval(id));

  // Set by installExtendedApi(): handles the extended spawn types (values, gui, sound, zone, effects, ...)
  let extSpawn: ((rawType: string, lowerType: string, props: any, propsArg: any) => any) | null = null;

  // World implementation
  const World: any = {
    _id: 'World',
    camera: Camera,
    get timeScale() {
      return activeSession.timeScale ?? 1.0;
    },
    set timeScale(val: number) {
      activeSession.timeScale = Math.max(0, numOr(val, 1.0));
    },
    get dt() {
      return activeSession.lastDt ?? 0.016666;
    },
    get DT() {
      return activeSession.lastDt ?? 0.016666;
    },
    get deltaTime() {
      return activeSession.lastDt ?? 0.016666;
    },
    get DeltaTime() {
      return activeSession.lastDt ?? 0.016666;
    },
    toString() {
      return '[World]';
    }
  };
  World.travelTo = bindMethod(World, (mapId: any, spawnName?: any) => {
    triggerTeleport(mapId, spawnName);
  });
  World.TravelTo = World.travelTo;
  World.reload = bindMethod(World, () => {
    dispatchLeavingMap();
    if (activeSession.reloadCallback) {
      activeSession.reloadCallback();
    }
  });
  World.Reload = World.reload;
  World.pause = bindMethod(World, () => {
    activeSession.isPaused = true;
  });
  World.Pause = World.pause;
  World.resume = bindMethod(World, () => {
    activeSession.isPaused = false;
  });
  World.Resume = World.resume;
  (activeSession as any).World = World;

  const VALID_SHAPES = new Set([
    'cube', 'sphere', 'cylinder', 'ramp', 'wedge_corner', 'cone',
    'truncated_cone', 'tube', 'stair', 'npc', 'zombie', 'soldier',
    'spawn', 'door', 'window', 'fence', 'arch', 'truss', 'tree',
    'castle_tower', 'house', 'car', 'lamp', 'chest', 'checkpoint',
    'lava', 'bounce', 'speed', 'teleport', 'light', 'sound', 'chair'
  ]);

  World.spawn = bindMethod(World, (typeArg: any, propsArg?: any) => {
    const rawType = String(typeArg ?? 'cube').trim();
    const lowerType = rawType.toLowerCase();
    const props = luaToJs(propsArg) || {};

    // 0. EXTENDED TYPES (values, sound, zone, forceField, clickDetector, gui, cosmetics, parts aliases, ...)
    if (extSpawn) {
      const extResult = extSpawn(rawType, lowerType, props, propsArg);
      if (extResult !== undefined) return extResult;
    }

    // 1. EXPLOSION EFFECT
    if (lowerType === 'explosion') {
      checkApiScope('World.explode', 'server');
      if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') {
        return null;
      }
      const defaultExpPos = activeSession._currentExecutingPlayerHitPoint
        ?? activeSession._currentExecutingPlayer?.position
        ?? (activeSession.localPlayerInstance?.position)
        ?? (currentEntity ? currentEntity.position : null);
      const rawPos =
        props.position ??
        props.Position ??
        props.pos ??
        (typeof propsArg?.get === 'function' ? (propsArg.get('position') ?? propsArg.get('Position') ?? propsArg.get('pos')) : undefined) ??
        defaultExpPos;
      const pos = rawPos ? toVec3(rawPos, { x: 0, y: 1, z: 0 }) : { x: 0, y: 1, z: 0 };
      const rawRadius =
        props.radius ??
        props.Radius ??
        (typeof propsArg?.get === 'function' ? (propsArg.get('radius') ?? propsArg.get('Radius')) : undefined) ??
        15;
      const radius = Math.max(1, Number(unwrapVal(rawRadius)) || 15);
      const rawForce =
        props.force ??
        props.Force ??
        props.power ??
        (typeof propsArg?.get === 'function' ? (propsArg.get('force') ?? propsArg.get('Force') ?? propsArg.get('power')) : undefined) ??
        500;
      const force = Math.max(10, Number(unwrapVal(rawForce)) || 500);
      const rawDamageFlag =
        props.damage ??
        props.Damage ??
        (typeof propsArg?.get === 'function' ? (propsArg.get('damage') ?? propsArg.get('Damage')) : undefined);
      const shouldDamage = rawDamageFlag !== false;
      const damageAmount = shouldDamage ? Number(props.damage1 ?? props.damageAmount ?? props.DamageAmount ?? 50) : 0;

      // Normalize blast strength so both force=80 (Toolbox) and force=500 (Tutorial) launch blocks dramatically
      const blastStrength = force <= 150 ? Math.max(14, force * 0.24) : Math.min(38, 16 + (force - 150) * 0.045);

      // Ensure all blocks in the current map and physics engine are wrapped
      blocks.forEach(b => wrapEntity(b));
      if (activeSession.physicsEngine) {
        for (const st of activeSession.physicsEngine.blockStates.values()) {
          if (st.block) {
            wrapEntity(st.block);
          }
        }
      }

      const isAuthoritative = true;

      // Push nearby parts (unpinning anchored blocks in blast radius and launching them outward)
      if (isAuthoritative) {
        activeSession.activeWrappedBlocks.forEach(b => {
          if (!b || b._isDestroyed) return;
          const rawBlock: Block | undefined = b._raw;
          if (!rawBlock) return;
          // Skip non-physical blocks, spawn points, locked baseplate blocks, or other explosion effects
          if (
            rawBlock.type === 'Script' ||
            rawBlock.type === 'Folder' ||
            rawBlock.type === 'Image' ||
            rawBlock.type === 'Tool' ||
            rawBlock.shape === 'spawn' ||
            rawBlock.locked === true ||
            (rawBlock as any).localOnly ||
            (rawBlock as any)._localOnly ||
            (rawBlock as any).isVirtual ||
            (rawBlock as any).isHelper ||
            String(rawBlock.id).startsWith('exp_')
          ) {
            return;
          }

          const bp = b.position;
          const dx = bp.x - pos.x;
          const dy = bp.y - pos.y;
          const dz = bp.z - pos.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

          if (dist <= radius) {
            if (b.pinned !== false) {
              b.pinned = false;
            }

            let body: CANNON.Body | null = null;
            if (activeSession.physicsEngine) {
              body = activeSession.physicsEngine.setBlockPinned(b._id, false);
            } else if (b._physicsBody) {
              body = b._physicsBody;
            }

            if (body) {
              b._physicsBody = body;
              body.wakeUp();

              const falloff = Math.max(0.25, 1 - dist / (radius * 1.15));
              const horizLen = Math.sqrt(dx * dx + dz * dz);
              const randAngle = Math.random() * Math.PI * 2;
              const nx = horizLen > 0.05 ? dx / horizLen : Math.cos(randAngle);
              const nz = horizLen > 0.05 ? dz / horizLen : Math.sin(randAngle);
              const ny = Math.max(0.55, (dy >= 0 ? dy / Math.max(1, dist) : 0.35) + 0.65);

              const speed = blastStrength * falloff;
              const vx = nx * speed;
              const vy = ny * speed;
              const vz = nz * speed;

              body.velocity.set(vx, vy, vz);
              body.angularVelocity.set(
                (Math.random() - 0.5) * 14 * falloff,
                (Math.random() - 0.5) * 14 * falloff,
                (Math.random() - 0.5) * 14 * falloff
              );

              if (activeSession.sendPhysicsImpulse) {
                activeSession.sendPhysicsImpulse(b._id, { x: vx, y: vy, z: vz });
              }
            }
          }
        });

        // Damage & push all players (local player and remote players) in radius
        const allPlayers = [localPlayer, ...(activeSession.getRemotePlayers?.() || []).map(rp => createRemotePlayerProxy(rp))];
        allPlayers.forEach(plr => {
          const pPos = plr.position || { x: 0, y: 0, z: 0 };
          const pdx = pPos.x - pos.x;
          const pdy = pPos.y - pos.y;
          const pdz = pPos.z - pos.z;
          const pDist = Math.sqrt(pdx * pdx + pdy * pdy + pdz * pdz);
          if (pDist <= radius) {
            if (damageAmount > 0 && typeof plr.takeDamage === 'function') {
              plr.takeDamage(damageAmount);
            }
            const falloff = Math.max(0.3, 1 - pDist / (radius * 1.15));
            const horizLen = Math.sqrt(pdx * pdx + pdz * pdz);
            const nx = horizLen > 0.05 ? pdx / horizLen : 0;
            const nz = horizLen > 0.05 ? pdz / horizLen : 0;
            const knockSpeed = blastStrength * 0.75 * falloff;
            const impulseVx = nx * knockSpeed;
            const impulseVy = Math.max(7, knockSpeed * 0.85);
            const impulseVz = nz * knockSpeed;

            if (plr === localPlayer && activeSession.physicsEngine?.playerBody) {
              activeSession.physicsEngine.lastPlayerBlastTime = Date.now();
              activeSession.physicsEngine.playerBody.wakeUp();
              activeSession.physicsEngine.playerBody.velocity.x += impulseVx;
              activeSession.physicsEngine.playerBody.velocity.y = Math.max(
                activeSession.physicsEngine.playerBody.velocity.y,
                impulseVy
              );
              activeSession.physicsEngine.playerBody.velocity.z += impulseVz;
            } else if (plr._isRemotePlayer) {
              const targetUid = plr.uid || plr.id;
              const actionPayload = {
                targetUid,
                targetName: plr.displayName || plr.name,
                action: 'knockback',
                impulse: { x: impulseVx, y: impulseVy, z: impulseVz }
              };
              if (targetUid && activeSession.sendNetworkMessageToUid) {
                activeSession.sendNetworkMessageToUid(targetUid, 'REMOTE_PLAYER_ACTION', actionPayload);
              } else {
                activeSession.sendNetworkMessage?.('REMOTE_PLAYER_ACTION', actionPayload);
              }
            }
          }
        });
      }

      const spawnFireball = (fxPos: { x: number; y: number; z: number }, fxRadius: number) => {
        const startDiameter = 2.5;
        const maxDiameter = Math.max(6, fxRadius * 2);
        const expBlock: Block = {
          id: `exp_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          name: 'Explosion',
          type: 'Part',
          shape: 'sphere',
          x: fxPos.x,
          y: fxPos.y,
          z: fxPos.z,
          color: '#ff2222',
          material: 'neon',
          scale: [startDiameter, startDiameter, startDiameter],
          rotation: [0, 0, 0],
          solid: false,
          pinned: true,
          anchored: true,
          transparency: 0.15,
          opacity: 0.85,
          localOnly: true
        } as Block & { localOnly: boolean };
        updateBlocks('add', expBlock);
        const expEnt = wrapEntity(expBlock);

        let expElapsed = 0;
        const expDuration = 0.55;
        const expTimer = setInterval(() => {
          expElapsed += 0.04;
          const t = Math.min(1, expElapsed / expDuration);
          if (expEnt && !expEnt._isDestroyed) {
            const easeOut = 1 - Math.pow(1 - t, 2);
            const sz = startDiameter + (maxDiameter - startDiameter) * easeOut;
            expEnt.setSize(sz, sz, sz);
            expEnt.setTransparency(0.15 + 0.85 * t);
          }
          if (t >= 1) {
            clearInterval(expTimer);
            expEnt?.destroy();
          }
        }, 40);
        activeSession.activeTimers.push(expTimer);
        return { expBlock, expEnt, expTimer };
      };

      activeSession.spawnExplosionVisual = (fxPos, fxRadius = 10) => {
        spawnFireball(fxPos, fxRadius);
      };

      const { expBlock, expEnt, expTimer } = spawnFireball(pos, radius);
      if (isAuthoritative && activeSession.sendNetworkMessage) {
        activeSession.sendNetworkMessage('EXPLOSION_FX', {
          x: pos.x,
          y: pos.y,
          z: pos.z,
          radius
        });
      }

      const effectProxy: any = {
        _id: expBlock.id,
        enabled: true
      };
      effectProxy.destroy = bindMethod(effectProxy, () => {
        clearInterval(expTimer);
        expEnt?.destroy();
      });
      effectProxy.Destroy = effectProxy.destroy;
      return effectProxy;
    }

    // (sound and zone are now implemented as full instances in extendedApi.ts)

    // 4. REGULAR ENTITY BLOCK
    let blockType: Block['type'] = 'Part';
    let shape: Block['shape'] = 'cube';

    if (lowerType === 'model') {
      blockType = 'Model';
    } else if (lowerType === 'folder') {
      blockType = 'Folder';
    } else if (lowerType === 'tool') {
      blockType = 'Tool';
    } else if (lowerType === 'script') {
      blockType = 'Script';
    } else if (VALID_SHAPES.has(lowerType)) {
      shape = lowerType as Block['shape'];
    } else if (props.shape && VALID_SHAPES.has(String(props.shape).toLowerCase())) {
      shape = String(props.shape).toLowerCase() as Block['shape'];
    }

    const defaultSpawnPos = activeSession._currentExecutingPlayer?.position
      ?? (activeSession.localPlayerInstance?.position)
      ?? { x: 0, y: 1, z: 0 };

    const pos = props.position
      ? toVec3(props.position, defaultSpawnPos)
      : {
          x: props.x !== undefined ? Number(props.x) : defaultSpawnPos.x,
          y: props.y !== undefined ? Number(props.y) : defaultSpawnPos.y,
          z: props.z !== undefined ? Number(props.z) : defaultSpawnPos.z
        };

    const sz = props.size || props.scale
      ? toVec3(props.size || props.scale, { x: 2, y: 1, z: 2 })
      : { x: 2, y: 1, z: 2 };

    const rot = props.rotation
      ? toVec3(props.rotation, { x: 0, y: 0, z: 0 })
      : { x: 0, y: 0, z: 0 };

    const col = props.color ? resolveColorHex(props.color, '#cccccc') : '#cccccc';
    const transp = props.transparency !== undefined ? Math.max(0, Math.min(1, Number(props.transparency) || 0)) : 0;
    const isVisible = props.visible !== undefined ? Boolean(props.visible) : true;
    const isSolid = props.solid !== undefined ? Boolean(props.solid) : true;
    const isAnchored = props.anchored !== undefined ? Boolean(props.anchored) : (props.pinned !== undefined ? Boolean(props.pinned) : true);

    const newBlock: Block = {
      id: `block_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: props.name ? String(props.name) : (rawType || 'Entity'),
      type: blockType,
      x: isNaN(pos.x) ? 0 : pos.x,
      y: isNaN(pos.y) ? 1 : pos.y,
      z: isNaN(pos.z) ? 0 : pos.z,
      color: col,
      shape,
      solid: isSolid,
      anchored: isAnchored,
      pinned: isAnchored,
      scale: [Math.max(0.05, sz.x), Math.max(0.05, sz.y), Math.max(0.05, sz.z)],
      rotation: [rot.x, rot.y, rot.z],
      transparency: isVisible ? transp : 1,
      opacity: isVisible ? 1 - transp : 0,
      material: props.material || (shape === 'light' ? 'neon' : 'plastic')
    };

    if (shape === 'light' || shape === 'lamp' || props.light || props.lightEnabled || props.brightness !== undefined || props.intensity !== undefined || props.range !== undefined) {
      newBlock.lightEnabled = props.lightEnabled !== undefined ? Boolean(props.lightEnabled) : (props.light !== undefined ? Boolean(props.light) : true);
      if (props.brightness !== undefined || props.intensity !== undefined || props.lightBrightness !== undefined) {
        newBlock.lightBrightness = Math.max(0, Number(props.brightness ?? props.intensity ?? props.lightBrightness ?? 2) || 0);
      }
      if (props.range !== undefined || props.distance !== undefined || props.lightRange !== undefined) {
        newBlock.lightRange = Math.max(1, Number(props.range ?? props.distance ?? props.lightRange ?? 20) || 20);
      }
      if (props.lightColor !== undefined) {
        newBlock.lightColor = resolveColorHex(props.lightColor, col);
      }
    }

    if (!isVisible) {
      (newBlock as any).visible = false;
    }

    if (blockType === 'Script') {
      newBlock.source = String(props.source ?? props.code ?? '');
    }
    if (blockType === 'Tool') {
      const nb = newBlock as any;
      nb.toolPreset = String(props.toolPreset ?? props.preset ?? 'custom');
      if (props.canBeDropped !== undefined) nb.canBeDropped = Boolean(props.canBeDropped);
      if (props.cooldown !== undefined) nb.cooldown = Math.max(0, Number(props.cooldown) || 0);
      if (props.iconUrl !== undefined) nb.iconUrl = String(props.iconUrl);
      if (props.grip !== undefined) {
        const g = toVec3(props.grip, { x: 0, y: 0, z: 0 });
        nb.grip = { x: g.x, y: g.y, z: g.z };
      }
    }
    if (props.textureUrl !== undefined) newBlock.textureUrl = String(props.textureUrl);
    if (props.className) (newBlock as any).className = String(props.className);

    // parent = entity | Workspace | InitialItems | player/character (non-block parents are kept as a live reference)
    let virtualParent: any = null;
    const parentArg = props.parent ?? props.Parent;
    if (parentArg && parentArg !== World) {
      if (parentArg === InitialItems || parentArg._id === 'InitialItemsSystem') {
        newBlock.parentId = 'InitialItems';
      } else if (parentArg._raw?.id) {
        newBlock.parentId = parentArg._raw.id;
      } else if (typeof parentArg === 'object') {
        virtualParent = parentArg;
      }
    }

    const isExplicitLocalOnly = Boolean(props.localOnly);
    if (!isExplicitLocalOnly) {
      checkApiScope('World.spawn', 'server', 'Pass { localOnly = true } for client-local visuals.');
    }
    const isLocalOnly = isExplicitLocalOnly || activeSession.scriptExecutionScope === 'client' || activeSession.isHostAuthority === false;
    if (isLocalOnly) {
      (newBlock as any).localOnly = true;
    }
    if (activeSession.scriptExecutionId && !isLocalOnly) {
      activeSession._scriptSpawnSeq = (activeSession._scriptSpawnSeq || 0) + 1;
      newBlock.createdBy = {
        scriptId: activeSession.scriptExecutionId,
        key: `${activeSession.scriptExecutionId}:${activeSession._scriptSpawnSeq}`
      };
    }

    if (activeSession._migratingStartup) {
      const existingMatch = activeSession.activeWrappedBlocks.find((w: any) => {
        if (!w || w._isDestroyed || !w._raw) return false;
        const r = w._raw as Block;
        if (newBlock.createdBy?.key && r.createdBy?.key === newBlock.createdBy.key) {
          return true;
        }
        return (
          r.type === newBlock.type &&
          r.shape === newBlock.shape &&
          r.name === newBlock.name &&
          Math.abs((r.x || 0) - newBlock.x) < 0.05 &&
          Math.abs((r.y || 0) - newBlock.y) < 0.05 &&
          Math.abs((r.z || 0) - newBlock.z) < 0.05
        );
      });
      if (existingMatch) {
        return existingMatch;
      }
    }

    updateBlocks('add', newBlock);
    const ent = wrapEntity(newBlock);
    if (virtualParent) ent._virtualParent = virtualParent;

    if (Array.isArray(props.tags)) {
      props.tags.forEach((t: any) => ent.addTag(t));
    }

    notifyChildAdded(ent.parent, ent);

    if (blockType === 'Script' && newBlock.source && props.run !== false && props.enabled !== false) {
      const liveBlocks = activeSession.activeWrappedBlocks
        .map((w: any) => w?._raw as Block)
        .filter(Boolean);
      scriptReplicationService.registerScript(newBlock, liveBlocks, newBlock.source, {
        runtimeSpawn: activeSession.isHostAuthority !== false
      });
      activeSession.runLuaSource?.(newBlock.source, newBlock);
    }

    return ent;
  });

  World.create = World.spawn;
  World.Create = World.spawn;
  World.createPart = bindMethod(World, (propsArg?: any) => World.spawn('cube', propsArg));
  World.CreatePart = World.createPart;
  World.CurrentCamera = Camera;
  World.currentCamera = Camera;

  World.find = bindMethod(World, (nameArg: any) => {
    const targetName = String(nameArg ?? '').trim();
    if (!targetName) return undefined;
    const lower = targetName.toLowerCase();
    const exact = activeSession.activeWrappedBlocks.find(
      b => !b._isDestroyed && (b.name === targetName || b._raw.name === targetName)
    );
    if (exact) return exact;
    return activeSession.activeWrappedBlocks.find(
      b => !b._isDestroyed && ((b.name || '').toLowerCase() === lower || (b._raw?.name || '').toLowerCase() === lower)
    );
  });

  World.findAll = bindMethod(World, (nameArg: any) => {
    const targetName = String(nameArg ?? '').trim().toLowerCase();
    if (!targetName) return [];
    return activeSession.activeWrappedBlocks.filter(
      b => !b._isDestroyed && (
        (b.name || '').toLowerCase() === targetName ||
        (b._raw?.name || '').toLowerCase() === targetName
      )
    );
  });

  World.findByTag = bindMethod(World, (tagArg: any) => {
    const targetTag = String(tagArg ?? '').trim();
    if (!targetTag) return [];
    return activeSession.activeWrappedBlocks.filter(
      b => !b._isDestroyed && typeof b.hasTag === 'function' && b.hasTag(targetTag)
    );
  });

  World.getAll = bindMethod(World, () => {
    return activeSession.activeWrappedBlocks.filter(b => !b._isDestroyed);
  });
  World.Find = World.find;
  World.get = World.find;
  World.Get = World.find;
  World.findFirstChild = World.find;
  World.FindFirstChild = World.find;
  World.waitForChild = World.find;
  World.WaitForChild = World.find;
  World.destroy = bindMethod(World, (entityArg: any) => {
    if (!entityArg) return;
    const resolved = typeof entityArg === 'string' ? World.find(entityArg) : entityArg;
    const isLocalOnlyTarget = Boolean(resolved?._raw?.localOnly);
    if (!isLocalOnlyTarget) {
      checkApiScope('World.destroy', 'server');
      if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    }
    if (typeof resolved?.destroy === 'function') {
      resolved.destroy();
    } else if (typeof resolved?.Destroy === 'function') {
      resolved.Destroy();
    }
  });
  World.Destroy = World.destroy;
  World.remove = World.destroy;
  World.Remove = World.destroy;
  World.FindAll = World.findAll;
  World.FindByTag = World.findByTag;
  World.GetAll = World.getAll;

  const createRaycastSignal = (name: string) => {
    const list: Function[] = [];
    const sig: any = {
      _isSignal: true,
      name,
      fire: (...args: any[]) => {
        list.forEach(cb => callLuaCallback(cb, ...args));
      },
      Fire: (...args: any[]) => {
        list.forEach(cb => callLuaCallback(cb, ...args));
      }
    };
    const connectFn = bindMethod(sig, (selfOrCb: any, maybeCb?: any) => {
      const cb = typeof selfOrCb === 'function' ? selfOrCb : maybeCb;
      if (typeof cb === 'function') {
        bindCallback(cb);
        list.push(cb);
      }
      const disconnect = () => {
        const idx = list.indexOf(cb);
        if (idx >= 0) list.splice(idx, 1);
      };
      return { disconnect, Disconnect: disconnect };
    });
    sig.connect = connectFn;
    sig.Connect = connectFn;
    return sig;
  };

  World.raycast = bindMethod(World, (originArg: any, dirArg: any, maxDistOrOptions?: any, maybeOptions?: any) => {
    const origin = toVec3(originArg, { x: 0, y: 0, z: 0 });
    const dir = toVec3(dirArg, { x: 0, y: 0, z: -1 });
    let optArg = maybeOptions;

    const dirMag = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
    if (dirMag === 0) return undefined;

    const nx = dir.x / dirMag;
    const ny = dir.y / dirMag;
    const nz = dir.z / dirMag;

    let maxDist = 1000;
    let filterInstances: any[] = [];
    let filterType = 0; // 0 = Exclude
    let ignoreNonSolid = false;
    let ignoreInvisible = true;

    const checkOptions = (rawVal: any) => {
      if (!rawVal) return;
      if (typeof rawVal === 'number') {
        maxDist = Math.max(0.1, rawVal);
        return;
      }
      const val = isLuaTableProxy(rawVal) ? luaToJs(rawVal) : rawVal;
      if (!val) return;
      if (Array.isArray(val)) {
        filterInstances = val;
        return;
      }
      if (val._isEntity || val._isRemotePlayer || val._raw || val.id || val._id) {
        filterInstances = [val];
        return;
      }
      if (typeof val === 'object') {
        if (val.ignore || val.ignoreList) {
          const ign = val.ignore || val.ignoreList;
          filterInstances = Array.isArray(ign) ? ign : [ign];
        }
        if (val.maxDistance !== undefined || val.distance !== undefined) {
          maxDist = Number(val.maxDistance ?? val.distance ?? maxDist);
        }
        if (val.ignoreNonSolid !== undefined) {
          ignoreNonSolid = Boolean(val.ignoreNonSolid);
        }
        if (val.ignoreInvisible !== undefined) {
          ignoreInvisible = Boolean(val.ignoreInvisible);
        }
      }
    };

    let maxDistExplicit = false;
    if (typeof maxDistOrOptions === 'number') {
      maxDist = Math.max(0.1, Number(maxDistOrOptions));
      maxDistExplicit = true;
      checkOptions(optArg);
    } else {
      if (maxDistOrOptions && (maxDistOrOptions.maxDistance !== undefined || maxDistOrOptions.distance !== undefined)) {
        maxDistExplicit = true;
      }
      if (optArg && (optArg.maxDistance !== undefined || optArg.distance !== undefined)) {
        maxDistExplicit = true;
      }
      checkOptions(maxDistOrOptions);
      checkOptions(optArg);
      if (!maxDistExplicit && dirMag > 1.0001) {
        maxDist = dirMag;
      }
    }

    const ignoredIds = new Set<string>();
    const extractIgnored = (item: any) => {
      if (!item) return;
      const unwrapped = unwrapVal(item);
      const id = unwrapped?._id || unwrapped?.id || unwrapped?._raw?.id;
      if (id) ignoredIds.add(String(id));
      if (unwrapped?.name) ignoredIds.add(String(unwrapped.name));
      if (unwrapped?.Name) ignoredIds.add(String(unwrapped.Name));
      if (unwrapped?.uid) ignoredIds.add(String(unwrapped.uid));
      if (unwrapped?.displayName) ignoredIds.add(String(unwrapped.displayName));
      if (unwrapped?.name) ignoredIds.add('Character_' + unwrapped.name);
      if (unwrapped?.displayName) ignoredIds.add('Character_' + unwrapped.displayName);
      if (unwrapped?.Character?._id) ignoredIds.add(String(unwrapped.Character._id));
      if (unwrapped?.character?._id) ignoredIds.add(String(unwrapped.character._id));

      // If item is a Model or has children, add all descendant IDs
      if (id) {
        activeSession.activeWrappedBlocks.forEach(b => {
          if (!b._isDestroyed && (b._raw.parentId === id || b._raw.id === id)) {
            ignoredIds.add(String(b._id));
            ignoredIds.add(String(b._raw.id));
          }
        });
      }
    };

    filterInstances.forEach(it => extractIgnored(it));

    let closestHit: any = null;
    let minDistance = maxDist;

    // Reusable scratch objects outside hot loop (moved to function-local static or pre-allocated once per call without per-block allocations)
    const _rayEuler = _sharedRayEuler;
    const _rayQuat = _sharedRayQuat;
    const _rayInvQuat = _sharedRayInvQuat;
    const _rayVecA = _sharedRayVecA;
    const _rayVecB = _sharedRayVecB;

    const physicsBodies = activeSession.physicsEngine?.bodies;
    const activeWrapped = activeSession.activeWrappedBlocks;

    // 1. Raycast against World Parts/Blocks
    for (let i = 0; i < activeWrapped.length; i++) {
      const ent = activeWrapped[i];
      if (ent._isDestroyed) continue;
      const raw: Block = ent._raw;
      if (!raw || raw.type === 'Script' || raw.type === 'Folder' || raw.type === 'Image' || raw.type === 'Tool' || (raw as any).isHelper || (raw as any).isVirtual) {
        continue;
      }

      const isExcluded =
        ignoredIds.size > 0 && (
          ignoredIds.has(String(raw.id)) ||
          ignoredIds.has(String(ent._id)) ||
          (raw.name && ignoredIds.has(raw.name)) ||
          (raw.parentId && ignoredIds.has(String(raw.parentId)))
        );

      if (filterType === 0 && isExcluded) continue;
      if (filterType === 1 && !isExcluded) continue;

      if (ignoreInvisible && raw.shape === 'spawn') continue;
      if (raw.transparency !== undefined && raw.transparency >= 1 && (raw as any).visible === false) continue;
      if (ignoreNonSolid && raw.solid === false) continue;

      const rawScale = raw.scale;
      const hx = Math.max(0.05, (rawScale ? rawScale[0] : 1) * 0.5);
      const hy = Math.max(0.05, (rawScale ? rawScale[1] : 1) * 0.5);
      const hz = Math.max(0.05, (rawScale ? rawScale[2] : 1) * 0.5);

      const isPinnedProp =
        raw.pinned !== undefined ? raw.pinned !== false
        : raw.pin !== undefined ? raw.pin !== false
        : raw.anchored !== undefined ? raw.anchored !== false
        : true;
      const physBody = !isPinnedProp && physicsBodies ? physicsBodies.get(raw.id) : undefined;

      const px = physBody ? unitsToStuds(physBody.position.x) : (raw.x ?? 0);
      const py = physBody ? unitsToStuds(physBody.position.y) : (raw.y ?? 0);
      const pz = physBody ? unitsToStuds(physBody.position.z) : (raw.z ?? 0);

      // Scalar ray-bounding-sphere pre-rejection (rejects ~99% of blocks in <10ns with zero allocations)
      const maxR = Math.hypot(hx, hy, hz);
      const toBlockX = px - origin.x;
      const toBlockY = py - origin.y;
      const toBlockZ = pz - origin.z;
      const proj = toBlockX * nx + toBlockY * ny + toBlockZ * nz;
      if (proj < -maxR || proj > minDistance + maxR) continue;
      const perpX = toBlockX - nx * proj;
      const perpY = toBlockY - ny * proj;
      const perpZ = toBlockZ - nz * proj;
      if (perpX * perpX + perpY * perpY + perpZ * perpZ > maxR * maxR) continue;

      let hasRot = false;
      if (physBody) {
        _rayQuat.set(physBody.quaternion.x, physBody.quaternion.y, physBody.quaternion.z, physBody.quaternion.w);
        hasRot = Math.abs(_rayQuat.x) > 1e-4 || Math.abs(_rayQuat.y) > 1e-4 || Math.abs(_rayQuat.z) > 1e-4;
      } else if (raw.rotation) {
        const rx = raw.rotation[0] || 0;
        const ry = raw.rotation[1] || 0;
        const rz = raw.rotation[2] || 0;
        hasRot = Math.abs(rx) > 0.01 || Math.abs(ry) > 0.01 || Math.abs(rz) > 0.01;
        if (hasRot) {
          _rayEuler.set(
            THREE.MathUtils.degToRad(rx),
            THREE.MathUtils.degToRad(ry),
            THREE.MathUtils.degToRad(rz),
            'XYZ'
          );
          _rayQuat.setFromEuler(_rayEuler);
        }
      }

      let localOriginX = origin.x - px;
      let localOriginY = origin.y - py;
      let localOriginZ = origin.z - pz;
      let localDirX = nx;
      let localDirY = ny;
      let localDirZ = nz;

      if (hasRot) {
        _rayInvQuat.copy(_rayQuat).invert();

        _rayVecA.set(localOriginX, localOriginY, localOriginZ).applyQuaternion(_rayInvQuat);
        localOriginX = _rayVecA.x;
        localOriginY = _rayVecA.y;
        localOriginZ = _rayVecA.z;

        _rayVecB.set(localDirX, localDirY, localDirZ).applyQuaternion(_rayInvQuat);
        localDirX = _rayVecB.x;
        localDirY = _rayVecB.y;
        localDirZ = _rayVecB.z;
      }

      const shapeKind = String(raw.shape || 'cube').toLowerCase();
      let hit = false;
      let hitT = 0;
      let normX = 0;
      let normY = 1;
      let normZ = 0;

      if (shapeKind === 'sphere') {
        const ox = localOriginX / hx;
        const oy = localOriginY / hy;
        const oz = localOriginZ / hz;
        const dx = localDirX / hx;
        const dy = localDirY / hy;
        const dz = localDirZ / hz;
        const a = dx * dx + dy * dy + dz * dz;
        const b = ox * dx + oy * dy + oz * dz;
        const c = ox * ox + oy * oy + oz * oz - 1;
        if (c <= 0) {
          hit = true;
          hitT = 0;
          const invLen = Math.hypot(ox / hx, oy / hy, oz / hz) || 1;
          normX = (ox / hx) / invLen;
          normY = (oy / hy) / invLen;
          normZ = (oz / hz) / invLen;
        } else if (a > 1e-10) {
          const disc = b * b - a * c;
          if (disc >= 0) {
            const sqrtDisc = Math.sqrt(disc);
            const tHit = (-b - sqrtDisc) / a;
            if (tHit >= 0 && tHit <= minDistance) {
              hit = true;
              hitT = tHit;
              const px = localOriginX + localDirX * tHit;
              const py = localOriginY + localDirY * tHit;
              const pz = localOriginZ + localDirZ * tHit;
              const gx = px / (hx * hx);
              const gy = py / (hy * hy);
              const gz = pz / (hz * hz);
              const gLen = Math.hypot(gx, gy, gz) || 1;
              normX = gx / gLen;
              normY = gy / gLen;
              normZ = gz / gLen;
            }
          }
        }
      } else if (shapeKind === 'cylinder') {
        let tYMin = -Infinity;
        let tYMax = Infinity;
        if (Math.abs(localDirY) < 1e-8) {
          if (localOriginY < -hy || localOriginY > hy) {
            hit = false;
          } else {
            tYMin = -Infinity;
            tYMax = Infinity;
          }
        } else {
          let t1 = (-hy - localOriginY) / localDirY;
          let t2 = (hy - localOriginY) / localDirY;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          tYMin = t1;
          tYMax = t2;
        }

        if (tYMax >= 0 && (Math.abs(localDirY) >= 1e-8 || (localOriginY >= -hy && localOriginY <= hy))) {
          const ox = localOriginX / hx;
          const oz = localOriginZ / hz;
          const dx = localDirX / hx;
          const dz = localDirZ / hz;
          const a = dx * dx + dz * dz;
          const b = ox * dx + oz * dz;
          const c = ox * ox + oz * oz - 1;
          let tCMin = -Infinity;
          let tCMax = Infinity;
          let cylValid = true;
          if (a < 1e-10) {
            if (c > 0) cylValid = false;
          } else {
            const disc = b * b - a * c;
            if (disc < 0) {
              cylValid = false;
            } else {
              const sqrtDisc = Math.sqrt(disc);
              tCMin = (-b - sqrtDisc) / a;
              tCMax = (-b + sqrtDisc) / a;
            }
          }

          if (cylValid) {
            const tEnter = Math.max(tYMin, tCMin);
            const tExit = Math.min(tYMax, tCMax, minDistance);
            const startsInside = c <= 0 && localOriginY >= -hy && localOriginY <= hy;
            if (startsInside) {
              hit = true;
              hitT = 0;
              normX = 0;
              normY = localOriginY >= 0 ? 1 : -1;
              normZ = 0;
            } else if (tEnter <= tExit && tEnter >= 0 && tEnter <= minDistance) {
              hit = true;
              hitT = tEnter;
              if (tYMin > tCMin) {
                normX = 0;
                normY = localDirY > 0 ? -1 : 1;
                normZ = 0;
              } else {
                const px = localOriginX + localDirX * tEnter;
                const pz = localOriginZ + localDirZ * tEnter;
                const gx = px / (hx * hx);
                const gz = pz / (hz * hz);
                const gLen = Math.hypot(gx, gz) || 1;
                normX = gx / gLen;
                normY = 0;
                normZ = gz / gLen;
              }
            }
          }
        }
      } else {
        let tmin = 0;
        let tmax = minDistance;
        let normalAxis: 'x' | 'y' | 'z' | 'ramp' = 'y';
        let normalSign = 1;
        hit = true;

        const dims = [
          { o: localOriginX, d: localDirX, h: hx, axis: 'x' as const },
          { o: localOriginY, d: localDirY, h: hy, axis: 'y' as const },
          { o: localOriginZ, d: localDirZ, h: hz, axis: 'z' as const }
        ];

        for (const { o, d, h, axis } of dims) {
          if (Math.abs(d) < 1e-8) {
            if (o < -h || o > h) {
              hit = false;
              break;
            }
          } else {
            let t1 = (-h - o) / d;
            let t2 = (h - o) / d;
            let sign = -1;
            if (t1 > t2) {
              const tmp = t1;
              t1 = t2;
              t2 = tmp;
              sign = 1;
            }
            if (t1 > tmin) {
              tmin = t1;
              normalAxis = axis;
              normalSign = sign;
            }
            if (t2 < tmax) {
              tmax = t2;
            }
            if (tmin > tmax) {
              hit = false;
              break;
            }
          }
        }

        // Clip against ramp sloped half-space: (y / hy) + (z / hz) <= 0
        if (hit && shapeKind === 'ramp') {
          const den = localDirY / hy + localDirZ / hz;
          const distToPlane = -(localOriginY / hy + localOriginZ / hz);
          if (Math.abs(den) < 1e-8) {
            if (distToPlane < 0) hit = false;
          } else {
            const tPlane = distToPlane / den;
            if (den > 0) {
              if (tPlane < tmax) tmax = tPlane;
            } else {
              if (tPlane > tmin) {
                tmin = tPlane;
                normalAxis = 'ramp';
              }
            }
            if (tmin > tmax) hit = false;
          }
        }

        // If ray starts strictly inside a non-excluded block, register as immediate hit
        const insideBox = Math.abs(localOriginX) <= hx && Math.abs(localOriginY) <= hy && Math.abs(localOriginZ) <= hz;
        const insideShape = shapeKind === 'ramp'
          ? (insideBox && (localOriginY / hy + localOriginZ / hz) <= 1e-4)
          : insideBox;
        if (hit && tmin < 0.05 && insideShape) {
          tmin = 0;
        }

        if (hit && tmin >= 0 && tmin <= minDistance) {
          hitT = tmin;
          if (normalAxis === 'ramp') {
            const rLen = Math.hypot(1 / hy, 1 / hz) || 1;
            normX = 0;
            normY = (1 / hy) / rLen;
            normZ = (1 / hz) / rLen;
          } else {
            normX = normalAxis === 'x' ? normalSign : 0;
            normY = normalAxis === 'y' ? normalSign : 0;
            normZ = normalAxis === 'z' ? normalSign : 0;
          }
        } else {
          hit = false;
        }
      }

      if (hit && hitT >= 0 && hitT <= minDistance) {
        minDistance = hitT;
        _rayVecA.set(normX, normY, normZ);
        if (hasRot) {
          _rayVecA.applyQuaternion(_rayQuat).normalize();
        }
        const hitPt = createVec3(origin.x + nx * hitT, origin.y + ny * hitT, origin.z + nz * hitT);
        closestHit = createRaycastResult(
          ent,
          hitPt,
          createVec3(_rayVecA.x, _rayVecA.y, _rayVecA.z),
          hitT,
          raw.material || 'plastic'
        );
      }
    }

    // 2. Raycast against Live Player Avatars (Characters)
    const playerCandidates: any[] = [];
    if (
      (localPlayer.health ?? 100) > 0 &&
      !ignoredIds.has('PlayerLocal') &&
      !ignoredIds.has(localPlayer.name) &&
      !ignoredIds.has('Character_' + localPlayer.name)
    ) {
      playerCandidates.push({
        inst: localPlayer.Character || localPlayer,
        pos: localPlayer.position,
        scale: activeSession.localPlayerScale ?? 1.0
      });
    }
    (activeSession.getRemotePlayers?.() || []).forEach((rp: any) => {
      if (!rp || (rp.health !== undefined && rp.health <= 0)) return;
      const rName = rp.displayName || rp.name || 'RemotePlayer';
      const rUid = rp.uid || rp.id || '';
      if (ignoredIds.has(rName) || ignoredIds.has(rUid) || ignoredIds.has('Character_' + rName)) return;
      const proxy = createRemotePlayerProxy(rp);
      playerCandidates.push({
        inst: proxy.Character || proxy,
        pos: proxy.position,
        scale: rp.scale ?? 1.0
      });
    });

    for (const pc of playerCandidates) {
      const pPos = pc.pos;
      const sc = Number(pc.scale) || 1.0;
      const hx = 1.0 * sc, hy = 2.5 * sc, hz = 0.8 * sc;
      const centerY = pPos.y + hy;
      const dx = origin.x - pPos.x;
      const dy = origin.y - centerY;
      const dz = origin.z - pPos.z;

      let tmin = 0;
      let tmax = minDistance;
      let hit = true;
      let normalAxis: 'x' | 'y' | 'z' = 'y';
      let normalSign = 1;

      const pDims = [
        { o: dx, d: nx, h: hx, axis: 'x' as const },
        { o: dy, d: ny, h: hy, axis: 'y' as const },
        { o: dz, d: nz, h: hz, axis: 'z' as const }
      ];

      for (const { o, d, h, axis } of pDims) {
        if (Math.abs(d) < 1e-8) {
          if (o < -h || o > h) { hit = false; break; }
        } else {
          let t1 = (-h - o) / d;
          let t2 = (h - o) / d;
          let sign = -1;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sign = 1; }
          if (t1 > tmin) { tmin = t1; normalAxis = axis; normalSign = sign; }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) { hit = false; break; }
        }
      }

      if (hit && tmin < 0.05 && Math.abs(dx) <= hx && Math.abs(dy) <= hy && Math.abs(dz) <= hz) {
        continue;
      }

      if (hit && tmin >= 0 && tmin <= minDistance) {
        minDistance = tmin;
        const norm = {
          x: normalAxis === 'x' ? normalSign : 0,
          y: normalAxis === 'y' ? normalSign : 0,
          z: normalAxis === 'z' ? normalSign : 0
        };
        const hitPt = createVec3(origin.x + nx * tmin, origin.y + ny * tmin, origin.z + nz * tmin);
        closestHit = createRaycastResult(
          pc.inst,
          hitPt,
          createVec3(norm.x, norm.y, norm.z),
          tmin,
          'plastic'
        );
      }
    }

    return closestHit ?? undefined;
  });
  World.Raycast = World.raycast;


  const parseSpatialFilter = (paramsArg: any) => {
    const filterList: any[] = [];
    let filterType = 0;
    if (paramsArg) {
      const p = isLuaTableProxy(paramsArg) ? luaToJs(paramsArg) : paramsArg;
      if (p?.FilterDescendantsInstances || p?.filterDescendantsInstances) {
        const list = p.FilterDescendantsInstances || p.filterDescendantsInstances;
        filterList.push(...(Array.isArray(list) ? list : [list]));
      } else if (p?.ignore || p?.ignoreList) {
        const ign = p.ignore || p.ignoreList;
        filterList.push(...(Array.isArray(ign) ? ign : [ign]));
      } else if (Array.isArray(p)) {
        filterList.push(...p);
      }
      filterType = Number(p?.FilterType ?? p?.filterType ?? 0);
    }
    const ignored = new Set(filterList.map(it => String(it?._id || it?.id || it?._raw?.id || it)));
    return { ignored, filterType };
  };

  const getPlayerSpatialTargets = (ignored: Set<string>, filterType: number) => {
    const targets: Array<{ inst: any; pos: { x: number; y: number; z: number }; scale: number }> = [];
    const localCharInst = localPlayer.Character || localPlayer;
    const isLocalMatched =
      ignored.has('PlayerLocal') ||
      ignored.has(localPlayer.name) ||
      ignored.has('Character_' + localPlayer.name) ||
      (localCharInst?._id && ignored.has(String(localCharInst._id)));
    if ((filterType === 0 && !isLocalMatched) || (filterType === 1 && isLocalMatched)) {
      if ((localPlayer.health ?? 100) > 0) {
        targets.push({
          inst: localCharInst,
          pos: localPlayer.position,
          scale: activeSession.localPlayerScale ?? 1.0
        });
      }
    }
    (activeSession.getRemotePlayers?.() || []).forEach((rp: any) => {
      if (!rp || (rp.health !== undefined && rp.health <= 0)) return;
      const rName = rp.displayName || rp.name || 'RemotePlayer';
      const rUid = rp.uid || rp.id || '';
      const proxy = createRemotePlayerProxy(rp);
      const rCharInst = proxy.Character || proxy;
      const isMatched =
        ignored.has(rName) ||
        ignored.has(rUid) ||
        ignored.has('Character_' + rName) ||
        (rCharInst?._id && ignored.has(String(rCharInst._id)));
      if (filterType === 0 && isMatched) return;
      if (filterType === 1 && !isMatched) return;
      targets.push({
        inst: rCharInst,
        pos: proxy.position,
        scale: rp.scale ?? 1.0
      });
    });
    return targets;
  };

  World.getPartBoundsInRadius = bindMethod(World, (posArg: any, radiusArg: any, paramsArg?: any) => {
    const center = toVec3(posArg);
    const radius = Math.max(0.1, Number(radiusArg ?? 10) || 10);
    const { ignored, filterType } = parseSpatialFilter(paramsArg);
    const results: any[] = [];

    activeSession.activeWrappedBlocks.forEach(b => {
      if (b._isDestroyed) return;
      const rawType = String(b._raw?.type || '');
      if (rawType === 'Script' || rawType === 'Folder' || rawType === 'Sound' || (b._raw as any)?.isVirtual) return;
      if (ignored.size > 0) {
        const isMatched = ignored.has(String(b._id)) || ignored.has(String(b._raw?.id)) || (b._raw?.parentId && ignored.has(String(b._raw.parentId)));
        if (filterType === 0 && isMatched) return;
        if (filterType === 1 && !isMatched) return;
      }
      const bp = b.position;
      const bsz = b.size;
      const bhx = (bsz.x || 1) / 2;
      const bhy = (bsz.y || 1) / 2;
      const bhz = (bsz.z || 1) / 2;
      const cx = Math.max(bp.x - bhx, Math.min(bp.x + bhx, center.x));
      const cy = Math.max(bp.y - bhy, Math.min(bp.y + bhy, center.y));
      const cz = Math.max(bp.z - bhz, Math.min(bp.z + bhz, center.z));
      const dx = cx - center.x;
      const dy = cy - center.y;
      const dz = cz - center.z;
      if (Math.sqrt(dx * dx + dy * dy + dz * dz) <= radius) {
        results.push(b);
      }
    });

    getPlayerSpatialTargets(ignored, filterType).forEach(pt => {
      const sc = pt.scale || 1;
      const phx = 1.0 * sc, phy = 2.5 * sc, phz = 0.8 * sc;
      const py = pt.pos.y + phy;
      const cx = Math.max(pt.pos.x - phx, Math.min(pt.pos.x + phx, center.x));
      const cy = Math.max(py - phy, Math.min(py + phy, center.y));
      const cz = Math.max(pt.pos.z - phz, Math.min(pt.pos.z + phz, center.z));
      const dx = cx - center.x;
      const dy = cy - center.y;
      const dz = cz - center.z;
      if (Math.sqrt(dx * dx + dy * dy + dz * dz) <= radius) {
        results.push(pt.inst);
      }
    });

    return results;
  });
  World.GetPartBoundsInRadius = World.getPartBoundsInRadius;

  World.getPartBoundsInBox = bindMethod(World, (cfArg: any, sizeArg: any, paramsArg?: any) => {
    const pos = toVec3(cfArg?.Position || cfArg?.position || cfArg);
    const sz = toVec3(sizeArg, { x: 5, y: 5, z: 5 });
    const hx = sz.x / 2;
    const hy = sz.y / 2;
    const hz = sz.z / 2;
    const { ignored, filterType } = parseSpatialFilter(paramsArg);
    const results: any[] = [];

    activeSession.activeWrappedBlocks.forEach(b => {
      if (b._isDestroyed) return;
      const rawType = String(b._raw?.type || '');
      if (rawType === 'Script' || rawType === 'Folder' || rawType === 'Sound' || (b._raw as any)?.isVirtual) return;
      if (ignored.size > 0) {
        const isMatched = ignored.has(String(b._id)) || ignored.has(String(b._raw?.id)) || (b._raw?.parentId && ignored.has(String(b._raw.parentId)));
        if (filterType === 0 && isMatched) return;
        if (filterType === 1 && !isMatched) return;
      }
      const bp = b.position;
      const bsz = b.size;
      const bhx = (bsz.x || 1) / 2;
      const bhy = (bsz.y || 1) / 2;
      const bhz = (bsz.z || 1) / 2;
      if (
        Math.abs(bp.x - pos.x) <= hx + bhx &&
        Math.abs(bp.y - pos.y) <= hy + bhy &&
        Math.abs(bp.z - pos.z) <= hz + bhz
      ) {
        results.push(b);
      }
    });

    getPlayerSpatialTargets(ignored, filterType).forEach(pt => {
      const sc = pt.scale || 1;
      const phx = 1.0 * sc, phy = 2.5 * sc, phz = 0.8 * sc;
      const py = pt.pos.y + phy;
      if (
        Math.abs(pt.pos.x - pos.x) <= hx + phx &&
        Math.abs(py - pos.y) <= hy + phy &&
        Math.abs(pt.pos.z - pos.z) <= hz + phz
      ) {
        results.push(pt.inst);
      }
    });

    return results;
  });
  World.GetPartBoundsInBox = World.getPartBoundsInBox;

  World.getPartsInPart = bindMethod(World, (partArg: any, paramsArg?: any) => {
    if (!partArg) return [];
    return World.getPartBoundsInBox(partArg.cframe || partArg.position, partArg.size, paramsArg);
  });
  World.GetPartsInPart = World.getPartsInPart;


  World.on = bindMethod(World, (eventArg: any, callback: any) => {
    const rawEvt = String(eventArg ?? '');
    if (!rawEvt || typeof callback !== 'function') return;
    bindCallback(callback);
    const lower = rawEvt.toLowerCase();
    const key = BUILTIN_WORLD_EVENTS.has(lower) ? lower : rawEvt;
    if (!activeSession.globalEvents[key]) {
      activeSession.globalEvents[key] = [];
    }
    activeSession.globalEvents[key].push(callback);
  });
  World.On = World.on;

  World.emit = bindMethod(World, (eventArg: any, data?: any) => {
    const rawEvt = String(eventArg ?? '');
    if (!rawEvt) return;
    const lower = rawEvt.toLowerCase();
    const key = BUILTIN_WORLD_EVENTS.has(lower) ? lower : rawEvt;
    emitWorldEvent(key, data);
  });
  World.Emit = World.emit;

  // Input implementation
  const Input: any = {
    _id: 'InputSystem'
  };

  Input.isKeyDown = bindMethod(Input, (keyArg: any) => {
    checkApiScope('Input.isKeyDown', 'client');
    const k = String(keyArg ?? '').toLowerCase();
    return activeSession.keysDown.has(k) || activeSession.keysDown.has(normalizeKeyName(k));
  });
  Input.IsKeyDown = Input.isKeyDown;

  Input.isMouseDown = bindMethod(Input, (buttonArg?: any) => {
    checkApiScope('Input.isMouseDown', 'client');
    if (!activeSession.mouseState.isDown) return false;
    if (buttonArg === undefined || buttonArg === null) return true;
    return activeSession.mouseState.button === Number(buttonArg);
  });
  Input.IsMouseDown = Input.isMouseDown;

  Input.getMousePosition = bindMethod(Input, () => {
    checkApiScope('Input.getMousePosition', 'client');
    return createVec3(activeSession.mouseState.x, activeSession.mouseState.y, 0);
  });
  Input.GetMousePosition = Input.getMousePosition;

  Input.getMouseHit = bindMethod(Input, () => {
    checkApiScope('Input.getMouseHit', 'client');
    if (activeSession._currentExecutingPlayerHitPoint) {
      const pt = activeSession._currentExecutingPlayerHitPoint;
      return {
        entity: activeSession._currentExecutingPlayerHitEntity || null,
        point: createVec3(pt.x, pt.y, pt.z),
        position: createVec3(pt.x, pt.y, pt.z),
        distance: 0,
        normal: createVec3(0, 1, 0)
      };
    }
    if (activeSession.raycastFromMouseCallback) {
      return activeSession.raycastFromMouseCallback();
    }
    // Preferred path: the engine only supplies the camera ray (activeSession.getCameraRay), the hit test
    // itself reuses World:raycast so it respects non-solid / hidden / helper rules.
    const ray = activeSession.getCameraRay?.(activeSession.mouseState.x, activeSession.mouseState.y);
    if (ray) {
      const hit = World.raycast(
        createVec3(ray.origin.x, ray.origin.y, ray.origin.z),
        createVec3(ray.direction.x, ray.direction.y, ray.direction.z),
        1000,
        { ignore: [localPlayer] }
      );
      if (!hit) return undefined;
      hit.point = hit.position;
      return hit;
    }
    const pt = activeSession.mouseState.hitPoint;
    if (!pt) return undefined;
    return {
      entity: activeSession.mouseState.hitEntity,
      point: createVec3(pt.x, pt.y, pt.z),
      position: createVec3(pt.x, pt.y, pt.z),
      distance: 0,
      normal: createVec3(0, 1, 0)
    };
  });
  Input.GetMouseHit = Input.getMouseHit;

  Input.setCursorVisible = bindMethod(Input, (vis: any) => {
    checkApiScope('Input.setCursorVisible', 'client');
    const visible = Boolean(vis);
    activeSession.cursorState.visible = visible;
    activeSession.onCursorStateChange?.(activeSession.cursorState);
  });
  Input.SetCursorVisible = Input.setCursorVisible;

  Input.setMouseLocked = bindMethod(Input, (locked: any) => {
    checkApiScope('Input.setMouseLocked', 'client');
    const isLocked = Boolean(locked);
    activeSession.cursorState.locked = isLocked;
    activeSession.onCursorStateChange?.(activeSession.cursorState);
  });
  Input.SetMouseLocked = Input.setMouseLocked;

  Input.on = bindMethod(Input, (eventArg: any, callback: any) => {
    checkApiScope('Input.on', 'client');
    const evt = String(eventArg ?? '').toLowerCase();
    if (typeof callback !== 'function') return;
    bindCallback(callback);
    switch (evt) {
      case 'keydown':
        activeSession.inputListeners.keyDown.push(callback);
        break;
      case 'keyup':
        activeSession.inputListeners.keyUp.push(callback);
        break;
      case 'mousedown':
        activeSession.inputListeners.mouseDown.push(callback);
        break;
      case 'mouseup':
        activeSession.inputListeners.mouseUp.push(callback);
        break;
      case 'mousemove':
        activeSession.inputListeners.mouseMove.push(callback);
        break;
    }
  });
  Input.On = Input.on;

  // Network implementation (with B1-B4 directional APIs + codec + reserved prefix + legacy aliases)
  const netCodecDeps: CodecDeps = {
    luaToJs,
    isLuaTable: isLuaTableProxy,
    createVec3,
    createColor,
    resolveEntityById: (id: string) => activeSession.wrappedBlocksMap.get(id) ?? null,
    resolvePlayerByUid: (uid: string) => playerRegistry.get(uid) ?? null
  };
  activeSession._netCodecDeps = netCodecDeps;

  if (!activeSession.networkHandlers) activeSession.networkHandlers = {};
  if (!activeSession.scopedNetworkListeners) activeSession.scopedNetworkListeners = { server: {}, client: {} };
  const networkHandlers = activeSession.networkHandlers;

  const guardNetChannel = (name: string): boolean => {
    if (!name) return false;
    if (isReservedNetChannel(name)) {
      pushDevConsoleLog(
        `[Warn] [Network] Channel "${name}" uses reserved prefix "__brk." and was ignored.`,
        'warning',
        activeSession.scriptExecutionScope || 'client',
        activeSession.scriptExecutionName
      );
      return false;
    }
    return true;
  };

  const Network: any = {
    _id: 'NetworkSystem'
  };

  Network.toServer = bindMethod(Network, (nameArg: any, ...args: any[]) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return;
    checkApiScope('Network.toServer', 'client');
    const encoded = encodeNetArgs(args, netCodecDeps);
    if (activeSession.isHostAuthority === false) {
      activeSession.sendNetworkMessage?.(name, { __brkDir: 'c2s', args: encoded });
      return;
    }
    const decoded = decodeNetArgs(encoded, netCodecDeps);
    const listeners = activeSession.scopedNetworkListeners?.server?.[name] || [];
    const legacyListeners = (activeSession.networkListeners[name] || []).filter(
      (cb: any) => getCallbackScope(cb) !== 'client'
    );
    const prevPlayer = activeSession._currentExecutingPlayer;
    activeSession._currentExecutingPlayer = localPlayer;
    try {
      listeners.slice().forEach(cb => callLuaCallback(cb, localPlayer, ...decoded));
      legacyListeners.slice().forEach(cb => callLuaCallback(cb, ...decoded, localPlayer.name));
    } finally {
      activeSession._currentExecutingPlayer = prevPlayer;
    }
  });
  Network.ToServer = Network.toServer;

  Network.onServer = bindMethod(Network, (nameArg: any, callback: any) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name) || typeof callback !== 'function') return { disconnect: () => {}, Disconnect: () => {} };
    checkApiScope('Network.onServer', 'server');
    bindCallback(callback);
    const map = activeSession.scopedNetworkListeners!.server;
    if (!map[name]) map[name] = [];
    map[name].push(callback);
    const disconnect = () => {
      const idx = map[name]?.indexOf(callback) ?? -1;
      if (idx >= 0) map[name].splice(idx, 1);
    };
    return { disconnect, Disconnect: disconnect };
  });
  Network.OnServer = Network.onServer;

  Network.toClient = bindMethod(Network, (playerArg: any, nameArg: any, ...args: any[]) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return;
    checkApiScope('Network.toClient', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const targetUid = typeof playerArg === 'string'
      ? playerArg
      : (playerArg?.uid || playerArg?._remoteUid || playerArg?._uid || playerArg?.id || '');
    const encoded = encodeNetArgs(args, netCodecDeps);
    if (!targetUid || targetUid === myUid) {
      const decoded = decodeNetArgs(encoded, netCodecDeps);
      const listeners = activeSession.scopedNetworkListeners?.client?.[name] || [];
      const legacyListeners = (activeSession.networkListeners[name] || []).filter(
        (cb: any) => getCallbackScope(cb) !== 'server'
      );
      listeners.slice().forEach(cb => callLuaCallback(cb, ...decoded));
      legacyListeners.slice().forEach(cb => callLuaCallback(cb, ...decoded, localPlayer.name));
      return;
    }
    if (activeSession.sendNetworkMessageToUid) {
      activeSession.sendNetworkMessageToUid(targetUid, name, { __brkDir: 's2c', args: encoded });
    } else {
      activeSession.sendNetworkMessage?.(name, { __brkDir: 's2c', targetUid, args: encoded });
    }
  });
  Network.ToClient = Network.toClient;

  Network.toAll = bindMethod(Network, (nameArg: any, ...args: any[]) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return;
    checkApiScope('Network.toAll', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const encoded = encodeNetArgs(args, netCodecDeps);
    const decoded = decodeNetArgs(encoded, netCodecDeps);
    const listeners = activeSession.scopedNetworkListeners?.client?.[name] || [];
    const legacyListeners = (activeSession.networkListeners[name] || []).filter(
      (cb: any) => getCallbackScope(cb) !== 'server'
    );
    listeners.slice().forEach(cb => callLuaCallback(cb, ...decoded));
    legacyListeners.slice().forEach(cb => callLuaCallback(cb, ...decoded, localPlayer.name));
    activeSession.sendNetworkMessage?.(name, { __brkDir: 's2c', args: encoded });
  });
  Network.ToAll = Network.toAll;

  Network.toOthers = bindMethod(Network, (nameArg: any, ...args: any[]) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return;
    checkApiScope('Network.toOthers', 'server');
    if (activeSession.isHostAuthority === false || activeSession.scriptExecutionScope === 'client') return;
    const encoded = encodeNetArgs(args, netCodecDeps);
    activeSession.sendNetworkMessage?.(name, { __brkDir: 's2c', args: encoded });
  });
  Network.ToOthers = Network.toOthers;

  Network.onClient = bindMethod(Network, (nameArg: any, callback: any) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name) || typeof callback !== 'function') return { disconnect: () => {}, Disconnect: () => {} };
    checkApiScope('Network.onClient', 'client');
    bindCallback(callback);
    const map = activeSession.scopedNetworkListeners!.client;
    if (!map[name]) map[name] = [];
    map[name].push(callback);
    const disconnect = () => {
      const idx = map[name]?.indexOf(callback) ?? -1;
      if (idx >= 0) map[name].splice(idx, 1);
    };
    return { disconnect, Disconnect: disconnect };
  });
  Network.OnClient = Network.onClient;

  Network.ask = bindMethod(Network, (nameArg: any, ...args: any[]) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return Promise.resolve(undefined);
    checkApiScope('Network.ask', 'client');
    const last = args[args.length - 1];
    const cb = typeof last === 'function' ? last : undefined;
    const callArgs = cb ? args.slice(0, -1) : args;
    if (cb) bindCallback(cb);

    const encoded = encodeNetArgs(callArgs, netCodecDeps);

    // On Host: invoke registered handler directly without WebRTC roundtrip
    if (activeSession.isHostAuthority !== false) {
      const decoded = decodeNetArgs(encoded, netCodecDeps);
      const prevPlr = activeSession._currentExecutingPlayer;
      activeSession._currentExecutingPlayer = localPlayer;
      let resVal: any = undefined;
      let replied = false;
      const sendReply = (val: any) => {
        if (replied) return;
        replied = true;
        resVal = val;
        if (cb) callLuaCallback(cb, val);
      };
      try {
        const directHandler = networkHandlers[name];
        if (typeof directHandler === 'function') {
          resVal = callLuaCallback(directHandler, localPlayer, ...decoded);
          if (resVal !== undefined && !replied) sendReply(resVal);
          else if (!replied && cb) callLuaCallback(cb, undefined);
        } else {
          const srvListeners = activeSession.scopedNetworkListeners?.server?.[name] || [];
          for (const listener of srvListeners.slice()) {
            const ret = callLuaCallback(listener, localPlayer, ...decoded, sendReply);
            if (ret !== undefined && !replied) {
              sendReply(ret);
              break;
            }
          }
          if (!replied && cb) callLuaCallback(cb, undefined);
        }
      } finally {
        activeSession._currentExecutingPlayer = prevPlr;
      }
      return Promise.resolve(resVal);
    }

    const reqId = `ask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    if (!activeSession.pendingAskRequests) activeSession.pendingAskRequests = new Map();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        activeSession.pendingAskRequests?.delete(reqId);
        resolve(undefined);
      }, 10000);
      activeSession.pendingAskRequests!.set(reqId, { cb, timer, resolve });
      activeSession.sendNetworkMessage?.('__brk.req', {
        id: reqId,
        channel: name,
        args: encoded
      });
    });
  });
  Network.Ask = Network.ask;

  Network.send = bindMethod(Network, (nameArg: any, ...args: any[]) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return;
    emitScopedWarningOnce(
      `${activeSession.scriptExecutionId || 'global'}::Network.send::${name}`,
      `[Scope] 'Network.send("${name}")' broadcasts and loops back locally; prefer Network.toServer / Network.toClient / Network.toAll.`,
      activeSession.scriptExecutionScope || 'client',
      activeSession.scriptExecutionName,
      (msg, src, sName) => pushDevConsoleLog(msg, 'warning', src, sName)
    );
    const encoded = encodeNetArgs(args, netCodecDeps);
    if (activeSession.sendNetworkMessage) {
      activeSession.sendNetworkMessage(name, { __brkLegacy: true, args: encoded });
    }
    const decoded = decodeNetArgs(encoded, netCodecDeps);
    const listeners = activeSession.networkListeners[name] || [];
    listeners.slice().forEach(cb => callLuaCallback(cb, ...decoded, localPlayer.name));
    if (activeSession.isHostAuthority === false) {
      const cliListeners = activeSession.scopedNetworkListeners?.client?.[name] || [];
      cliListeners.slice().forEach(cb => callLuaCallback(cb, ...decoded));
    } else {
      const srvListeners = activeSession.scopedNetworkListeners?.server?.[name] || [];
      const prevPlayer = activeSession._currentExecutingPlayer;
      activeSession._currentExecutingPlayer = localPlayer;
      try {
        srvListeners.slice().forEach(cb => callLuaCallback(cb, localPlayer, ...decoded));
      } finally {
        activeSession._currentExecutingPlayer = prevPlayer;
      }
      const cliListeners = activeSession.scopedNetworkListeners?.client?.[name] || [];
      cliListeners.slice().forEach(cb => callLuaCallback(cb, ...decoded));
    }
  });
  Network.Send = Network.send;

  Network.on = bindMethod(Network, (nameArg: any, callback: any) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name) || typeof callback !== 'function') return;
    bindCallback(callback);
    if (!activeSession.networkListeners[name]) {
      activeSession.networkListeners[name] = [];
    }
    activeSession.networkListeners[name].push(callback);
    networkHandlers[name] = callback;
  });
  Network.On = Network.on;
  Network.bind = Network.on;
  Network.Bind = Network.on;
  Network.listen = Network.on;
  Network.Listen = Network.on;

  Network.invoke = bindMethod(Network, (nameArg: any, ...args: any[]) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return undefined;
    const handler = networkHandlers[name];
    if (typeof handler === 'function') {
      const payload = args.map(a => luaToJs(a));
      return callLuaCallback(handler, ...payload);
    }
    return undefined;
  });
  Network.Invoke = Network.invoke;

  Network.handle = bindMethod(Network, (nameArg: any, handler: any) => {
    const name = String(nameArg ?? '');
    if (!guardNetChannel(name)) return;
    if (typeof handler === 'function') {
      bindCallback(handler);
      networkHandlers[name] = handler;
    }
  });
  Network.Handle = Network.handle;

  Network.getReplicationPolicy = bindMethod(Network, (apiName?: any) => {
    if (typeof apiName === 'string' && apiName.trim()) {
      return scriptReplicationService.getFunctionSpec(apiName.trim()) || null;
    }
    return scriptReplicationService.getLocalityBreakdown();
  });
  Network.GetReplicationPolicy = Network.getReplicationPolicy;

  // Debug implementation
  const formatDebugArg = (val: any): string => {
    if (val === null || val === undefined) return 'nil';
    if (typeof val === 'string') return val;
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);
    if (val._isVec3 || val._isColor || val._isEntity) return val.toString();
    try {
      return globalThis.JSON.stringify(luaToJs(val));
    } catch {
      return String(val);
    }
  };

  const Debug: any = {
    _id: 'DebugSystem'
  };

  Debug.log = bindMethod(Debug, (...args: any[]) => {
    logOutput(`[Log] ${args.map(formatDebugArg).join(' ')}`);
  });
  Debug.Log = Debug.log;

  Debug.warn = bindMethod(Debug, (...args: any[]) => {
    logOutput(`[Warn] ${args.map(formatDebugArg).join(' ')}`);
  });
  Debug.Warn = Debug.warn;

  Debug.error = bindMethod(Debug, (...args: any[]) => {
    logOutput(`[Error] ${args.map(formatDebugArg).join(' ')}`);
  });
  Debug.Error = Debug.error;

  Debug.getScopes = bindMethod(Debug, () => {
    const liveBlocks = activeSession.activeWrappedBlocks
      .map((w: any) => w?._raw as Block)
      .filter(Boolean);
    return scriptReplicationService.getDiagnostics(liveBlocks);
  });
  Debug.GetScopes = Debug.getScopes;

  // JSON implementation
  const JSONApi: any = {
    _id: 'JSONSystem'
  };

  JSONApi.encode = bindMethod(JSONApi, (val: any) => {
    return globalThis.JSON.stringify(luaToJs(val) ?? null);
  });
  JSONApi.Encode = JSONApi.encode;

  JSONApi.decode = bindMethod(JSONApi, (str: any) => {
    try {
      return globalThis.JSON.parse(String(str ?? 'null'));
    } catch {
      return null;
    }
  });
  JSONApi.Decode = JSONApi.decode;

  // InitialItems / Items implementation
  const isInitialItem = (b: Block) => {
    const p = (b.parentId || '').toLowerCase();
    return p === 'initialitems' || p === 'starterpack';
  };

  const InitialItems: any = {
    _id: 'InitialItemsSystem',
    get name() { return 'InitialItems'; },
    get Name() { return 'InitialItems'; },
    toString() { return '[InitialItems]'; }
  };

  InitialItems.getChildren = bindMethod(InitialItems, () => {
    const live = activeSession.activeWrappedBlocks.filter(w => !w._isDestroyed && w._raw && isInitialItem(w._raw) && w._raw.type !== 'Script' && w._raw.type !== 'Folder');
    if (live.length > 0) return live;
    const starterBlocks = blocks.filter(b => isInitialItem(b) && b.type !== 'Script' && b.type !== 'Folder');
    return starterBlocks.map(b => wrapEntity(b));
  });
  InitialItems.GetChildren = InitialItems.getChildren;

  InitialItems.getAll = InitialItems.getChildren;
  InitialItems.GetAll = InitialItems.getChildren;

  InitialItems.find = bindMethod(InitialItems, (nameArg: any) => {
    const query = String(nameArg ?? '').trim().toLowerCase();
    if (!query) return null;
    const liveMatch = activeSession.activeWrappedBlocks.find(w => !w._isDestroyed && w._raw && isInitialItem(w._raw) && (w._raw.id === query || (w._raw.name || '').toLowerCase() === query));
    if (liveMatch) return liveMatch;
    const found = blocks.find(b => isInitialItem(b) && (b.id === query || (b.name || '').toLowerCase() === query));
    return found ? wrapEntity(found) : null;
  });
  InitialItems.Find = InitialItems.find;
  InitialItems.findFirstChild = InitialItems.find;
  InitialItems.FindFirstChild = InitialItems.find;
  InitialItems.waitForChild = InitialItems.find;
  InitialItems.WaitForChild = InitialItems.find;
  InitialItems.get = InitialItems.find;
  InitialItems.Get = InitialItems.find;

  InitialItems.findAll = bindMethod(InitialItems, (nameArg: any) => {
    const query = String(nameArg ?? '').trim().toLowerCase();
    if (!query) return [];
    const liveMatches = activeSession.activeWrappedBlocks.filter(
      w => !w._isDestroyed && w._raw && isInitialItem(w._raw) && (w._raw.id === query || (w._raw.name || '').toLowerCase() === query)
    );
    if (liveMatches.length > 0) return liveMatches;
    const found = blocks.filter(b => isInitialItem(b) && (b.id === query || (b.name || '').toLowerCase() === query));
    return found.map(b => wrapEntity(b));
  });
  InitialItems.FindAll = InitialItems.findAll;

  InitialItems.findByTag = bindMethod(InitialItems, (tagArg: any) => {
    const tag = String(tagArg ?? '').trim().toLowerCase();
    if (!tag) return [];
    return activeSession.activeWrappedBlocks.filter(w => {
      if (w._isDestroyed || !w._raw || !isInitialItem(w._raw)) return false;
      const tags: string[] = Array.isArray((w._raw as any).tags) ? (w._raw as any).tags : [];
      return tags.map(t => String(t).toLowerCase()).includes(tag);
    });
  });
  InitialItems.FindByTag = InitialItems.findByTag;

  InitialItems.give = bindMethod(InitialItems, (playerOrTool: any, toolArg?: any) => {
    const targetPlayer = toolArg ? playerOrTool : localPlayer;
    const targetTool = toolArg || playerOrTool;
    return targetPlayer?.giveTool?.(targetTool);
  });
  InitialItems.Give = InitialItems.give;

  InitialItems.cloneItem = bindMethod(InitialItems, (nameOrEntity: any) => {
    const item = typeof nameOrEntity === 'string' ? InitialItems.find(nameOrEntity) : nameOrEntity;
    return item?.clone?.() || null;
  });
  InitialItems.CloneItem = InitialItems.cloneItem;

  const Gui = createGuiApi();

  // Extended scripting surface: Brickla additions to World / Player / Gui / Sound / Network ...
  const extCtx: any = {
    blocks,
    updateBlocks,
    logOutput,
    World,
    Players: Player,
    localPlayer,
    localChar,
    Camera,
    Lighting,
    Sound,
    Debris,
    Teams,
    Network,
    Input,
    Gui,
    InitialItems,
    wrapEntity,
    currentEntity: null,
    createCharacterModel
  };
  const extendedGlobals = installExtendedApi(extCtx);
  extSpawn = extendedGlobals.spawn;

  // Wrap initial blocks AFTER all systems (World, InitialItems, extendEntity CTX, extSpawn) are initialized
  blocks.forEach(b => wrapEntity(b));

  // Current entity context (for scripts attached to a block)
  const targetBlock = currentBlock
    ? (currentBlock.type === 'Script' && currentBlock.parentId
        ? (activeSession.wrappedBlocksMap.get(currentBlock.parentId)?._raw || blocks.find(b => b.id === currentBlock.parentId) || currentBlock)
        : currentBlock)
    : undefined;
  const currentEntity = targetBlock ? wrapEntity(targetBlock) : (currentBlock ? wrapEntity(currentBlock) : null);
  extCtx.currentEntity = currentEntity;
  const scriptEntity = currentBlock ? wrapEntity(currentBlock) : null;
  if (scriptEntity && currentEntity && scriptEntity !== currentEntity) {
    (scriptEntity as any).Parent = currentEntity;
    (scriptEntity as any).parent = currentEntity;
  }

  const Chat = createChatService({
    localPlayer,
    Players: Player,
    World,
    logOutput
  });
  activeSession.chatService = Chat;
  const say = createSayGlobal(Chat);
  const game = createGameGlobal({
    World,
    Workspace: World,
    Players: Player,
    Camera,
    Lighting,
    Sound,
    Debris,
    Teams,
    Tween,
    Input,
    Gui,
    Chat
  });

  const sessionGlobals = {
    ...extendedGlobals.globals,
    World,
    world: World,
    Player,
    Players: Player,
    Chat,
    chat: Chat,
    say,
    game,
    workspace: World,
    Workspace: World,
    Enum: {
      ChatColor: Chat.ChatColor
    },
    Camera,
    Lighting,
    Sound,
    Debris,
    Teams,
    Tween,
    Input,
    Gui,
    vec3,
    color,
    Network,
    Debug,
    JSON: JSONApi,
    InitialItems,
    delay,
    wait: delay,
    spawn,
    setTimeout: setTimeoutFn,
    setInterval: setIntervalFn,
    clearTimeout: clearTimeoutFn,
    clearInterval: clearIntervalFn
  };

  activeSession._cachedSessionApi = {
    globals: sessionGlobals,
    wrapEntity
  };

  return {
    ...sessionGlobals,
    entity: currentEntity,
    tool: currentEntity,
    script: scriptEntity
  };
};

export { dispatchChatMessage, createChatService, createSayGlobal, createGameGlobal };

