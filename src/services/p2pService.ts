import { isMovementPlausible, createRateLimiter, logAntiCheatEvent } from '../api/antiCheat';
import { Avatar, Block } from '../types';
import { filterBadWordsSync } from './filterService';
import { classifyScriptExecution } from '../api/GameApiBridge';
import { isLocalOnlyBlock } from '../runtime/blockReplication';
import { isValidUrl } from '../utils';
import { getGameServerWsUrl } from '../config/appConfig';

export interface TransportConn {
  open: boolean;
  send: (data: any) => void;
  close: () => void;
  peer?: string;
}

function sanitizePeerToolVisual(raw: any): any {
  if (!raw || typeof raw !== 'object') return null;
  const safeHandleUrl = typeof raw.handleModelUrl === 'string' && isValidUrl(raw.handleModelUrl) ? raw.handleModelUrl : undefined;
  return {
    id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : String(raw.id || '').slice(0, 64),
    name: typeof raw.name === 'string' ? raw.name.slice(0, 64) : 'Tool',
    shape: typeof raw.shape === 'string' ? raw.shape.slice(0, 24) : 'cube',
    color: typeof raw.color === 'string' && raw.color.length <= 32 ? raw.color : '#888888',
    scale: Array.isArray(raw.scale) && raw.scale.length === 3
      ? [Number(raw.scale[0]) || 1, Number(raw.scale[1]) || 1, Number(raw.scale[2]) || 1]
      : undefined,
    grip: raw.grip,
    handleModelUrl: safeHandleUrl,
    has3DModel: Boolean(raw.has3DModel)
  };
}

function sanitizePeerAvatar(raw: any): Avatar {
  const defaultAvatar: Avatar = {
    headColor: '#e0e0e0',
    torsoColor: '#1b75bc',
    legsColor: '#2f9e44',
  };
  if (!raw || typeof raw !== 'object') return defaultAvatar;
  const cleanStr = (v: any, maxLen = 40) => (typeof v === 'string' && v.trim() ? v.slice(0, maxLen) : undefined);
  const cleanUrl = (v: any) => (typeof v === 'string' && isValidUrl(v) ? v.slice(0, 500) : undefined);
  const cleanAssetRef = (v: any) => {
    if (typeof v !== 'string') return undefined;
    const s = v.trim();
    if (!s || s.includes('://') || s.startsWith('data:')) return undefined;
    return s.slice(0, 64);
  };
  return {
    headColor: cleanStr(raw.headColor, 20) || defaultAvatar.headColor,
    torsoColor: cleanStr(raw.torsoColor, 20) || defaultAvatar.torsoColor,
    leftArmColor: cleanStr(raw.leftArmColor, 20),
    rightArmColor: cleanStr(raw.rightArmColor, 20),
    leftLegColor: cleanStr(raw.leftLegColor, 20),
    rightLegColor: cleanStr(raw.rightLegColor, 20),
    legsColor: cleanStr(raw.legsColor, 20) || defaultAvatar.legsColor,
    hat: cleanAssetRef(raw.hat),
    hatId: cleanAssetRef(raw.hatId),
    wornHats: Array.isArray(raw.wornHats)
      ? raw.wornHats.filter((x: any) => typeof x === 'string' && !x.includes('://') && !x.startsWith('data:')).slice(0, 3)
      : undefined,
    shirt: cleanAssetRef(raw.shirt),
    shirtId: cleanAssetRef(raw.shirtId),
    tshirt: cleanAssetRef(raw.tshirt),
    tshirtId: cleanAssetRef(raw.tshirtId),
    shirtV2: cleanAssetRef(raw.shirtV2),
    shirtV2Id: cleanAssetRef(raw.shirtV2Id),
    face: cleanAssetRef(raw.face),
    faceId: cleanAssetRef(raw.faceId),
    shirtUrl: cleanUrl(raw.shirtUrl),
    tshirtUrl: cleanUrl(raw.tshirtUrl),
    shirtV2Url: cleanUrl(raw.shirtV2Url),
    faceUrl: cleanUrl(raw.faceUrl)
  };
}

export interface GameServerPlayer {
  uid: string;
  displayName: string;
  avatar?: Avatar;
}

export interface RemotePlayerState {
  uid: string;
  displayName: string;
  avatar: Avatar;
  x: number;
  y: number;
  z: number;
  rotY: number;
  anim: 'idle' | 'walk' | 'jump' | 'sit';
  role?: 'co' | 'dev' | 'mod' | 'user' | null;
  isAdmin?: boolean;
  health?: number;
  maxHealth?: number;
  walkSpeed?: number;
  scale?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  teamName?: string | null;
  teamColor?: string;
  leaderstats?: Record<string, string | number>;
  equippedTool?: Block | null;
  equippedToolVisual?: Partial<Block> | null;
  lastToolSwing?: number;
  forceField?: boolean;
  receivedAt?: number;
}

export interface P2PMessage {
  type:
    | 'INIT'
    | 'JOIN_ROOM'
    | 'PLAYER_INPUT'
    | 'POS'
    | 'POS_CORRECTION'
    | 'BLOCK'
    | 'BLOCK_PATCH'
    | 'BLOCK_XFORM'
    | 'PLAYER_STATE_PATCH'
    | 'CHAT'
    | 'PLAYER_JOIN'
    | 'PLAYER_LEAVE'
    | 'PLAYERS_SYNC'
    | 'PLAYER_ROLE_SYNC'
    | 'REQUEST_PLAYER_INFO'
    | 'HEARTBEAT'
    | 'NET_MSG'
    | 'PHYSICS_SYNC'
    | 'PHYSICS_IMPULSE'
    | 'SESSION_CONFLICT'
    | 'SERVER_FULL'
    | 'ERROR'
    | 'KICK'
    | 'ADMIN_COMMAND'
    | 'DEV_CONSOLE_LOG'
    | 'CLIENT_COMMAND'
    | 'REQUEST_BLOCK'
    | 'REQUEST_MAP_SEED'
    | 'MAP_SEED'
    | 'SCRIPT_SYNC'
    | 'SCRIPT_STATS';
  senderUid: string;
  payload: any;
  seq?: number;
}

const INTERNAL_P2P_STRIP_KEYS = new Set([
  '_raw',
  '_physicsBody',
  '_events',
  '_notifyChanged',
  '_isDestroyed',
  '_isEntity',
  '_isVec3',
  '_isColor',
  '_isRemotePlayer',
  '_isRaycastResult',
  '_isSignal',
  '_virtualParent',
  '_localOnly',
  '_mesh',
  '_group',
  '_touchCacheDirty'
]);

export const sanitizeForP2P = (obj: any, depth = 0, seen?: WeakSet<object>): any => {
  if (depth > 12) return undefined;
  if (obj === null || obj === undefined) return obj === undefined ? null : obj;
  if (typeof obj !== 'object') {
    return typeof obj === 'function' ? undefined : obj;
  }
  if (obj instanceof Date) return obj.toISOString();
  const tracker = seen || new WeakSet<object>();
  if (tracker.has(obj)) return undefined;
  tracker.add(obj);
  try {
    if (Array.isArray(obj)) {
      return obj.map(item => {
        const s = sanitizeForP2P(item, depth + 1, tracker);
        return s === undefined ? null : s;
      });
    }
    const cloned: any = {};
    for (const key of Object.keys(obj)) {
      if (INTERNAL_P2P_STRIP_KEYS.has(key)) continue;
      const val = obj[key];
      if (typeof val === 'function') continue;
      const sanitized = sanitizeForP2P(val, depth + 1, tracker);
      if (sanitized !== undefined) {
        cloned[key] = sanitized;
      }
    }
    return cloned;
  } finally {
    tracker.delete(obj);
  }
};

export const stripServerScriptSources = (block: Block, allBlocks: Block[]): Block => {
  if (!block || (block.type !== 'Script' && !block.source)) return block;
  try {
    const { scope } = classifyScriptExecution(block, allBlocks, block.source || '');
    if (scope === 'server' && block.source) {
      return { ...block, source: '', hasServerScript: true };
    }
  } catch {
    // Keep original if classification fails unexpectedly
  }
  return block;
};

const SERVER_ONLY_NET_MSGS = new Set([
  'REMOTE_PLAYER_ACTION',
  'GUI_SYNC',
  'SOUND_SYNC',
  'SYNC_LIGHTING',
  'SYNC_TEAMS_LIST',
  'SYNC_LEADERSTATS',
  'SYNC_TEAM',
  'SEAT_STATE',
  'EXPLOSION_FX',
  'CAMERA_FX'
]);

const isClientBlockedNetMsg = (msgName: string): boolean => {
  if (SERVER_ONLY_NET_MSGS.has(msgName)) return true;
  if (msgName.startsWith('__brk.') && msgName !== '__brk.req') return true;
  return false;
};

const UNICAST_REMOTE_ACTIONS = new Set([
  'teleport',
  'respawn',
  'knockback',
  'kick',
  'travelTo',
  'giveTool',
  'clearTools',
  'removeTool'
]);

const isStaffRole = (role?: string | null, isAdmin?: boolean): boolean =>
  Boolean(isAdmin || role === 'co' || role === 'dev' || role === 'mod');

export class P2PManager {
  private ws: WebSocket | null = null;
  private connections: Map<string, TransportConn> = new Map();
  private stateConnections: Map<string, TransportConn> = new Map();
  private connToUid: WeakMap<object, string> = new WeakMap();
  private hostConn: TransportConn | null = null;
  public isHost: boolean = false;
  public isDedicatedServer: boolean = false;
  public hostUid: string | null = null;
  public serverId: string | null = null;
  public currentHostEpoch: number = 1;
  private consecutiveRejectedMoves: Map<string, number> = new Map();
  private lastTeleportTimeByUid: Map<string, number> = new Map();
  private expectedTeleports: Map<string, number> = new Map();
  private lastPosCorrectionAt: Map<string, number> = new Map();
  private corrSeqByUid: Map<string, number> = new Map();
  private respawnGraceUntilByUid: Map<string, number> = new Map();
  private lastAppliedCorrSeq: number = 0;
  private outSeq: number = 0;
  private lastPosSeqByUid: Map<string, number> = new Map();
  private lastPhysicsSeq: number = 0;
  private lastInfoRequestByUid: Map<string, number> = new Map();
  private notifiedJoinUids: Set<string> = new Set();
  private isDestroyed: boolean = false;
  private isTabHidden: boolean = false;
  private lastHostPacketAt: number = 0;
  private reconnectTimer: any = null;
  private reconnectAttempt: number = 0;
  private getMapSeedCallback?: () => { blocks?: Block[]; baseplate?: any; lighting?: any };
  private onServerIdResolvedCallback?: (serverId: string) => void;
  private dedicatedConnectOptions: {
    serverId?: string | null;
    gameId: string;
    maxPlayers?: number;
    wsUrl?: string;
    spawnPos?: { x: number; y: number; z: number };
    mapSeed?: { blocks?: Block[]; baseplate?: any; lighting?: any };
    getMapSeed?: () => { blocks?: Block[]; baseplate?: any; lighting?: any };
    onServerIdResolved?: (serverId: string) => void;
    suppressErrorCallback?: boolean;
  } | null = null;

  private clientCmdRateLimiter = createRateLimiter(120);
  private chatRateLimiter = createRateLimiter(3);
  private netMsgRateLimiter = createRateLimiter(60);
  private physicsImpulseRateLimiter = createRateLimiter(30);
  private infoReqRateLimiter = createRateLimiter(5);
  private blockReqRateLimiter = createRateLimiter(12);

  private sendToConn(conn: TransportConn | null, msg: P2PMessage) {
    if (conn && conn.open) {
      try {
        const isHotPath =
          msg.type === 'PLAYER_INPUT' ||
          msg.type === 'POS' ||
          msg.type === 'PHYSICS_SYNC' ||
          msg.type === 'BLOCK_XFORM' ||
          msg.type === 'HEARTBEAT';
        const out = isHotPath ? msg : sanitizeForP2P(msg);
        conn.send(out);
      } catch (err) {
        console.error('[WSS] Send serialization error:', err);
      }
    }
  }

  public sendToUid(uid: string, msg: P2PMessage) {
    if (!uid) return;
    if (this.isHost) {
      const targetConn = this.connections.get(uid) || null;
      this.sendToConn(targetConn, msg);
    } else if (uid === this.hostUid || this.isDedicatedServer) {
      this.sendToConn(this.hostConn, msg);
    }
  }

  public broadcast(msg: P2PMessage, ignoreUid?: string, _opts?: { reliable?: boolean }) {
    try {
      const isHotPath =
        msg.type === 'PLAYER_INPUT' ||
        msg.type === 'POS' ||
        msg.type === 'PHYSICS_SYNC' ||
        msg.type === 'BLOCK_XFORM' ||
        msg.type === 'HEARTBEAT';
      const out = isHotPath ? msg : sanitizeForP2P(msg);
      this.connections.forEach((conn, uid) => {
        if (uid === ignoreUid) return;
        if (conn && conn.open) {
          try {
            conn.send(out);
          } catch (err) {
            console.error('[WSS] Broadcast conn error:', err);
          }
        }
      });
    } catch (err) {
      console.error('[WSS] Broadcast serialization error:', err);
    }
  }

  public gameId: string | null = null;
  private myUid: string;
  private myDisplayName: string;
  private myAvatar: Avatar;
  private myRole: 'co' | 'dev' | 'mod' | 'user' | null = null;
  private myIsAdmin: boolean = false;
  private myIsGuest: boolean = false;
  private clientPingInterval: any = null;
  private playersLastSeen: Map<string, number> = new Map();
  private lastSentPosMeta: {
    health?: number;
    maxHealth?: number;
    walkSpeed?: number;
    scale?: number;
    teamName?: string | null;
    teamColor?: string;
    leaderstatsJson?: string;
    equippedToolId?: string | null;
    lastToolSwing?: number;
    lastFullSyncAt?: number;
  } = {};

  // Callbacks
  public onRemotePlayersChange?: (players: Map<string, RemotePlayerState>) => void;
  public onInitialPlayers?: (players: RemotePlayerState[], hostUid: string) => void;
  public onPlayerJoin?: (player: RemotePlayerState) => void;
  public onPlayerLeave?: (uid: string, player?: RemotePlayerState) => void;
  public onInitialBlocks?: (blocks: Block[]) => void;
  public onBlockUpdate?: (action: 'add' | 'update' | 'delete', block: Block) => void;
  public onBlockPatch?: (patch: { id: string; rev: number; set?: Partial<Block>; deleted?: boolean; full?: Block }) => void;
  public onBlockXform?: (entries: Array<{ id: string; x: number; y: number; z: number; rx?: number; ry?: number; rz?: number }>) => void;
  public onPlayerStatePatch?: (patch: { uid: string; rev: number; patch: any }) => void;
  public onChatMessage?: (sender: string, text: string, senderUid?: string, extra?: { isSystem?: boolean; color?: string; sender?: string }) => void;
  public onHostMigrated?: (newPeerId: string, isMeHostNow: boolean) => void;
  public onNetworkMessage?: (senderName: string, name: string, data: any, senderUid?: string) => void;
  public onPhysicsSync?: (states: any[]) => void;
  public onPhysicsImpulse?: (blockId: string, impulse: { x: number; y: number; z: number }, point?: { x: number; y: number; z: number }) => void;
  public onPositionCorrection?: (pos: { x: number; y: number; z: number; vx?: number; vy?: number; vz?: number }) => void;
  public onDisconnected?: (reason?: string) => void;
  public onConnectionError?: (reason: string, code?: string) => void;
  public onSessionConflict?: (reason?: string) => void;
  public onKicked?: (reason?: string) => void;
  public onAdminCommand?: (cmd: string, data: any) => void;
  public onClientCommand?: (senderUid: string, cmd: string, payload: any) => void;
  public getInitialGameState?: () => any;
  public getHostPlayerPos?: () => { x: number; y: number; z: number } | null;
  public onInitialGameState?: (state: any) => void;
  public getLiveBlocks?: () => Block[];
  public getBlockPhysicsPosition?: (blockId: string) => { x: number; y: number; z: number } | null;
  public getBlockRev?: (id: string) => number;
  public getReplicationDigest?: () => { blockCount: number; blockHash: string; patchedRevs: Array<[string, number]> };
  public onBlocksDigest?: (digest: { blockCount?: number; blockHash?: string; patchedRevs?: Array<[string, number]> }) => void;
  public onScriptSync?: (payload: any, senderUid: string) => void;
  public onScriptStats?: (stats: any[]) => void;
  public onDevConsoleLog?: (entry: {
    message: string;
    type?: 'output' | 'info' | 'warning' | 'error';
    source?: 'server' | 'client';
    scriptName?: string;
  }) => void;

  public getMyUid(): string {
    return this.myUid;
  }

  public getMyDisplayName(): string {
    return this.myDisplayName;
  }

  public expectTeleport(uid: string, pos?: { x: number; y: number; z: number }, windowMs: number = 1000) {
    if (!uid) return;
    const now = Date.now();
    this.expectedTeleports.set(uid, now + Math.max(200, windowMs));
    this.consecutiveRejectedMoves.delete(uid);
    if (pos && isFinite(pos.x) && isFinite(pos.y) && isFinite(pos.z)) {
      this.playerPosHistory.set(uid, { x: pos.x, y: pos.y, z: pos.z, t: now });
    }
  }

  public setRespawnGrace(uid: string, windowMs: number = 2000) {
    if (!uid) return;
    this.respawnGraceUntilByUid.set(uid, Date.now() + Math.max(200, windowMs));
  }

  public getRespawnGraceUntil(uid: string): number {
    return this.respawnGraceUntilByUid.get(uid) || 0;
  }

  public remotePlayers: Map<string, RemotePlayerState> = new Map();
  public currentBlocks: Block[] = [];
  private playerPosHistory: Map<string, { x: number; y: number; z: number; t: number }> = new Map();

  constructor(myUid: string, myDisplayName: string, myAvatar: Avatar, myRole?: any, myIsAdmin?: boolean, myIsGuest?: boolean) {
    this.myUid = myUid;
    this.myDisplayName = myDisplayName;
    this.myAvatar = myAvatar;
    this.myRole = myRole || null;
    this.myIsAdmin = !!myIsAdmin;
    this.myIsGuest = Boolean(myIsGuest || myUid.startsWith('guest_'));
  }

  public setTabHidden(hidden: boolean) {
    this.isTabHidden = hidden;
    if (!hidden) {
      this.lastHostPacketAt = Date.now();
      if (!this.isHost && this.hostConn?.open) {
        this.sendToConn(this.hostConn, {
          type: 'HEARTBEAT',
          senderUid: this.myUid,
          payload: { t: Date.now() }
        });
      }
    }
  }

  private clearClientIntervals() {
    if (this.clientPingInterval) {
      clearInterval(this.clientPingInterval);
      this.clientPingInterval = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private stripNullsPayload(val: any): any {
    if (val === null || val === undefined) return undefined;
    if (Array.isArray(val)) return val.map(v => (v === null || v === undefined ? 0 : this.stripNullsPayload(v)));
    if (typeof val === 'object') {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(val)) {
        if (v !== null && v !== undefined) {
          const cleaned = this.stripNullsPayload(v);
          if (cleaned !== undefined) out[k] = cleaned;
        }
      }
      return out;
    }
    return val;
  }

  /**
   * Connect directly to the authoritative C++ Linux server over Secure WebSocket (wss://gameserver.brickla.top).
   */
  public async connectDedicatedServer(
    options: {
      serverId?: string | null;
      gameId: string;
      maxPlayers?: number;
      wsUrl?: string;
      spawnPos?: { x: number; y: number; z: number };
      mapSeed?: { blocks?: Block[]; baseplate?: any; lighting?: any };
      getMapSeed?: () => { blocks?: Block[]; baseplate?: any; lighting?: any };
      onServerIdResolved?: (serverId: string) => void;
      suppressErrorCallback?: boolean;
    },
    isReconnectAttempt: boolean = false
  ): Promise<boolean> {
    this.isHost = false;
    this.isDedicatedServer = true;
    this.isDestroyed = false;
    this.hostUid = '__dedicated_server__';
    this.dedicatedConnectOptions = options;
    this.getMapSeedCallback = options.getMapSeed;
    this.onServerIdResolvedCallback = options.onServerIdResolved;
    if (!isReconnectAttempt) {
      this.reconnectAttempt = 0;
      this.serverId = options.serverId || 'auto';
    } else if (!this.serverId) {
      this.serverId = options.serverId || 'auto';
    }
    this.gameId = options.gameId;
    this.clearClientIntervals();
    this.lastPosSeqByUid.clear();
    this.notifiedJoinUids.clear();
    this.lastPhysicsSeq = 0;
    this.lastAppliedCorrSeq = 0;
    this.lastHostPacketAt = 0;

    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }

    const WsCtor = (globalThis as any).WebSocket as typeof WebSocket | undefined;
    if (!WsCtor) {
      if (!options.suppressErrorCallback && !isReconnectAttempt) {
        this.onConnectionError?.('WebSocket not supported in environment', 'network');
      }
      return false;
    }

    const endpoint = options.wsUrl || getGameServerWsUrl();

    return new Promise((resolve) => {
      let settled = false;
      let rejectedReasonHandled = false;
      let connectTimeout: any = null;

      const finishClientInit = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (connectTimeout) {
          clearTimeout(connectTimeout);
          connectTimeout = null;
        }
        resolve(ok);
      };

      const scheduleAutoReconnect = () => {
        if (this.isDestroyed || rejectedReasonHandled || !this.dedicatedConnectOptions) return;
        if (this.reconnectAttempt >= 3) {
          this.onDisconnected?.('You have lost the connection to the game');
          return;
        }
        this.reconnectAttempt += 1;
        const delayMs = 1500 * this.reconnectAttempt;
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (this.isDestroyed || rejectedReasonHandled || !this.dedicatedConnectOptions) return;
          void this.connectDedicatedServer(
            {
              ...this.dedicatedConnectOptions,
              serverId: this.serverId || this.dedicatedConnectOptions.serverId || 'auto',
              suppressErrorCallback: true
            },
            true
          ).then((ok) => {
            if (!ok && !this.isDestroyed && !rejectedReasonHandled) {
              scheduleAutoReconnect();
            }
          });
        }, delayMs);
      };

      try {
        const ws = new WsCtor(endpoint);
        this.ws = ws;

        const wsConn: TransportConn = {
          get open() {
            return ws.readyState === 1;
          },
          send: (data: any) => {
            if (ws.readyState === 1) {
              ws.send(typeof data === 'string' ? data : JSON.stringify(data));
            }
          },
          close: () => {
            try { ws.close(); } catch {}
          }
        };
        this.hostConn = wsConn;

        connectTimeout = setTimeout(() => {
          if (!settled) {
            try { ws.close(); } catch {}
            if (!options.suppressErrorCallback && !isReconnectAttempt && !rejectedReasonHandled) {
              this.onConnectionError?.(`Timeout ao aguardar resposta do servidor (${endpoint})`, 'network');
            }
            finishClientInit(false);
          }
        }, 15000);

        const handleOpen = () => {
          if (this.isDestroyed) return;
          this.lastHostPacketAt = Date.now();
          this.sendToConn(wsConn, {
            type: 'JOIN_ROOM',
            senderUid: this.myUid,
            payload: this.stripNullsPayload({
              uid: this.myUid,
              displayName: this.myDisplayName || 'Player',
              avatar: this.myAvatar,
              role: this.myRole || 'user',
              isAdmin: Boolean(this.myIsAdmin),
              isGuest: Boolean(this.myIsGuest),
              serverId: this.serverId || options.serverId || 'auto',
              gameId: options.gameId,
              maxPlayers: options.maxPlayers || 6,
              spawnPos: options.spawnPos,
              ...(options.mapSeed ? { mapSeed: options.mapSeed } : {})
            })
          });

          if (this.clientPingInterval) clearInterval(this.clientPingInterval);
          this.clientPingInterval = setInterval(() => {
            if (wsConn.open && !this.isDestroyed) {
              this.sendToConn(wsConn, {
                type: 'HEARTBEAT',
                senderUid: this.myUid,
                payload: { t: Date.now() }
              });
            }
          }, 5000);
        };

        const handleMessage = (ev: { data: any }) => {
          if (this.isDestroyed) return;
          let parsed: P2PMessage | null = null;
          try {
            parsed = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
          } catch {
            return;
          }
          if (!parsed) return;
          if (parsed.type === 'SERVER_FULL' || parsed.type === 'SESSION_CONFLICT' || parsed.type === 'KICK' || parsed.type === 'ERROR') {
            rejectedReasonHandled = true;
          }
          this.handleClientDataMessage(parsed, finishClientInit);
        };

        const handleClose = (ev?: any) => {
          if (this.clientPingInterval) {
            clearInterval(this.clientPingInterval);
            this.clientPingInterval = null;
          }
          if (this.ws === ws) this.ws = null;
          if (this.hostConn === wsConn) this.hostConn = null;
          if (!settled) {
            if (!options.suppressErrorCallback && !isReconnectAttempt && !rejectedReasonHandled && !this.isDestroyed) {
              const closeInfo = ev?.reason || (typeof ev?.code === 'number' ? `código ${ev.code}` : 'conexão encerrada');
              this.onConnectionError?.(`Servidor encerrou a conexão antes do início (${closeInfo})`, 'network');
            }
            finishClientInit(false);
          } else if (!this.isDestroyed && !rejectedReasonHandled) {
            scheduleAutoReconnect();
          }
        };

        const handleError = () => {
          if (!settled && !options.suppressErrorCallback && !isReconnectAttempt && !rejectedReasonHandled) {
            rejectedReasonHandled = true;
            this.onConnectionError?.(`Falha no handshake WebSocket (${endpoint})`, 'network');
          }
        };

        if (typeof (ws as any).addEventListener === 'function') {
          ws.addEventListener('open', handleOpen);
          ws.addEventListener('message', handleMessage);
          ws.addEventListener('close', handleClose);
          ws.addEventListener('error', handleError);
        } else {
          ws.onopen = handleOpen;
          ws.onmessage = handleMessage;
          ws.onclose = handleClose;
          ws.onerror = handleError;
        }
      } catch (err: any) {
        if (!options.suppressErrorCallback && !isReconnectAttempt) {
          this.onConnectionError?.(err?.message || 'Error connecting to dedicated server', 'network');
        }
        finishClientInit(false);
      }
    });
  }

  public handleHostIncomingMessage(conn: TransportConn, verifiedUid: string, msg: P2PMessage) {
    const now = Date.now();
    this.playersLastSeen.set(verifiedUid, now);

    if (msg.type === 'HEARTBEAT' || msg.type === 'PLAYER_LEAVE') {
      return;
    }

    if (msg.type === 'REQUEST_PLAYER_INFO') {
      if (!this.infoReqRateLimiter(verifiedUid)) return;
      const targetUid = String(msg.payload?.targetUid || '').trim();
      if (!targetUid) return;
      const lastReq = this.lastInfoRequestByUid.get(`${verifiedUid}:${targetUid}`) || 0;
      if (now - lastReq < 1500) return;
      this.lastInfoRequestByUid.set(`${verifiedUid}:${targetUid}`, now);

      if (targetUid === this.myUid) {
        const lightPos = this.getHostPlayerPos ? this.getHostPlayerPos() : null;
        const hostPos = lightPos || { x: 0, y: 0.7, z: 0 };
        this.sendToConn(conn, {
          type: 'PLAYER_JOIN',
          senderUid: this.myUid,
          payload: {
            uid: this.myUid,
            displayName: this.myDisplayName,
            avatar: this.myAvatar,
            role: this.myRole,
            isAdmin: this.myIsAdmin,
            spawnPos: hostPos
          }
        });
      } else {
        const rp = this.remotePlayers.get(targetUid);
        if (rp) {
          this.sendToConn(conn, {
            type: 'PLAYER_JOIN',
            senderUid: targetUid,
            payload: {
              uid: rp.uid,
              displayName: rp.displayName,
              avatar: rp.avatar,
              role: rp.role || null,
              isAdmin: !!rp.isAdmin,
              spawnPos: { x: rp.x, y: rp.y, z: rp.z }
            }
          });
        }
      }
      return;
    }

    if (msg.type === 'POS') {
      if (verifiedUid === this.myUid) return;
      if (typeof msg.seq === 'number') {
        const prevSeq = this.lastPosSeqByUid.get(verifiedUid) || 0;
        if (msg.seq <= prevSeq) return;
        this.lastPosSeqByUid.set(verifiedUid, msg.seq);
      }

      const px = Number(msg.payload?.x);
      const py = Number(msg.payload?.y);
      const pz = Number(msg.payload?.z);
      const rotY = Number(msg.payload?.rotY) || 0;
      if (!isFinite(px) || !isFinite(py) || !isFinite(pz)) return;

      const prevPos = this.playerPosHistory.get(verifiedUid);
      const nextPos = { x: px, y: py, z: pz, t: now };
      const current = this.remotePlayers.get(verifiedUid);
      const authoritativeWalkSpeed = current?.walkSpeed || 16;

      const expectedUntil = this.expectedTeleports.get(verifiedUid) || 0;
      const hasExpectedTeleport = expectedUntil > now;
      let validTeleport = hasExpectedTeleport;
      if (!validTeleport && Boolean(msg.payload?.isTeleport)) {
        const lastTp = this.lastTeleportTimeByUid.get(verifiedUid) || 0;
        if (now - lastTp > 1500) {
          validTeleport = true;
          this.lastTeleportTimeByUid.set(verifiedUid, now);
        }
      }

      const plausible = prevPos
        ? isMovementPlausible(prevPos, nextPos, authoritativeWalkSpeed, validTeleport)
        : true;

      if (prevPos && !plausible) {
        const nextRejections = (this.consecutiveRejectedMoves.get(verifiedUid) || 0) + 1;
        if (nextRejections >= 5) {
          logAntiCheatEvent(`Resyncing position for ${verifiedUid} after ${nextRejections} consecutive rejections`);
          this.consecutiveRejectedMoves.delete(verifiedUid);
          this.playerPosHistory.set(verifiedUid, nextPos);
        } else {
          this.consecutiveRejectedMoves.set(verifiedUid, nextRejections);
          const lastCorr = this.lastPosCorrectionAt.get(verifiedUid) || 0;
          if (now - lastCorr >= 250) {
            this.lastPosCorrectionAt.set(verifiedUid, now);
            const corrSeq = (this.corrSeqByUid.get(verifiedUid) || 0) + 1;
            this.corrSeqByUid.set(verifiedUid, corrSeq);
            this.sendToUid(verifiedUid, {
              type: 'POS_CORRECTION',
              senderUid: this.myUid,
              payload: { x: prevPos.x, y: prevPos.y, z: prevPos.z, corrSeq }
            });
          }
          return;
        }
      }

      this.consecutiveRejectedMoves.delete(verifiedUid);
      this.playerPosHistory.set(verifiedUid, nextPos);

      const safePayload: any = {
        x: px,
        y: py,
        z: pz,
        rotY,
        anim: msg.payload?.anim || 'idle',
        vx: Number(msg.payload?.vx) || 0,
        vy: Number(msg.payload?.vy) || 0,
        vz: Number(msg.payload?.vz) || 0
      };

      if (current) {
        current.x = px;
        current.y = py;
        current.z = pz;
        current.rotY = rotY;
        current.vx = safePayload.vx;
        current.vy = safePayload.vy;
        current.vz = safePayload.vz;
        current.receivedAt = now;

        let structuralChange = false;
        if (msg.payload?.anim !== undefined && current.anim !== msg.payload.anim) {
          current.anim = msg.payload.anim;
          structuralChange = true;
        }
        if (msg.payload?.equippedTool !== undefined) {
          const incomingVisual = msg.payload.equippedTool ? sanitizePeerToolVisual(msg.payload.equippedTool) : null;
          const prevToolId = current.equippedToolVisual?.id ?? current.equippedTool?.id ?? null;
          const nextToolId = incomingVisual?.id ?? null;
          current.equippedToolVisual = incomingVisual;
          safePayload.equippedTool = current.equippedTool ? sanitizePeerToolVisual(current.equippedTool) : incomingVisual;
          if (prevToolId !== nextToolId) structuralChange = true;
        }
        if (msg.payload?.lastToolSwing !== undefined) {
          current.lastToolSwing = msg.payload.lastToolSwing;
          safePayload.lastToolSwing = msg.payload.lastToolSwing;
        }

        if (structuralChange && this.onRemotePlayersChange) {
          this.onRemotePlayersChange(new Map(this.remotePlayers));
        }
      }

      this.broadcast(
        {
          type: 'POS',
          senderUid: verifiedUid,
          seq: msg.seq,
          payload: safePayload
        },
        verifiedUid
      );
      return;
    }

    if (msg.type === 'BLOCK' || msg.type === 'SCRIPT_SYNC') {
      return;
    }

    if (msg.type === 'CLIENT_COMMAND') {
      if (!this.clientCmdRateLimiter(verifiedUid)) return;
      this.onClientCommand?.(verifiedUid, msg.payload?.cmd, msg.payload);
      return;
    }

    if (msg.type === 'CHAT') {
      if (!this.chatRateLimiter(verifiedUid)) return;
      const rp = this.remotePlayers.get(verifiedUid);
      const verifiedSenderName = msg.payload?.isSystem ? (msg.payload?.sender || 'System') : (rp?.displayName || 'Player');
      if (verifiedUid.startsWith('guest_') && !msg.payload?.isSystem) return;
      const rawText = String(msg.payload?.text ?? '').trim().slice(0, 300);
      if (!rawText) return;
      const filteredText = filterBadWordsSync(rawText);
      const extra = {
        isSystem: Boolean(msg.payload?.isSystem),
        color: msg.payload?.color,
        sender: verifiedSenderName
      };
      this.onChatMessage?.(verifiedSenderName, filteredText, verifiedUid, extra);
      this.broadcast(
        {
          type: 'CHAT',
          senderUid: verifiedUid,
          payload: {
            sender: verifiedSenderName,
            text: filteredText,
            isSystem: extra.isSystem,
            color: extra.color
          }
        },
        verifiedUid
      );
      return;
    }

    if (msg.type === 'REQUEST_BLOCK') {
      if (!this.blockReqRateLimiter(verifiedUid)) return;
      const liveBlocks = this.getLiveBlocks ? this.getLiveBlocks() : this.currentBlocks;
      const byId = new Map<string, Block>();
      for (let i = 0; i < liveBlocks.length; i++) {
        const blk = liveBlocks[i];
        if (blk && blk.id && !isLocalOnlyBlock(blk)) {
          byId.set(blk.id, blk);
        }
      }

      const rawIds = Array.isArray(msg.payload?.ids) ? msg.payload.ids : [];
      const reqIds: string[] = [];
      for (let i = 0; i < rawIds.length && reqIds.length < 25; i++) {
        const s = typeof rawIds[i] === 'string' ? rawIds[i].trim() : '';
        if (s && !reqIds.includes(s)) reqIds.push(s);
      }

      for (let i = 0; i < reqIds.length; i++) {
        const bid = reqIds[i];
        const found = byId.get(bid);
        const curRev = Math.max(1, this.getBlockRev ? this.getBlockRev(bid) : 1);
        if (found) {
          this.sendToConn(conn, {
            type: 'BLOCK_PATCH',
            senderUid: this.myUid,
            payload: {
              id: bid,
              rev: curRev,
              full: stripServerScriptSources(found, liveBlocks)
            }
          });
        } else {
          this.sendToConn(conn, {
            type: 'BLOCK_PATCH',
            senderUid: this.myUid,
            payload: {
              id: bid,
              rev: curRev + 1,
              deleted: true
            }
          });
        }
      }

      if (Array.isArray(msg.payload?.knownIds)) {
        const knownSet = new Set<string>(
          msg.payload.knownIds.filter((x: any): x is string => typeof x === 'string')
        );
        let sentCount = 0;
        for (const [bid, blk] of byId.entries()) {
          if (sentCount >= 15) break;
          if (!knownSet.has(bid)) {
            const curRev = Math.max(1, this.getBlockRev ? this.getBlockRev(bid) : 1);
            this.sendToConn(conn, {
              type: 'BLOCK_PATCH',
              senderUid: this.myUid,
              payload: {
                id: bid,
                rev: curRev,
                full: stripServerScriptSources(blk, liveBlocks)
              }
            });
            sentCount++;
          }
        }
        for (const kid of knownSet) {
          if (sentCount >= 15) break;
          if (!byId.has(kid)) {
            const curRev = Math.max(1, this.getBlockRev ? this.getBlockRev(kid) : 1);
            this.sendToConn(conn, {
              type: 'BLOCK_PATCH',
              senderUid: this.myUid,
              payload: {
                id: kid,
                rev: curRev + 1,
                deleted: true
              }
            });
            sentCount++;
          }
        }
      }
      return;
    }

    if (msg.type === 'KICK') {
      logAntiCheatEvent(`Rejected unauthenticated remote KICK attempt from client ${verifiedUid}`);
      return;
    }

    if (msg.type === 'NET_MSG') {
      if (!this.netMsgRateLimiter(verifiedUid)) return;
      const msgName = String(msg.payload?.name || '');
      if (isClientBlockedNetMsg(msgName)) {
        logAntiCheatEvent(`Rejected privileged NET_MSG '${msgName}' from non-host client ${verifiedUid}`);
        return;
      }
      const verifiedSenderName = this.remotePlayers.get(verifiedUid)?.displayName || 'Player';
      this.onNetworkMessage?.(verifiedSenderName, msgName, msg.payload?.data, verifiedUid);
      if (msgName === '__brk.req' || msg.payload?.data?.__brkDir === 'c2s') {
        return;
      }
      this.broadcast(
        {
          type: 'NET_MSG',
          senderUid: verifiedUid,
          payload: {
            senderName: verifiedSenderName,
            name: msgName,
            data: msg.payload?.data
          }
        },
        verifiedUid
      );
      return;
    }

    if (msg.type === 'PHYSICS_IMPULSE') {
      if (!this.physicsImpulseRateLimiter(verifiedUid)) return;
      const blockId = String(msg.payload?.blockId || '');
      const imp = msg.payload?.impulse;
      if (!blockId || !imp) return;
      const ix = Number(imp.x);
      const iy = Number(imp.y);
      const iz = Number(imp.z);
      if (!isFinite(ix) || !isFinite(iy) || !isFinite(iz)) return;
      const mag = Math.hypot(ix, iy, iz);
      if (mag <= 0.0001 || mag > 500) return;
      if (this.getBlockPhysicsPosition) {
        const rp = this.remotePlayers.get(verifiedUid);
        const blockPos = this.getBlockPhysicsPosition(blockId);
        if (rp && blockPos) {
          const dist = Math.hypot(rp.x - blockPos.x, rp.y - blockPos.y, rp.z - blockPos.z);
          if (dist > 15) return;
        }
      }
      const clampedScale = mag > 25 ? 25 / mag : 1;
      const safeImpulse = {
        x: ix * clampedScale,
        y: iy * clampedScale,
        z: iz * clampedScale
      };
      this.onPhysicsImpulse?.(blockId, safeImpulse, msg.payload?.point);
      this.broadcast(
        {
          type: 'PHYSICS_IMPULSE',
          senderUid: verifiedUid,
          payload: { blockId, impulse: safeImpulse, point: msg.payload?.point }
        },
        verifiedUid
      );
    }
  }

  public handleClientDataMessage(msg: P2PMessage, finishClientInit: (ok: boolean) => void) {
    if (!msg) return;
    this.lastHostPacketAt = Date.now();

    if (msg.type === 'HEARTBEAT') {
      return;
    }

    if (msg.type === 'SERVER_FULL') {
      this.onConnectionError?.('server_full', 'server_full');
      this.destroy();
      finishClientInit(false);
      return;
    }

    if (msg.type === 'ERROR') {
      const code = msg.payload?.code || 'server_error';
      const reason = msg.payload?.message || msg.payload?.reason || 'Server error';
      this.onConnectionError?.(reason, code);
      this.destroy();
      finishClientInit(false);
      return;
    }

    if (msg.type === 'REQUEST_MAP_SEED') {
      if (this.hostConn?.open && !this.isDestroyed) {
        const rawSeed = this.getMapSeedCallback?.() || this.dedicatedConnectOptions?.mapSeed || { blocks: [] };
        this.sendToConn(this.hostConn, {
          type: 'MAP_SEED',
          senderUid: this.myUid,
          payload: this.stripNullsPayload(rawSeed)
        });
      }
      return;
    }

    if (msg.type === 'INIT') {
      const { players, blocks, hostUid: newHostUid, serverId: resolvedServerId, gameState } = msg.payload || {};
      this.reconnectAttempt = 0;
      if (newHostUid) {
        this.hostUid = newHostUid;
      }
      if (resolvedServerId && typeof resolvedServerId === 'string') {
        this.serverId = resolvedServerId;
        this.onServerIdResolvedCallback?.(resolvedServerId);
      }
      if (blocks) {
        this.currentBlocks = blocks;
      }
      const now = Date.now();
      const newMap = new Map<string, RemotePlayerState>();
      (Array.isArray(players) ? players : []).forEach((p: any) => {
        if (p && p.uid && p.uid !== this.myUid) {
          newMap.set(p.uid, {
            ...p,
            receivedAt: p.receivedAt ?? now
          });
        }
      });
      this.remotePlayers = newMap;
      this.notifiedJoinUids = new Set(Array.from(newMap.keys()));
      this.lastPosSeqByUid.clear();
      this.lastPhysicsSeq = 0;

      if (this.onInitialPlayers) {
        this.onInitialPlayers(Array.from(this.remotePlayers.values()), this.hostUid || '');
      }
      if (this.onRemotePlayersChange) {
        this.onRemotePlayersChange(new Map(this.remotePlayers));
      }
      if (blocks) {
        if (this.onInitialBlocks) {
          this.onInitialBlocks(blocks);
        } else if (this.onBlockUpdate) {
          blocks.forEach((b: Block) => this.onBlockUpdate!('add', b));
        }
      }

      const resolvedGameState = gameState || {
        teams: msg.payload?.teams,
        lighting: msg.payload?.lighting,
        guiState: msg.payload?.guiState,
        playerStates: msg.payload?.playerStates,
        physicsStates: msg.payload?.dynamicStates,
        seatStates: msg.payload?.seatStates,
        scriptStats: msg.payload?.scriptStats,
        baseplate: msg.payload?.baseplate,
        mySpawn: msg.payload?.mySpawn
      };
      if (resolvedGameState && this.onInitialGameState) {
        this.onInitialGameState(resolvedGameState);
      }
      finishClientInit(true);
      return;
    }

    if (msg.type === 'PLAYERS_SYNC') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      const activeUids = (msg.payload?.activeUids as string[]) || [];
      let changed = false;
      for (const uid of Array.from(this.remotePlayers.keys())) {
        if (!activeUids.includes(uid)) {
          const leaving = this.remotePlayers.get(uid);
          this.remotePlayers.delete(uid);
          this.notifiedJoinUids.delete(uid);
          this.onPlayerLeave?.(uid, leaving);
          changed = true;
        }
      }
      if (changed && this.onRemotePlayersChange) {
        this.onRemotePlayersChange(new Map(this.remotePlayers));
      }
      if (
        this.onBlocksDigest &&
        (msg.payload?.blockCount !== undefined ||
          msg.payload?.blockHash !== undefined ||
          Array.isArray(msg.payload?.patchedRevs))
      ) {
        this.onBlocksDigest({
          blockCount: msg.payload.blockCount,
          blockHash: msg.payload.blockHash,
          patchedRevs: msg.payload.patchedRevs
        });
      }
      return;
    }

    if (msg.type === 'PLAYER_ROLE_SYNC') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid && msg.senderUid !== msg.payload?.uid) return;
      const { uid, role, isAdmin, equippedToolVisual } = msg.payload || {};
      if (uid && this.remotePlayers.has(uid)) {
        const rp = this.remotePlayers.get(uid)!;
        if (role !== undefined) rp.role = role || null;
        if (isAdmin !== undefined) rp.isAdmin = !!isAdmin;
        if (equippedToolVisual !== undefined) {
          rp.equippedToolVisual = equippedToolVisual ? sanitizePeerToolVisual(equippedToolVisual) : null;
        }
        this.onRemotePlayersChange?.(new Map(this.remotePlayers));
      }
      return;
    }

    if (msg.type === 'PLAYER_JOIN') {
      const { uid, displayName, avatar, role, isAdmin, spawnPos, x, y, z, rotY, anim } = msg.payload || {};
      if (uid && uid !== this.myUid) {
        const spX = typeof spawnPos?.x === 'number' ? spawnPos.x : (typeof x === 'number' ? x : 0);
        const spY = typeof spawnPos?.y === 'number' ? spawnPos.y : (typeof y === 'number' ? y : 0.7);
        const spZ = typeof spawnPos?.z === 'number' ? spawnPos.z : (typeof z === 'number' ? z : 0);
        const existing = this.remotePlayers.get(uid);
        const rpObj: RemotePlayerState = {
          ...(existing || {}),
          uid,
          displayName: String(displayName || existing?.displayName || 'Player').slice(0, 32),
          avatar: avatar ? sanitizePeerAvatar(avatar) : (existing?.avatar || sanitizePeerAvatar(null)),
          x: existing?.x ?? spX,
          y: existing?.y ?? spY,
          z: existing?.z ?? spZ,
          rotY: existing?.rotY ?? (typeof rotY === 'number' ? rotY : 0),
          anim: existing?.anim ?? (anim || 'idle'),
          role: role || null,
          isAdmin: !!isAdmin,
          receivedAt: Date.now()
        };
        this.remotePlayers.set(uid, rpObj);
        if (!this.notifiedJoinUids.has(uid)) {
          this.notifiedJoinUids.add(uid);
          this.onPlayerJoin?.(rpObj);
        }
        this.onRemotePlayersChange?.(new Map(this.remotePlayers));
      }
      return;
    }

    if (msg.type === 'SESSION_CONFLICT') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      this.destroy();
      this.onSessionConflict?.(msg.payload?.message || msg.payload?.reason);
      finishClientInit(false);
      return;
    }

    if (msg.type === 'PLAYER_LEAVE') {
      const uid = msg.payload?.uid || msg.senderUid;
      if (uid) {
        const leaving = this.remotePlayers.get(uid);
        this.remotePlayers.delete(uid);
        this.lastPosSeqByUid.delete(uid);
        this.notifiedJoinUids.delete(uid);
        if (leaving && this.onPlayerLeave) {
          this.onPlayerLeave(uid, leaving);
        }
        this.onRemotePlayersChange?.(new Map(this.remotePlayers));
      }
      return;
    }

    if (msg.type === 'POS_CORRECTION') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      const corrSeq = typeof msg.payload?.corrSeq === 'number' ? msg.payload.corrSeq : undefined;
      if (corrSeq !== undefined) {
        if (corrSeq <= this.lastAppliedCorrSeq) return;
        this.lastAppliedCorrSeq = corrSeq;
      }
      if (this.onPositionCorrection && msg.payload) {
        this.onPositionCorrection({
          x: Number(msg.payload.x) || 0,
          y: Number(msg.payload.y) || 0.7,
          z: Number(msg.payload.z) || 0,
          vx: typeof msg.payload.vx === 'number' ? msg.payload.vx : undefined,
          vy: typeof msg.payload.vy === 'number' ? msg.payload.vy : undefined,
          vz: typeof msg.payload.vz === 'number' ? msg.payload.vz : undefined
        });
      }
      return;
    }

    if (msg.type === 'POS') {
      if (msg.senderUid === this.myUid) return;
      if (typeof msg.seq === 'number') {
        const prevSeq = this.lastPosSeqByUid.get(msg.senderUid) || 0;
        if (msg.seq <= prevSeq) return;
        this.lastPosSeqByUid.set(msg.senderUid, msg.seq);
      }
      const current = this.remotePlayers.get(msg.senderUid);
      const now = Date.now();
      if (current) {
        current.x = msg.payload.x;
        current.y = msg.payload.y;
        current.z = msg.payload.z;
        current.rotY = msg.payload.rotY;
        current.vx = msg.payload.vx;
        current.vy = msg.payload.vy;
        current.vz = msg.payload.vz;
        current.receivedAt = now;

        let structuralChange = false;
        if (msg.payload.anim !== undefined && current.anim !== msg.payload.anim) {
          current.anim = msg.payload.anim;
          structuralChange = true;
        }
        if (msg.payload.equippedTool !== undefined) {
          const incomingVisual = msg.payload.equippedTool ? sanitizePeerToolVisual(msg.payload.equippedTool) : null;
          const prevToolId = current.equippedToolVisual?.id ?? current.equippedTool?.id ?? null;
          const nextToolId = incomingVisual?.id ?? null;
          current.equippedToolVisual = incomingVisual;
          if (prevToolId !== nextToolId) structuralChange = true;
        }
        if (msg.payload.lastToolSwing !== undefined) {
          current.lastToolSwing = msg.payload.lastToolSwing;
        }

        if (structuralChange && this.onRemotePlayersChange) {
          this.onRemotePlayersChange(new Map(this.remotePlayers));
        }
      } else if (msg.payload?.displayName) {
        const discoveredRp: RemotePlayerState = {
          uid: msg.senderUid,
          displayName: String(msg.payload.displayName).slice(0, 32),
          avatar: sanitizePeerAvatar(msg.payload.avatar),
          x: msg.payload.x,
          y: msg.payload.y,
          z: msg.payload.z,
          rotY: msg.payload.rotY,
          anim: msg.payload.anim || 'idle',
          vx: msg.payload.vx,
          vy: msg.payload.vy,
          vz: msg.payload.vz,
          equippedToolVisual: msg.payload.equippedTool ? sanitizePeerToolVisual(msg.payload.equippedTool) : null,
          lastToolSwing: msg.payload.lastToolSwing,
          receivedAt: now
        };
        this.remotePlayers.set(msg.senderUid, discoveredRp);
        if (!this.notifiedJoinUids.has(msg.senderUid)) {
          this.notifiedJoinUids.add(msg.senderUid);
          this.onPlayerJoin?.(discoveredRp);
        }
        this.onRemotePlayersChange?.(new Map(this.remotePlayers));
      } else if (msg.senderUid && this.hostConn?.open) {
        const lastReq = this.lastInfoRequestByUid.get(msg.senderUid) || 0;
        if (now - lastReq > 2500) {
          this.lastInfoRequestByUid.set(msg.senderUid, now);
          this.sendToConn(this.hostConn, {
            type: 'REQUEST_PLAYER_INFO',
            senderUid: this.myUid,
            payload: { targetUid: msg.senderUid }
          });
        }
      }
      return;
    }

    if (msg.type === 'BLOCK') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      const { action, block } = msg.payload || {};
      if (!block) return;
      if (action === 'add') {
        this.currentBlocks = [...this.currentBlocks.filter(b => b.id !== block.id), block];
      } else if (action === 'update') {
        const exists = this.currentBlocks.some(b => b.id === block.id);
        this.currentBlocks = exists
          ? this.currentBlocks.map(b => (b.id === block.id ? block : b))
          : [...this.currentBlocks, block];
      } else if (action === 'delete') {
        this.currentBlocks = this.currentBlocks.filter(b => b.id !== block.id);
      }
      this.onBlockUpdate?.(action, block);
      return;
    }

    if (msg.type === 'BLOCK_PATCH') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      if (msg.payload && this.onBlockPatch) {
        this.onBlockPatch(msg.payload);
      }
      return;
    }

    if (msg.type === 'BLOCK_XFORM') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      const entries = Array.isArray(msg.payload) ? msg.payload : msg.payload?.entries;
      if (Array.isArray(entries) && this.onBlockXform) {
        this.onBlockXform(entries);
      }
      return;
    }

    if (msg.type === 'PLAYER_STATE_PATCH') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      if (msg.payload && this.onPlayerStatePatch) {
        this.onPlayerStatePatch(msg.payload);
      }
      return;
    }

    if (msg.type === 'SCRIPT_SYNC') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      if (msg.payload && this.onScriptSync) {
        this.onScriptSync(msg.payload, msg.senderUid);
      }
      return;
    }

    if (msg.type === 'SCRIPT_STATS') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      if (msg.payload && this.onScriptStats) {
        const stats = Array.isArray(msg.payload) ? msg.payload : msg.payload.stats;
        if (Array.isArray(stats)) this.onScriptStats(stats);
      }
      return;
    }

    if (msg.type === 'DEV_CONSOLE_LOG') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      if (msg.payload && this.onDevConsoleLog) {
        this.onDevConsoleLog({
          message: String(msg.payload.message ?? ''),
          type: msg.payload.type || 'output',
          source: msg.payload.source || 'server',
          scriptName: msg.payload.scriptName ? String(msg.payload.scriptName) : ''
        });
      }
      return;
    }

    if (msg.type === 'CHAT') {
      this.onChatMessage?.(msg.payload?.sender, msg.payload?.text, msg.senderUid, msg.payload);
      return;
    }

    if (msg.type === 'KICK') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      const targetUid = msg.payload?.targetUid;
      const targetName = (msg.payload?.targetName || '').toLowerCase();
      if (
        (targetUid && targetUid === this.myUid) ||
        (targetName && targetName === this.myDisplayName.toLowerCase()) ||
        (!targetUid && !targetName)
      ) {
        this.destroy();
        this.onKicked?.(msg.payload?.reason);
      }
      return;
    }

    if (msg.type === 'NET_MSG') {
      const msgName = String(msg.payload?.name || '');
      const data = msg.payload?.data;
      if ((SERVER_ONLY_NET_MSGS.has(msgName) || msgName.startsWith('__brk.')) && this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) {
        return;
      }
      if (msgName === 'REMOTE_PLAYER_ACTION' && data) {
        const targetUid = data.targetUid;
        const targetName = (data.targetName || '').toLowerCase();
        const rpMatch = targetUid
          ? this.remotePlayers.get(targetUid)
          : Array.from(this.remotePlayers.values()).find(
              p => (p.displayName || '').toLowerCase() === targetName
            );
        if (rpMatch) {
          if (data.action === 'setStat' && data.statName) {
            rpMatch.leaderstats = { ...(rpMatch.leaderstats || {}), [data.statName]: data.value };
            this.onRemotePlayersChange?.(new Map(this.remotePlayers));
          } else if (data.action === 'setTeam') {
            rpMatch.teamName = data.teamName ?? null;
            rpMatch.teamColor = data.teamColor;
            this.onRemotePlayersChange?.(new Map(this.remotePlayers));
          } else if (data.action === 'setSpeed') {
            rpMatch.walkSpeed = Math.max(0, Number(data.value ?? 16) || 16);
          } else if (data.action === 'setScale') {
            rpMatch.scale = Math.max(0.1, Math.min(5, Number(data.value ?? 1) || 1));
            this.onRemotePlayersChange?.(new Map(this.remotePlayers));
          }
        }
      }
      this.onNetworkMessage?.(msg.payload?.senderName, msgName, data, msg.senderUid);
      return;
    }

    if (msg.type === 'PHYSICS_SYNC') {
      if (!this.hostUid || msg.senderUid !== this.hostUid) return;
      if (typeof msg.seq === 'number') {
        if (msg.seq <= this.lastPhysicsSeq) return;
        this.lastPhysicsSeq = msg.seq;
      }
      const states = Array.isArray(msg.payload) ? msg.payload : msg.payload?.states;
      if (this.onPhysicsSync && Array.isArray(states)) {
        this.onPhysicsSync(states);
      }
      return;
    }

    if (msg.type === 'PHYSICS_IMPULSE') {
      if (this.hostUid && msg.senderUid && msg.senderUid !== this.hostUid) return;
      if (this.onPhysicsImpulse && msg.payload) {
        this.onPhysicsImpulse(msg.payload.blockId, msg.payload.impulse, msg.payload.point);
      }
    }
  }

  public sendPlayerInput(input: {
    moveX: number;
    moveZ: number;
    jump: boolean;
    rotY: number;
    anim: 'idle' | 'walk' | 'jump' | 'sit';
    x: number;
    y: number;
    z: number;
    vx?: number;
    vy?: number;
    vz?: number;
    lastToolSwing?: number;
  }) {
    if (this.isHost || !this.hostConn?.open || this.isDestroyed) return;
    const r3 = (n?: number) => (typeof n === 'number' && !isNaN(n) ? Math.round(n * 1000) / 1000 : 0);
    this.outSeq++;
    this.sendToConn(this.hostConn, {
      type: 'PLAYER_INPUT',
      senderUid: this.myUid,
      seq: this.outSeq,
      payload: {
        moveX: r3(input.moveX),
        moveZ: r3(input.moveZ),
        jump: Boolean(input.jump),
        rotY: r3(input.rotY),
        anim: input.anim,
        x: r3(input.x),
        y: r3(input.y),
        z: r3(input.z),
        vx: r3(input.vx),
        vy: r3(input.vy),
        vz: r3(input.vz),
        ...(input.lastToolSwing !== undefined ? { lastToolSwing: input.lastToolSwing } : {})
      }
    });
  }

  public sendPosition(
    x: number,
    y: number,
    z: number,
    rotY: number,
    anim: 'idle' | 'walk' | 'jump' | 'sit',
    vx?: number,
    vy?: number,
    vz?: number,
    extra?: {
      health?: number;
      maxHealth?: number;
      walkSpeed?: number;
      scale?: number;
      teamName?: string | null;
      teamColor?: string;
      leaderstats?: Record<string, string | number>;
      equippedTool?: Block | null;
      lastToolSwing?: number;
      isTeleport?: boolean;
    }
  ) {
    const r3 = (n?: number) => (typeof n === 'number' && !isNaN(n) ? Math.round(n * 1000) / 1000 : 0);
    const now = Date.now();
    const forceFull =
      Boolean(extra?.isTeleport) ||
      !this.lastSentPosMeta.lastFullSyncAt ||
      now - this.lastSentPosMeta.lastFullSyncAt > 3000;

    const payload: any = {
      x: r3(x),
      y: r3(y),
      z: r3(z),
      rotY: r3(rotY),
      anim,
      vx: r3(vx),
      vy: r3(vy),
      vz: r3(vz)
    };

    if (forceFull) {
      payload.displayName = this.myDisplayName;
      this.lastSentPosMeta.lastFullSyncAt = now;
    }
    if (extra?.isTeleport) {
      payload.isTeleport = true;
    }

    if (extra) {
      if (extra.health !== undefined && (forceFull || extra.health !== this.lastSentPosMeta.health)) {
        payload.health = extra.health;
        this.lastSentPosMeta.health = extra.health;
      }
      if (extra.equippedTool !== undefined) {
        const nextToolId = extra.equippedTool?.id || null;
        if (forceFull || nextToolId !== this.lastSentPosMeta.equippedToolId) {
          this.lastSentPosMeta.equippedToolId = nextToolId;
          if (extra.equippedTool) {
            const et = extra.equippedTool;
            payload.equippedTool = {
              id: et.id,
              name: et.name,
              shape: et.shape,
              color: et.color,
              scale: et.scale,
              grip: et.grip,
              handleModelUrl: (et as any).handleModelUrl,
              has3DModel: (et as any).has3DModel
            };
          } else {
            payload.equippedTool = null;
          }
        }
      }
      if (extra.lastToolSwing !== undefined && (forceFull || extra.lastToolSwing !== this.lastSentPosMeta.lastToolSwing)) {
        payload.lastToolSwing = extra.lastToolSwing;
        this.lastSentPosMeta.lastToolSwing = extra.lastToolSwing;
      }
    }

    this.outSeq++;
    const msg: P2PMessage = {
      type: 'POS',
      senderUid: this.myUid,
      seq: this.outSeq,
      payload
    };

    if (this.isHost) {
      this.broadcast(msg);
    } else {
      this.sendToConn(this.hostConn, msg);
    }
  }

  public sendNetworkMessageToUid(uid: string, name: string, data: any) {
    if (!uid) return;
    if (!this.isHost && isClientBlockedNetMsg(name)) return;
    if (this.isHost && name === 'REMOTE_PLAYER_ACTION' && data) {
      const act = String(data.action || '');
      if (act === 'teleport' || act === 'respawn' || act === 'travelTo') {
        const posUnits =
          data.position &&
          typeof data.position.x === 'number' &&
          typeof data.position.y === 'number' &&
          typeof data.position.z === 'number'
            ? { x: data.position.x * 0.2, y: data.position.y * 0.2, z: data.position.z * 0.2 }
            : undefined;
        this.expectTeleport(uid, posUnits, 1000);
        if (act === 'respawn') {
          this.setRespawnGrace(uid, 2000);
        }
      }
    }
    const msg: P2PMessage = {
      type: 'NET_MSG',
      senderUid: this.myUid,
      payload: { senderName: this.myDisplayName, name, data }
    };
    this.sendToUid(uid, msg);
  }

  public sendNetworkMessage(name: string, data: any) {
    if (!this.isHost && isClientBlockedNetMsg(name)) return;
    if (this.isHost && name === 'REMOTE_PLAYER_ACTION' && data?.targetUid) {
      const act = String(data.action || '');
      if (act === 'teleport' || act === 'respawn' || act === 'travelTo') {
        const posUnits =
          data.position &&
          typeof data.position.x === 'number' &&
          typeof data.position.y === 'number' &&
          typeof data.position.z === 'number'
            ? { x: data.position.x * 0.2, y: data.position.y * 0.2, z: data.position.z * 0.2 }
            : undefined;
        this.expectTeleport(String(data.targetUid), posUnits, 1000);
        if (act === 'respawn') {
          this.setRespawnGrace(String(data.targetUid), 2000);
        }
      }
    }
    const msg: P2PMessage = {
      type: 'NET_MSG',
      senderUid: this.myUid,
      payload: { senderName: this.myDisplayName, name, data }
    };

    if (this.isHost) {
      if (
        name === 'REMOTE_PLAYER_ACTION' &&
        data?.targetUid &&
        UNICAST_REMOTE_ACTIONS.has(String(data.action || ''))
      ) {
        this.sendToUid(String(data.targetUid), msg);
        return;
      }
      this.broadcast(msg);
    } else {
      this.sendToConn(this.hostConn, msg);
    }
  }

  public sendClientCommand(cmd: string, data?: any) {
    const msg: P2PMessage = {
      type: 'CLIENT_COMMAND',
      senderUid: this.myUid,
      payload: { cmd, ...(data || {}) }
    };

    if (this.isHost) {
      this.onClientCommand?.(this.myUid, cmd, msg.payload);
    } else {
      this.sendToConn(this.hostConn, msg);
    }
  }

  public sendBlockUpdate(action: 'add' | 'update' | 'delete', block: Block) {
    const safeBlock = stripServerScriptSources(block, this.currentBlocks);

    if (action === 'add') {
      this.currentBlocks = [...this.currentBlocks.filter(b => b.id !== block.id), block];
    } else if (action === 'update') {
      const exists = this.currentBlocks.some(b => b.id === block.id);
      this.currentBlocks = exists
        ? this.currentBlocks.map(b => (b.id === block.id ? block : b))
        : [...this.currentBlocks, block];
    } else if (action === 'delete') {
      this.currentBlocks = this.currentBlocks.filter(b => b.id !== block.id);
    }

    if (!this.isHost) return;

    this.broadcast({
      type: 'BLOCK',
      senderUid: this.myUid,
      payload: { action, block: safeBlock }
    });
  }

  public sendBlockPatch(patch: { id: string; rev: number; set?: Partial<Block>; deleted?: boolean; full?: Block }) {
    if (!this.isHost) return;
    const liveBlocks = this.getLiveBlocks ? this.getLiveBlocks() : this.currentBlocks;
    const safePatch = patch.full
      ? { ...patch, full: stripServerScriptSources(patch.full, liveBlocks) }
      : patch;
    this.broadcast({
      type: 'BLOCK_PATCH',
      senderUid: this.myUid,
      payload: safePatch
    });
  }

  public sendBlockXformBatch(
    entries: Array<{ id: string; x: number; y: number; z: number; rx?: number; ry?: number; rz?: number; rev?: number }>,
    reliable: boolean = false
  ) {
    if (!this.isHost || !entries.length) return;
    this.broadcast(
      {
        type: 'BLOCK_XFORM',
        senderUid: this.myUid,
        payload: { entries }
      },
      undefined,
      { reliable }
    );
  }

  public requestBlocks(ids: string[], knownIds?: string[]) {
    if (this.isHost || !this.hostConn || !this.hostConn.open) return;
    if ((!ids || ids.length === 0) && (!knownIds || knownIds.length === 0)) return;
    this.sendToConn(this.hostConn, {
      type: 'REQUEST_BLOCK',
      senderUid: this.myUid,
      payload: {
        ...(ids && ids.length > 0 ? { ids: ids.slice(0, 25) } : {}),
        ...(knownIds ? { knownIds } : {})
      }
    });
  }

  public sendPlayerStatePatch(patch: { uid: string; rev: number; patch: any }) {
    if (!this.isHost) return;
    this.broadcast({
      type: 'PLAYER_STATE_PATCH',
      senderUid: this.myUid,
      payload: patch
    });
  }

  public sendScriptSync(payload: any, targetUid?: string) {
    if (!this.isHost) return;
    const msg: P2PMessage = {
      type: 'SCRIPT_SYNC',
      senderUid: this.myUid,
      payload
    };
    if (targetUid) {
      this.sendToUid(targetUid, msg);
    } else {
      this.broadcast(msg, undefined, { reliable: true });
    }
  }

  public sendChat(text: string, extra?: { sender?: string; isSystem?: boolean; color?: string }) {
    if ((this.myIsGuest || this.myUid.startsWith('guest_')) && !extra?.isSystem) {
      return;
    }
    const cleanText = String(text || '').trim().slice(0, 300);
    if (!cleanText) return;
    const filteredText = filterBadWordsSync(cleanText);
    const msg: P2PMessage = {
      type: 'CHAT',
      senderUid: this.myUid,
      payload: {
        sender: extra?.sender || this.myDisplayName,
        text: filteredText,
        isSystem: extra?.isSystem,
        color: extra?.color
      }
    };

    if (this.isHost) {
      this.broadcast(msg);
    } else {
      this.sendToConn(this.hostConn, msg);
    }
  }

  public kickPlayer(targetUid: string, reason?: string, targetName?: string) {
    if (!targetUid && !targetName) return;
    if (
      targetUid === this.myUid ||
      (targetName && targetName.toLowerCase() === this.myDisplayName.toLowerCase())
    ) {
      this.destroy();
      this.onKicked?.(reason);
      return;
    }

    let resolvedUid = targetUid;
    if ((!resolvedUid || !this.remotePlayers.has(resolvedUid)) && targetName) {
      const qLower = targetName.toLowerCase();
      for (const [uid, p] of this.remotePlayers.entries()) {
        if ((p.displayName || '').toLowerCase() === qLower || uid.toLowerCase() === qLower) {
          resolvedUid = uid;
          break;
        }
      }
    }

    if (this.isDedicatedServer && this.hostConn?.open && isStaffRole(this.myRole, this.myIsAdmin)) {
      this.sendToConn(this.hostConn, {
        type: 'ADMIN_COMMAND',
        senderUid: this.myUid,
        payload: {
          action: 'kick',
          targetUid: resolvedUid,
          targetName,
          reason
        }
      });
    }
  }

  public sendAdminCommand(payload: Record<string, any>): boolean {
    if (!this.isDedicatedServer || !this.hostConn?.open || this.isDestroyed) {
      return false;
    }
    this.sendToConn(this.hostConn, {
      type: 'ADMIN_COMMAND',
      senderUid: this.myUid,
      payload
    });
    return true;
  }

  public sendPhysicsSync(states: any[]) {
    if (!this.isHost) return;
    this.outSeq++;
    this.broadcast({
      type: 'PHYSICS_SYNC',
      senderUid: this.myUid,
      seq: this.outSeq,
      payload: { states }
    });
  }

  public sendPhysicsImpulse(
    blockId: string,
    impulse: { x: number; y: number; z: number },
    point?: { x: number; y: number; z: number }
  ) {
    const msg: P2PMessage = {
      type: 'PHYSICS_IMPULSE',
      senderUid: this.myUid,
      payload: { blockId, impulse, point }
    };

    if (this.isHost) {
      this.broadcast(msg);
    } else {
      this.sendToConn(this.hostConn, msg);
    }
  }

  public async leaveAndShutdownIfEmpty(): Promise<void> {
    this.destroy();
  }

  public destroy() {
    if (this.isDestroyed) return;
    this.isDestroyed = true;

    this.clearClientIntervals();

    if (this.hostConn && this.hostConn.open) {
      try {
        this.hostConn.send({
          type: 'PLAYER_LEAVE',
          senderUid: this.myUid,
          payload: { uid: this.myUid }
        } as P2PMessage);
      } catch {}
    }

    this.connections.forEach(conn => {
      try { conn.close(); } catch {}
    });
    this.connections.clear();

    this.stateConnections.forEach(conn => {
      try { conn.close(); } catch {}
    });
    this.stateConnections.clear();

    if (this.hostConn) {
      try { this.hostConn.close(); } catch {}
      this.hostConn = null;
    }

    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }
}
