/**
 * Brickla extended scripting API.
 *
 * Everything here is additive: GameApiBridge keeps owning the existing systems (World, Player.local, Camera,
 * Lighting, Teams, Tween, tools/backpack, raycast, ...). This module adds the pieces that were missing and plugs
 * into the bridge through four small hooks:
 *
 *   - installExtendedApi(ctx)   called once per createGameApi(); decorates World/Players/Player.local/Sound/Network
 *                               and returns the new globals (Instance, Sky, Mouse, Selection, Modules, ...)
 *   - extendEntity(obj, block)  called for every wrapped entity; adds the entity-level API (body movers, joints,
 *                               interact radius, "changed" tracking) and installs class behaviour for blocks that
 *                               carry a `className` (values, sound, zone, gui, ...)
 *   - stepExtended(dt)          called from dispatchFrameUpdate(): movers, welds, flags, seats, billboards, ...
 *   - gateEntityPointer / handleNetworkEnvelope / resetExtendedRuntime / classIsA   small helpers
 *
 * Instances that are not renderable parts (values, sound, zone, gui, effects, cosmetics, ...) are "virtual":
 * a normal wrapped entity whose Block has `isVirtual = true`. The bridge never forwards virtual blocks to the map
 * state / network, the renderer skips them (type 'Folder'), and all their state lives in `block.vprops` so
 * `:clone()` rebuilds them through the same installer.
 *
 * NOTE: GameApiBridge <-> extendedApi is a circular import (same as guiScriptEngine). Nothing here touches the
 * bridge at module-evaluation time, only inside functions, so the cycle is safe.
 */
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import type { Block } from '../types';
import { studsToUnits, unitsToStuds } from '../../Engine/constants';
import { resolveUploadedAssetById, resolveBricklaAsset } from '../services/assetService';
import { playAudioWithUnlock, cancelPendingAudio } from '../utils/audioPlayback';
import { isValidUrl } from '../utils';
import {
  activeSession,
  callLuaCallback,
  bindMethod,
  luaToJs,
  toVec3,
  createVec3,
  parseVec3OrComponents,
  resolveColorHex,
  emitWorldEvent,
  numOr,
  createColor,
  registerCallbackScope,
  getCallbackScope,
  pushDevConsoleLog
} from './GameApiBridge';
import { createGuiElement, getGuiOverlayContainer, setGuiElementProp, type GuiKind } from './guiScriptEngine';
import { playerRegistry } from './playersApi';
import { isReservedNetChannel } from './networkCodec';
import { playerStateStore } from '../runtime/playerStateStore';

// ---------------------------------------------------------------------------------------------------------------
// Types & runtime state
// ---------------------------------------------------------------------------------------------------------------

// Scratch objects for zero-GC extended physics and welds
const _extVec3A = new THREE.Vector3();
const _extQuatA = new THREE.Quaternion();
const _extQuatB = new THREE.Quaternion();
const _extCannonVecA = new CANNON.Vec3();
const _extAxisY = new THREE.Vector3(0, 1, 0);

type Vec = { x: number; y: number; z: number };

export interface ExtendedCtx {
  blocks: Block[];
  updateBlocks: (action: 'add' | 'update' | 'delete', b: Block) => void;
  logOutput: (msg: string) => void;
  World: any;
  Players: any;
  localPlayer: any;
  localChar: any;
  Camera: any;
  Lighting: any;
  Sound: any;
  Debris: any;
  Teams: any;
  Network: any;
  Input: any;
  Gui: any;
  InitialItems: any;
  wrapEntity: (b: Block) => any;
  currentEntity: any;
  createCharacterModel: (playerObj: any) => any;
}

interface EntityHooks {
  getBody: () => CANNON.Body | null;
  getWorld: () => any;
  isDestroyed: () => boolean;
  updateBlocks: (action: 'add' | 'update' | 'delete', b: Block) => void;
}

interface Mover {
  kind: 'velocity' | 'angularVelocity' | 'force' | 'thrust' | 'position' | 'gyro' | 'rocket';
  v?: Vec;
  maxForce?: number;
  target?: any;
  maxSpeed?: number;
  maxThrust?: number;
  reached?: boolean;
}

interface WeldInfo {
  base: any;
  offsetLocal: THREE.Vector3;
  relQuat: THREE.Quaternion;
  kind: 'weld' | 'snap' | 'motor';
  speed: number;
  angle: number;
  lastKey: string;
}

export interface ExtendedRuntime {
  movers: Map<string, Mover[]>;
  welds: Map<string, WeldInfo>;
  interactIds: Set<string>;
  interactNear: Set<string>;
  tickers: Set<(dt: number) => void>;
  renderBindings: { name: string; priority: number; fn: any }[];
  flagIds: Set<string>;
  flagStandIds: Set<string>;
  seatIds: Set<string>;
  forceFields: Set<any>;
  modules: Map<string, { value: any; factory: any; loaded: boolean }>;
  playerEvents: Record<string, any[]>;
  pendingRequests: Map<string, { cb: any; timer: any }>;
  lastHealth: number | null;
  wasDead: boolean;
  prevKeys: Set<string>;
  lastJumpKeyAt: number;
  prevVy: number;
  seatDismountAt: number;
  selection: any | null;
  prompt: HTMLElement | null;
  currentInteractBlockId: string | null;
  highlighted: Set<string>;
  prevLocalForceFieldVisible: boolean;
}

const newRuntime = (): ExtendedRuntime => ({
  movers: new Map(),
  welds: new Map(),
  interactIds: new Set(),
  interactNear: new Set(),
  tickers: new Set(),
  renderBindings: [],
  flagIds: new Set(),
  flagStandIds: new Set(),
  seatIds: new Set(),
  forceFields: new Set(),
  modules: new Map(),
  playerEvents: {},
  pendingRequests: new Map(),
  lastHealth: null,
  wasDead: false,
  prevKeys: new Set(),
  lastJumpKeyAt: 0,
  prevVy: 0,
  seatDismountAt: 0,
  selection: null,
  prompt: null,
  currentInteractBlockId: null,
  highlighted: new Set(),
  prevLocalForceFieldVisible: false
});

export const getRuntime = (): ExtendedRuntime => {
  if (!activeSession.extended) activeSession.extended = newRuntime();
  return activeSession.extended;
};

/** Called from resetRuntimeSession(): drop everything script-created, keep engine-bound callbacks. */
export const resetExtendedRuntime = () => {
  CTX = null;
  const rt = activeSession.extended;
  if (rt) {
    rt.pendingRequests.forEach(p => {
      try { clearTimeout(p.timer); } catch {}
    });
    rt.pendingRequests.clear();
    try { rt.prompt?.remove(); } catch {}
    const hadForceField = rt.forceFields.size > 0;
    activeSession.extended = newRuntime();
    if (hadForceField) activeSession.onForceFieldChange?.(false);
  } else {
    activeSession.extended = newRuntime();
  }
  // Selection / highlights: unconditionally clear highlights via onHighlightChange([])
  activeSession.onHighlightChange?.([]);
  activeSession.sky = { onChangeCallbacks: activeSession.sky?.onChangeCallbacks };
  if (activeSession.localPlayerSeat) {
    activeSession.localPlayerSeat = null;
    activeSession.onSeatChange?.(null);
  }
  activeSession.localPlayerSitting = false;
  activeSession.spawnProtectionUntil = 0;
  activeSession.serverForceFieldActive = false;
  activeSession.isLocalForceFieldVisible = isLocalForceFieldVisible;
  activeSession.isPlayerForceFielded = isPlayerForceFieldedByUid;
  activeSession.onSkyChange?.({});
  activeSession.lighting.onChangeCallbacks?.forEach(cb => { try { cb(); } catch {} });
};

// ---------------------------------------------------------------------------------------------------------------
// Class hierarchy (entity:isA)
// ---------------------------------------------------------------------------------------------------------------

const CLASS_PARENT: Record<string, string> = {
  basepart: 'instance',
  part: 'basepart',
  wedge: 'part',
  cornerwedge: 'part',
  truss: 'part',
  spawnlocation: 'part',
  spawn: 'spawnlocation',
  seat: 'part',
  vehicleseat: 'seat',
  platform: 'part',
  flag: 'part',
  flagstand: 'part',
  model: 'instance',
  folder: 'instance',
  configuration: 'folder',
  script: 'instance',
  tool: 'instance',
  valuebase: 'instance',
  intvalue: 'valuebase',
  numbervalue: 'valuebase',
  stringvalue: 'valuebase',
  boolvalue: 'valuebase',
  vector3value: 'valuebase',
  colorvalue: 'valuebase',
  objectvalue: 'valuebase',
  sound: 'instance',
  zone: 'instance',
  clickdetector: 'instance',
  forcefield: 'instance',
  explosion: 'instance',
  texture: 'instance',
  decal: 'texture',
  datamodelmesh: 'instance',
  specialmesh: 'datamodelmesh',
  blockmesh: 'datamodelmesh',
  cylindermesh: 'datamodelmesh',
  accessory: 'instance',
  hat: 'accessory',
  clothing: 'instance',
  shirt: 'clothing',
  pants: 'clothing',
  shirtgraphic: 'clothing',
  face: 'instance',
  bodycolors: 'instance',
  charactermesh: 'instance',
  skin: 'instance',
  team: 'instance',
  selectionbox: 'instance',
  guibase: 'instance',
  screengui: 'guibase',
  billboardgui: 'guibase',
  message: 'guibase',
  hint: 'guibase',
  guiobject: 'guibase',
  frame: 'guiobject',
  textlabel: 'guiobject',
  textbox: 'guiobject',
  textbutton: 'guiobject',
  button: 'guiobject',
  imagelabel: 'guiobject',
  imagebutton: 'guiobject'
};

export const classIsA = (className: string, query: string): boolean => {
  const q = String(query || '').toLowerCase();
  let c = String(className || '').toLowerCase();
  let guard = 0;
  while (c && guard++ < 12) {
    if (c === q) return true;
    c = CLASS_PARENT[c] || (c === 'instance' ? '' : 'instance');
  }
  return q === 'instance';
};

// ---------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------

const rid = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const isUrl = (s: string) => isValidUrl(s);

/** Defines `name` and its PascalCase alias as accessor properties. */
const defineProp = (obj: any, name: string, get: () => any, set?: (v: any) => void, alsoPascal = true) => {
  const names = alsoPascal ? [name, name.charAt(0).toUpperCase() + name.slice(1)] : [name];
  names.forEach(n => {
    Object.defineProperty(obj, n, { get, set, enumerable: true, configurable: true });
  });
};

/** Defines a method under `name` and its PascalCase alias. */
const defineMethod = (obj: any, name: string, fn: (...args: any[]) => any) => {
  const bound = bindMethod(obj, fn);
  obj[name] = bound;
  obj[name.charAt(0).toUpperCase() + name.slice(1)] = bound;
};

/** Event signal object (`obj.Name:connect(fn)`) that forwards to obj:on(event). */
const defineSignal = (obj: any, propName: string, eventName: string) => {
  const sig: any = {
    _isSignal: true,
    name: eventName,
    fire: (...args: any[]) => obj._fireEvent?.(eventName, ...args),
    Fire: (...args: any[]) => obj._fireEvent?.(eventName, ...args)
  };
  const connectFn = bindMethod(sig, (selfOrCb: any, maybeCb?: any) => {
    const cb = typeof selfOrCb === 'function' ? selfOrCb : maybeCb;
    return obj.on(eventName, cb);
  });
  sig.connect = connectFn;
  sig.Connect = connectFn;
  obj[propName] = sig;
  obj[propName.charAt(0).toLowerCase() + propName.slice(1)] = sig;
};

const quatFromEulerDeg = (r: Vec) =>
  new THREE.Quaternion().setFromEuler(
    new THREE.Euler(THREE.MathUtils.degToRad(r.x), THREE.MathUtils.degToRad(r.y), THREE.MathUtils.degToRad(r.z), 'XYZ')
  );

const eulerDegFromQuat = (q: THREE.Quaternion): Vec => {
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return { x: THREE.MathUtils.radToDeg(e.x), y: THREE.MathUtils.radToDeg(e.y), z: THREE.MathUtils.radToDeg(e.z) };
};

const vecLen = (v: Vec) => Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);

const localPlayerPos = (): Vec => {
  const p = activeSession.localPlayerState?.getPosition?.();
  return p ? { x: p.x, y: p.y, z: p.z } : { x: 0, y: 0, z: 0 };
};

const getBodyOf = (ent: any): CANNON.Body | null => {
  if (!ent) return null;
  return ent._physicsBody || activeSession.physicsEngine?.bodies?.get(ent._id) || null;
};

/** True for objects that represent the local player or its character model. */
const isLocalPlayerObject = (o: any): boolean => {
  if (!o) return false;
  const lp = activeSession.localPlayerInstance;
  if (!lp) return false;
  if (o === lp || o._id === 'PlayerLocal') return true;
  if (o._isRemotePlayer) return false;
  if (o._player) return o._player === lp;
  const ch = lp.Character || lp.character;
  if (!ch) return false;
  return (
    o === ch ||
    o === ch.Head ||
    o === ch.head ||
    o === ch.Torso ||
    o === ch.torso ||
    o === ch.Humanoid ||
    o === ch.humanoid ||
    o === ch.HumanoidRootPart ||
    o === ch.humanoidRootPart
  );
};

const toTeamObject = (arg: any): any => {
  if (!arg) return null;
  if (typeof arg === 'string') return activeSession.teamsMap?.get(arg) || null;
  if (typeof arg === 'object' && typeof arg.name === 'string') return activeSession.teamsMap?.get(arg.name) || arg;
  return null;
};

const localTeamName = (): string | null => activeSession.localPlayerTeam?.name ?? null;

// ---------------------------------------------------------------------------------------------------------------
// Player events (Player.local:on("died" | "healthChanged" | "seated" | "jumped"))
// ---------------------------------------------------------------------------------------------------------------

const emitPlayerEvent = (name: string, ...args: any[]) => {
  const rt = getRuntime();
  const list = rt.playerEvents[name.toLowerCase()];
  if (!list) return;
  list.slice().forEach(cb => callLuaCallback(cb, ...args));
};

export const isLocalForceFielded = (): boolean => {
  if (activeSession.serverForceFieldActive) {
    return true;
  }
  if (activeSession.spawnProtectionUntil && Date.now() < activeSession.spawnProtectionUntil) {
    return true;
  }
  const rt = activeSession.extended;
  if (!rt) return false;
  for (const ff of rt.forceFields) {
    if (!ff._isDestroyed && ff._protectsLocal) return true;
  }
  return false;
};

export const isLocalForceFieldVisible = (): boolean => {
  if (activeSession.serverForceFieldActive) {
    return true;
  }
  if (activeSession.spawnProtectionUntil && Date.now() < activeSession.spawnProtectionUntil) {
    return true;
  }
  const rt = activeSession.extended;
  if (!rt) return false;
  for (const ff of rt.forceFields) {
    if (!ff._isDestroyed && ff._protectsLocal && ff.visible !== false) return true;
  }
  return false;
};

export const isPlayerForceFieldedByUid = (uid: string): boolean => {
  if (!uid) return false;
  const localUid = activeSession.p2pManager?.getMyUid?.() || activeSession.localPlayerInstance?.uid || 'local_host';
  if (uid === localUid && isLocalForceFielded()) return true;
  const authState = playerStateStore.getState(uid);
  if (authState?.forceField) return true;
  const rt = activeSession.extended;
  if (!rt) return false;
  for (const ff of rt.forceFields) {
    if (!ff._isDestroyed && ff._protectedUid === uid) return true;
  }
  return false;
};

export const isPlayerForceFieldVisibleByUid = (uid: string): boolean => {
  if (!uid) return false;
  const localUid = activeSession.p2pManager?.getMyUid?.() || activeSession.localPlayerInstance?.uid || 'local_host';
  if (uid === localUid && isLocalForceFieldVisible()) return true;
  const rt = activeSession.extended;
  if (!rt) return false;
  for (const ff of rt.forceFields) {
    if (!ff._isDestroyed && ff._protectedUid === uid && ff.visible !== false) return true;
  }
  return false;
};

export const onPlayerRespawned = () => {
  const rt = getRuntime();
  rt.wasDead = false;

  // Clear / destroy any forcefields that were protecting the deceased player
  const toDestroy: any[] = [];
  rt.forceFields.forEach(ff => {
    if (!ff._isDestroyed && ff._protectsLocal) {
      toDestroy.push(ff);
    }
  });
  toDestroy.forEach(ff => {
    try { ff.destroy?.(); } catch {}
  });

  // Re-evaluate forcefields
  const ffVis = isLocalForceFieldVisible();
  rt.prevLocalForceFieldVisible = ffVis;
  activeSession.onForceFieldChange?.(ffVis);

  emitPlayerEvent('respawned');
};

/** Single entry point for local health changes (engine effect, Lua API and the per-frame poll all land here). */
export const notifyLocalHealth = (health?: number) => {
  const rt = getRuntime();
  const h = typeof health === 'number' ? health : (activeSession.localPlayerHealth ?? 100);
  const prev = rt.lastHealth;
  if (prev === null) {
    rt.lastHealth = h;
    rt.wasDead = h <= 0;
    return;
  }
  if (h === prev) return;
  rt.lastHealth = h;
  emitPlayerEvent('healthchanged', h, prev);
  if (h <= 0 && !rt.wasDead) {
    rt.wasDead = true;
    emitPlayerEvent('died');
    onLocalPlayerDied();
  } else if (h > 0 && rt.wasDead) {
    onPlayerRespawned();
  }
};

const onLocalPlayerDied = () => {
  // Flags carried by the local player go back home
  const rt = getRuntime();
  rt.flagIds.forEach(id => {
    const f = activeSession.wrappedBlocksMap.get(id);
    if (f && !f._isDestroyed && f._flagState?.carrier) f._returnFlag?.('died');
  });
  // Leave the seat
  if (activeSession.localPlayerSeat || activeSession.localPlayerSitting) {
    leaveSeat();
  }
};

// ---------------------------------------------------------------------------------------------------------------
// Entity extension (called for every wrapped entity)
// ---------------------------------------------------------------------------------------------------------------

const snapshotOf = (obj: any, block: any): Record<string, string> => ({
  name: String(block.name ?? ''),
  position: `${block.x ?? 0},${block.y ?? 0},${block.z ?? 0}`,
  size: (block.scale || [1, 1, 1]).join(','),
  rotation: (block.rotation || [0, 0, 0]).join(','),
  color: String(block.color ?? ''),
  transparency: String(block.transparency ?? ''),
  material: String(block.material ?? ''),
  shape: String(block.shape ?? ''),
  solid: String(block.solid ?? ''),
  pinned: String(block.pinned ?? ''),
  parent: String(block.parentId ?? (obj._virtualParent ? 'v' : ''))
});

export const extendEntity = (obj: any, block: any, hooks: EntityHooks) => {
  const rt = getRuntime();

  // ---- "changed" tracking: changed(propertyName, newValue) -------------------------------------------------
  let snap = snapshotOf(obj, block);
  obj._notifyChanged = () => {
    const next = snapshotOf(obj, block);
    const changed: string[] = [];
    for (const k of Object.keys(next)) if (next[k] !== snap[k]) changed.push(k);
    snap = next;
    if (changed.length === 0 || !(obj._events?.['changed']?.length)) return;
    changed.forEach(k => obj._fireEvent('changed', k, obj[k]));
  };
  defineSignal(obj, 'Changed', 'changed');
  defineSignal(obj, 'ChildAdded', 'childadded');
  defineSignal(obj, 'ChildRemoved', 'childremoved');
  defineSignal(obj, 'Destroying', 'destroying');

  // ---- physics read/write helpers ---------------------------------------------------------------------------
  defineMethod(obj, 'getVelocity', () => obj.velocity);
  defineMethod(obj, 'setVelocity', (...args: any[]) => {
    obj.velocity = parseVec3OrComponents(args);
  });
  defineMethod(obj, 'applyForce', (...args: any[]) => {
    if (hooks.isDestroyed()) return;
    const f = parseVec3OrComponents(args);
    if (obj.pinned) obj.pinned = false;
    const body = hooks.getBody();
    if (body) {
      body.wakeUp();
      body.applyForce(new CANNON.Vec3(studsToUnits(f.x), studsToUnits(f.y), studsToUnits(f.z)));
    }
  });

  // ---- body movers --------------------------------------------------------------------------------------------
  const addMover = (m: Mover) => {
    if (hooks.isDestroyed()) return;
    const list = rt.movers.get(obj._id) || [];
    // one mover per kind
    const idx = list.findIndex(x => x.kind === m.kind);
    if (idx >= 0) list.splice(idx, 1);
    list.push(m);
    rt.movers.set(obj._id, list);
    if (obj.pinned && m.kind !== 'gyro' && (getBodyOf(obj) || activeSession.physicsEngine)) obj.pinned = false;
  };
  defineMethod(obj, 'setBodyVelocity', (...a: any[]) => addMover({ kind: 'velocity', v: parseVec3OrComponents(a) }));
  defineMethod(obj, 'setBodyAngularVelocity', (...a: any[]) => addMover({ kind: 'angularVelocity', v: parseVec3OrComponents(a) }));
  defineMethod(obj, 'setBodyForce', (...a: any[]) => addMover({ kind: 'force', v: parseVec3OrComponents(a) }));
  defineMethod(obj, 'setBodyThrust', (...a: any[]) => addMover({ kind: 'thrust', v: parseVec3OrComponents(a) }));
  defineMethod(obj, 'setBodyPosition', (target: any, maxForce?: any) =>
    addMover({ kind: 'position', v: toVec3(target), maxForce: numOr(maxForce, 1e6) }));
  defineMethod(obj, 'setBodyGyro', (rot: any, maxTorque?: any) =>
    addMover({ kind: 'gyro', v: toVec3(rot), maxForce: numOr(maxTorque, 20) }));
  defineMethod(obj, 'setRocketPropulsion', (cfg: any) => {
    const c = luaToJs(cfg) || {};
    addMover({
      kind: 'rocket',
      target: c.target ?? c.Target,
      maxSpeed: numOr(c.maxSpeed ?? c.MaxSpeed, 30),
      maxThrust: numOr(c.maxThrust ?? c.MaxThrust, 100),
      reached: false
    });
  });
  defineMethod(obj, 'clearBodyMovers', () => { rt.movers.delete(obj._id); });

  // ---- joints (A:weldTo(B): A follows B) ------------------------------------------------------------------------
  const makeWeld = (other: any, kind: WeldInfo['kind'], speed = 0) => {
    if (!other || !other._isEntity || other === obj || hooks.isDestroyed()) return;
    const bp = other.position;
    const bq = quatFromEulerDeg(other.rotation);
    const p = obj.position;
    const inv = bq.clone().invert();
    const offsetLocal = new THREE.Vector3(p.x - bp.x, p.y - bp.y, p.z - bp.z).applyQuaternion(inv);
    const relQuat = inv.clone().multiply(quatFromEulerDeg(obj.rotation));
    rt.welds.set(obj._id, { base: other, offsetLocal, relQuat, kind, speed, angle: 0, lastKey: '' });
  };
  defineMethod(obj, 'weldTo', (other: any) => makeWeld(other, 'weld'));
  defineMethod(obj, 'snapTo', (other: any) => {
    if (!other || !other._isEntity) return;
    const bp = other.position;
    const bs = other.size;
    const os = obj.size;
    obj.setPosition(bp.x, bp.y + bs.y / 2 + os.y / 2, bp.z);
    makeWeld(other, 'snap');
  });
  defineMethod(obj, 'motorTo', (other: any, speed?: any) => makeWeld(other, 'motor', numOr(speed, 90)));
  defineMethod(obj, 'unweld', () => { rt.welds.delete(obj._id); });
  defineProp(obj, 'welded', () => rt.welds.has(obj._id), undefined);

  // ---- proximity / interact ---------------------------------------------------------------------------------------
  const setInteract = (n: any) => {
    const r = Math.max(0, numOr(n, 0));
    block.interactRadius = r;
    if (r > 0) rt.interactIds.add(obj._id);
    else { rt.interactIds.delete(obj._id); rt.interactNear.delete(obj._id); }
  };
  defineMethod(obj, 'setInteractRadius', setInteract);
  defineProp(obj, 'interactRadius', () => block.interactRadius ?? 0, setInteract);
  defineProp(obj, 'interactPrompt', () => block.interactPrompt ?? '', v => { block.interactPrompt = String(v ?? ''); });
  defineProp(obj, 'interactKey', () => block.interactKey ?? 'e', v => { block.interactKey = String(v ?? 'e').toLowerCase(); });
  defineMethod(obj, 'interact', () => {
    if (typeof (activeSession as any).dispatchEntityInteract === 'function') {
      (activeSession as any).dispatchEntityInteract(obj._id, activeSession.localPlayerInstance);
    } else {
      obj._fireEvent('interact', activeSession.localPlayerInstance);
    }
  });
  if ((block.interactRadius ?? 0) > 0) rt.interactIds.add(obj._id);

  obj._onDestroyHooks.push(() => {
    rt.movers.delete(obj._id);
    rt.welds.delete(obj._id);
    rt.interactIds.delete(obj._id);
    rt.interactNear.delete(obj._id);
    rt.flagIds.delete(obj._id);
    rt.flagStandIds.delete(obj._id);
    rt.seatIds.delete(obj._id);
  });

  // ---- class behaviour ---------------------------------------------------------------------------------------------
  const effectiveClass = block.className || (block.type === 'Sound' || block.shape === 'sound' ? 'Sound' : '');
  if (effectiveClass) installClass(obj, block, hooks, effectiveClass);
};

// ---------------------------------------------------------------------------------------------------------------
// Per-frame stepping
// ---------------------------------------------------------------------------------------------------------------

const stepMovers = (dt: number) => {
  const rt = getRuntime();
  rt.movers.forEach((list, id) => {
    const ent = activeSession.wrappedBlocksMap.get(id);
    if (!ent || ent._isDestroyed) { rt.movers.delete(id); return; }
    const body = getBodyOf(ent);
    const pos = ent.position;
    list.forEach(m => {
      const v = m.v || { x: 0, y: 0, z: 0 };
      switch (m.kind) {
        case 'velocity':
          if (body) { body.wakeUp(); body.velocity.set(studsToUnits(v.x), studsToUnits(v.y), studsToUnits(v.z)); }
          else ent.setPosition(pos.x + v.x * dt, pos.y + v.y * dt, pos.z + v.z * dt);
          break;
        case 'angularVelocity':
          if (body) { body.wakeUp(); body.angularVelocity.set(v.x, v.y, v.z); }
          else {
            const r = ent.rotation;
            ent.setRotation(r.x + THREE.MathUtils.radToDeg(v.x) * dt, r.y + THREE.MathUtils.radToDeg(v.y) * dt, r.z + THREE.MathUtils.radToDeg(v.z) * dt);
          }
          break;
        case 'force':
        case 'thrust': {
          if (!body) break;
          _extVec3A.set(v.x, v.y, v.z);
          if (m.kind === 'thrust') {
            _extQuatA.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
            _extVec3A.applyQuaternion(_extQuatA);
          }
          body.wakeUp();
          _extCannonVecA.set(studsToUnits(_extVec3A.x), studsToUnits(_extVec3A.y), studsToUnits(_extVec3A.z));
          body.applyForce(_extCannonVecA, body.position);
          break;
        }
        case 'position': {
          const ex = v.x - pos.x, ey = v.y - pos.y, ez = v.z - pos.z;
          if (body) {
            const mass = body.mass || 1;
            const vel = ent.velocity;
            let fx = (ex * 30 - vel.x * 8) * mass;
            let fy = (ey * 30 - vel.y * 8) * mass;
            let fz = (ez * 30 - vel.z * 8) * mass;
            const mag = Math.sqrt(fx * fx + fy * fy + fz * fz);
            const cap = m.maxForce ?? 1e6;
            if (mag > cap) { fx *= cap / mag; fy *= cap / mag; fz *= cap / mag; }
            body.wakeUp();
            _extCannonVecA.set(studsToUnits(fx), studsToUnits(fy), studsToUnits(fz));
            body.applyForce(_extCannonVecA, body.position);
          } else {
            const k = Math.min(1, dt * 8);
            ent.setPosition(pos.x + ex * k, pos.y + ey * k, pos.z + ez * k);
          }
          break;
        }
        case 'gyro': {
          const target = quatFromEulerDeg(v);
          if (body) {
            _extQuatA.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
            const dq = _extQuatB.copy(target).multiply(_extQuatA.invert());
            if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; }
            const angle = 2 * Math.acos(Math.min(1, dq.w));
            const s = Math.sqrt(Math.max(0, 1 - dq.w * dq.w));
            const axis = s < 1e-4 ? _extVec3A.set(0, 0, 0) : _extVec3A.set(dq.x / s, dq.y / s, dq.z / s);
            const w = axis.multiplyScalar(Math.min(angle * 10, m.maxForce ?? 20));
            body.wakeUp();
            body.angularVelocity.set(w.x, w.y, w.z);
          } else {
            ent.setRotation(v.x, v.y, v.z);
          }
          break;
        }
        case 'rocket': {
          const tp: Vec | null = m.target ? toVec3(m.target) : null;
          if (!tp) break;
          const dx = tp.x - pos.x, dy = tp.y - pos.y, dz = tp.z - pos.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 3) {
            if (!m.reached) { m.reached = true; ent._fireEvent('reachedtarget', m.target); }
            break;
          }
          m.reached = false;
          const maxSpeed = m.maxSpeed ?? 30;
          const want = { x: (dx / dist) * maxSpeed, y: (dy / dist) * maxSpeed, z: (dz / dist) * maxSpeed };
          if (body) {
            const cur = ent.velocity;
            const ax = want.x - cur.x, ay = want.y - cur.y, az = want.z - cur.z;
            const am = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
            const step = Math.min(am, (m.maxThrust ?? 100) * dt);
            body.wakeUp();
            body.velocity.set(
              studsToUnits(cur.x + (ax / am) * step),
              studsToUnits(cur.y + (ay / am) * step),
              studsToUnits(cur.z + (az / am) * step)
            );
          } else {
            ent.setPosition(pos.x + want.x * dt, pos.y + want.y * dt, pos.z + want.z * dt);
          }
          break;
        }
      }
    });
  });
};

const stepWelds = (dt: number) => {
  const rt = getRuntime();
  rt.welds.forEach((w, id) => {
    const ent = activeSession.wrappedBlocksMap.get(id);
    if (!ent || ent._isDestroyed || !w.base || w.base._isDestroyed) { rt.welds.delete(id); return; }
    if (w.kind === 'motor') w.angle += w.speed * dt;
    const bp = w.base.position;
    const br = w.base.rotation;
    const key = `${bp.x.toFixed(3)},${bp.y.toFixed(3)},${bp.z.toFixed(3)},${br.x.toFixed(2)},${br.y.toFixed(2)},${br.z.toFixed(2)},${w.angle.toFixed(2)}`;
    if (key === w.lastKey) return;
    w.lastKey = key;
    const bq = quatFromEulerDeg(br);
    const off = _extVec3A.copy(w.offsetLocal).applyQuaternion(bq);
    let q = _extQuatA.copy(bq).multiply(w.relQuat);
    if (w.kind === 'motor') {
      _extQuatB.setFromAxisAngle(_extAxisY, THREE.MathUtils.degToRad(w.angle));
      q.multiply(_extQuatB);
    }
    const rot = eulerDegFromQuat(q);
    ent.setPosition(bp.x + off.x, bp.y + off.y, bp.z + off.z);
    ent.setRotation(rot.x, rot.y, rot.z);
    const body = getBodyOf(ent);
    if (body) { body.velocity.set(0, 0, 0); body.angularVelocity.set(0, 0, 0); }
  });
};

const ensurePrompt = (): HTMLElement | null => {
  const rt = getRuntime();
  if (typeof document === 'undefined') return null;
  if (rt.prompt && rt.prompt.isConnected) return rt.prompt;
  const host = getGuiOverlayContainer();
  if (!host) return null;
  const el = document.createElement('div');
  el.setAttribute('data-hud-interactive', 'true');
  el.style.cssText = 'position:absolute;left:50%;bottom:140px;transform:translateX(-50%);padding:8px 16px;border-radius:6px;background:rgba(0,0,0,.78);border:1px solid rgba(255,255,255,.28);color:#fff;font:bold 15px Arial,sans-serif;pointer-events:auto;cursor:pointer;user-select:none;display:none;text-shadow:1px 1px 2px #000;z-index:1200;';
  const triggerInteract = (ev: Event) => {
    ev.stopPropagation();
    if (ev.cancelable) ev.preventDefault();
    const targetId = getRuntime().currentInteractBlockId;
    if (!targetId) return;
    if (typeof (activeSession as any).dispatchEntityInteract === 'function') {
      (activeSession as any).dispatchEntityInteract(targetId, activeSession.localPlayerInstance);
    } else {
      const ent = activeSession.wrappedBlocksMap.get(targetId);
      ent?._fireEvent?.('interact', activeSession.localPlayerInstance);
    }
  };
  el.addEventListener('click', triggerInteract);
  el.addEventListener('touchend', triggerInteract);
  host.appendChild(el);
  rt.prompt = el;
  return el;
};

const stepInteract = () => {
  const rt = getRuntime();
  if (rt.interactIds.size === 0) {
    rt.currentInteractBlockId = null;
    if (rt.prompt) rt.prompt.style.display = 'none';
    return;
  }
  const p = localPlayerPos();
  let best: any = null;
  let bestDist = Infinity;
  rt.interactIds.forEach(id => {
    const ent = activeSession.wrappedBlocksMap.get(id);
    if (!ent || ent._isDestroyed) { rt.interactIds.delete(id); rt.interactNear.delete(id); return; }
    const r = ent._raw.interactRadius ?? 0;
    const ep = ent.position;
    const d = Math.sqrt((ep.x - p.x) ** 2 + (ep.y - p.y) ** 2 + (ep.z - p.z) ** 2);
    const near = d <= r;
    const was = rt.interactNear.has(id);
    if (near && !was) { rt.interactNear.add(id); ent._fireEvent('nearby', activeSession.localPlayerInstance, true, d); }
    else if (!near && was) { rt.interactNear.delete(id); ent._fireEvent('nearby', activeSession.localPlayerInstance, false, d); }
    if (near && d < bestDist) { best = ent; bestDist = d; }
  });
  rt.currentInteractBlockId = best ? best._id : null;
  const prompt = ensurePrompt();
  if (best) {
    const key = String(best._raw.interactKey ?? 'e').toLowerCase();
    if (prompt) {
      const text = String(best._raw.interactPrompt ?? '');
      prompt.style.display = text ? 'block' : 'none';
      if (text) prompt.textContent = `[${key.toUpperCase()}] ${text}`;
    }
    if (activeSession.keysDown.has(key) && !rt.prevKeys.has(key)) {
      if (typeof (activeSession as any).dispatchEntityInteract === 'function') {
        (activeSession as any).dispatchEntityInteract(best._id, activeSession.localPlayerInstance);
      } else {
        best._fireEvent('interact', activeSession.localPlayerInstance);
      }
    }
  } else if (prompt) {
    prompt.style.display = 'none';
  }
};

/** Native Brickla interaction reach validation for clicks and mouse pointer events. */
export const gateEntityPointer = (
  ent: any,
  _kind: 'click' | 'mousedown' | 'mouseup',
  hit: any,
  _button: number,
  playerObj?: any,
  maxDistanceOverride?: number
): boolean => {
  if (!ent || ent._isDestroyed) return false;
  const targetPlayer = playerObj || activeSession.localPlayerInstance;
  const p = (targetPlayer && targetPlayer.position) ? toVec3(targetPlayer.position) : localPlayerPos();
  const ep = ent.position;
  let d = Math.sqrt((ep.x - p.x) ** 2 + (ep.y - p.y) ** 2 + (ep.z - p.z) ** 2);
  if (hit && typeof hit.x === 'number' && typeof hit.y === 'number' && typeof hit.z === 'number') {
    const dHit = Math.sqrt((hit.x - p.x) ** 2 + (hit.y - p.y) ** 2 + (hit.z - p.z) ** 2);
    if (dHit < d) d = dHit;
  } else if (ent._raw?.type === 'Model' || ent._raw?.type === 'Folder') {
    const wrappedList = activeSession.activeWrappedBlocks || [];
    for (let i = 0; i < wrappedList.length; i++) {
      const child = wrappedList[i];
      if (!child || child._isDestroyed || child._raw?.parentId !== ent._id) continue;
      const cp = child.position;
      if (!cp) continue;
      const dChild = Math.sqrt((cp.x - p.x) ** 2 + (cp.y - p.y) ** 2 + (cp.z - p.z) ** 2);
      if (dChild < d) d = dChild;
    }
  }
  const latencyGrace = targetPlayer?._isRemotePlayer ? 16 : 0;
  const baseReach =
    typeof maxDistanceOverride === 'number' && Number.isFinite(maxDistanceOverride)
      ? Math.max(0, maxDistanceOverride)
      : Math.max(64, Number(ent.interactRadius || 0) || 0);
  const maxReach = baseReach + latencyGrace;
  return d <= maxReach;
};

export const stepExtended = (dt: number) => {
  const rt = getRuntime();

  // health events (engine damage such as lava reaches us through the poll when no explicit notify happened)
  if (typeof activeSession.localPlayerHealth === 'number') notifyLocalHealth(activeSession.localPlayerHealth);

  // ForceField visibility change detection (handles spawn protection timer expiration & script changes)
  const ffVis = isLocalForceFieldVisible();
  if (ffVis !== rt.prevLocalForceFieldVisible) {
    rt.prevLocalForceFieldVisible = ffVis;
    activeSession.onForceFieldChange?.(ffVis);
  }

  // jump detection (space key or Player.local:jump())
  const physicsBody = activeSession.physicsEngine?.playerBody;
  if (activeSession.keysDown.has('space') && !rt.prevKeys.has('space')) rt.lastJumpKeyAt = nowMs();
  if (physicsBody) {
    const vy = physicsBody.velocity?.y ?? 0;
    if (vy > 3 && rt.prevVy <= 1 && nowMs() - rt.lastJumpKeyAt < 400) {
      rt.lastJumpKeyAt = 0;
      if (activeSession.localPlayerSeat || activeSession.localPlayerSitting) {
        leaveSeat();
      }
      emitPlayerEvent('jumped');
    }
    rt.prevVy = vy;
  }

  if (activeSession.isHostAuthority !== false) {
    try { stepMovers(dt); } catch (e) { console.error('[stepMovers]', e); }
    try { stepWelds(dt); } catch (e) { console.error('[stepWelds]', e); }
  }
  try { stepInteract(); } catch (e) { console.error('[stepInteract]', e); }
  Array.from(rt.tickers).forEach(t => { try { t(dt); } catch (e) { console.error('[ticker]', e); } });

  // Frame update events
  const dtVal = (typeof dt === 'number' && !isNaN(dt) && dt > 0) ? dt : (activeSession.lastDt || 0.016666);
  rt.renderBindings.slice().forEach(b => {
    try { callLuaCallback(b.fn, dtVal); } catch (e) { console.error('[renderBinding]', e); }
  });
  try { emitWorldEvent('render', dtVal); } catch (e) { console.error('[emitWorldEvent:render]', e); }
  try { emitWorldEvent('heartbeat', dtVal); } catch (e) { console.error('[emitWorldEvent:heartbeat]', e); }

  rt.prevKeys = new Set(activeSession.keysDown);
};

// ---------------------------------------------------------------------------------------------------------------
// Class installers
// ---------------------------------------------------------------------------------------------------------------

const vprops = (block: any): Record<string, any> => (block.vprops ||= {});

const resolveAssetUrl = async (idOrUrl: string): Promise<string> => {
  const res = await resolveBricklaAsset(idOrUrl);
  return res || '';
};

const installClass = (obj: any, block: any, hooks: EntityHooks, explicitClassName?: string) => {
  const cls = String(explicitClassName || block.className);
  const lower = cls.toLowerCase();
  switch (lower) {
    case 'intvalue': case 'numbervalue': case 'stringvalue': case 'boolvalue':
    case 'vector3value': case 'colorvalue': case 'objectvalue':
      return installValue(obj, block, lower);
    case 'sound': return installSound(obj, block, hooks);
    case 'zone': return installZone(obj, block);
    case 'forcefield': return installForceField(obj, block);
    case 'clickdetector': return installClickDetector(obj, block);
    case 'texture': return installTexture(obj, block);
    case 'specialmesh': case 'blockmesh': case 'cylindermesh': return installMesh(obj, block, lower);
    case 'hat': case 'shirt': case 'pants': case 'shirtgraphic': case 'face': case 'bodycolors': case 'charactermesh': case 'skin':
      return installCosmetic(obj, block, lower);
    case 'screengui': return installGui(obj, block, 'screen');
    case 'frame': return installGui(obj, block, 'frame');
    case 'textlabel': return installGui(obj, block, 'label');
    case 'textbutton': case 'button': return installGui(obj, block, 'button');
    case 'textbox': return installGui(obj, block, 'input');
    case 'imagelabel': return installGui(obj, block, 'image');
    case 'imagebutton': return installGui(obj, block, 'imagebutton');
    case 'billboardgui': return installGui(obj, block, 'billboard');
    case 'message': return installGui(obj, block, 'message');
    case 'hint': return installGui(obj, block, 'hint');
    case 'selectionbox': return installSelectionBox(obj, block);
    case 'flag': return installFlag(obj, block);
    case 'flagstand': return installFlagStand(obj, block);
    case 'seat': case 'vehicleseat': return installSeat(obj, block, lower === 'vehicleseat');
    case 'platform': return installPlatform(obj, block);
    default: return;
  }
};

// ---- Values -------------------------------------------------------------------------------------------------------

const installValue = (obj: any, block: any, kind: string) => {
  const p = vprops(block);
  let objectRef: any = null; // live entity reference (not serialisable, so it lives outside vprops)
  const coerce = (v: any): any => {
    switch (kind) {
      case 'intvalue': return Math.trunc(numOr(v, 0));
      case 'numbervalue': return numOr(v, 0);
      case 'stringvalue': return v === null || v === undefined ? '' : String(v);
      case 'boolvalue': return Boolean(v);
      case 'vector3value': { const t = toVec3(v); return { x: t.x, y: t.y, z: t.z }; }
      case 'colorvalue': return resolveColorHex(v, '#ffffff');
      default: return v;
    }
  };
  const read = (): any => {
    switch (kind) {
      case 'vector3value': return createVec3(p.value?.x ?? 0, p.value?.y ?? 0, p.value?.z ?? 0);
      case 'colorvalue': {
        const hex = String(p.value ?? '#ffffff').replace('#', '');
        return createColor(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255);
      }
      case 'objectvalue': return objectRef && !objectRef._isDestroyed ? objectRef : null;
      default: return p.value;
    }
  };
  if (kind === 'objectvalue') objectRef = p.__ref ?? null;
  else p.value = coerce(p.value ?? (kind === 'stringvalue' ? '' : kind === 'boolvalue' ? false : kind === 'colorvalue' ? '#ffffff' : kind === 'vector3value' ? { x: 0, y: 0, z: 0 } : 0));
  delete p.__ref;

  const write = (v: any) => {
    const next = kind === 'objectvalue' ? (v ?? null) : coerce(v);
    if (kind === 'objectvalue') {
      if (objectRef === next) return;
      objectRef = next;
    } else {
      if (JSON.stringify(p.value) === JSON.stringify(next)) return;
      p.value = next;
    }
    obj._fireEvent('changed', read());
  };
  defineProp(obj, 'value', read, write);
  defineMethod(obj, 'get', read);
  defineMethod(obj, 'set', write);
};

// ---- Sound ------------------------------------------------------------------------------------------------------

const installSound = (obj: any, block: any, hooks?: EntityHooks) => {
  const p = vprops(block);
  const rt = getRuntime();
  const num = (v: any, d: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, numOr(v, d)));
  p.soundId = String(p.soundId ?? block.soundId ?? '');
  p.volume = num(p.volume ?? block.volume, 1, 0, 1);
  p.pitch = num(p.pitch ?? block.pitch, 1, 0.25, 4);
  p.looped = Boolean(p.looped ?? block.looped);
  p.emitterSize = Math.max(0, numOr(p.emitterSize ?? block.emitterSize, 0));
  const audio: HTMLAudioElement | null = typeof Audio !== 'undefined' ? new Audio() : null;
  let loadedFor = '';
  let spatial = 1;
  let wantPlay = false;
  let playingFlag = false;

  const syncStudioProps = () => {
    const curRaw = (obj._raw || block) as any;
    if (!curRaw.isVirtual) {
      const patch = {
        soundId: p.soundId,
        volume: p.volume,
        pitch: p.pitch,
        looped: p.looped,
        emitterSize: p.emitterSize
      };
      if (typeof obj._commitPatch === 'function') {
        obj._commitPatch(patch);
      } else {
        hooks?.updateBlocks('update', { ...curRaw, ...patch });
      }
    }
  };

  const broadcastSoundOp = (op: 'play' | 'stop' | 'pause', capturedScope?: 'client' | 'server') => {
    const curRaw = (obj._raw || block) as any;
    const scope = capturedScope ?? curRaw._soundScope ?? activeSession.scriptExecutionScope;
    if (scope === 'server' && activeSession.isHostAuthority !== false) {
      activeSession.sendNetworkMessage?.('SOUND_SYNC', {
        op,
        soundKey: obj._id,
        soundId: p.soundId,
        volume: p.volume,
        pitch: p.pitch,
        looped: p.looped,
        emitterSize: p.emitterSize,
        parentId: curRaw.parentId || null
      });
    }
  };

  const soundGen = activeSession.sessionGeneration ?? 0;
  const isAudioSessionAlive = () =>
    !obj._isDestroyed &&
    activeSession.isRuntimeActive !== false &&
    (activeSession.sessionGeneration ?? 0) === soundGen;

  const applyVolume = () => {
    if (audio) audio.volume = Math.max(0, Math.min(1, p.volume * spatial * (activeSession.masterVolume ?? 1)));
  };
  const load = async (): Promise<boolean> => {
    const raw = String(p.soundId || '').trim();
    if (!audio || !raw || !isAudioSessionAlive()) return false;
    if (loadedFor === raw && audio.src) return true;
    try {
      const url = await resolveBricklaAsset(raw);
      if (!isAudioSessionAlive()) return false;
      if (url && String(p.soundId || '').trim() === raw) {
        audio.src = url;
        loadedFor = raw;
        return true;
      }
    } catch {}
    if (isAudioSessionAlive()) {
      CTX?.logOutput?.(`[Warn] Sound: could not resolve sound asset "${raw}"`);
    }
    return false;
  };
  const entry = audio ? { audio, getVolume: () => p.volume * spatial } : null;
  if (audio && entry) {
    audio.loop = p.looped;
    audio.playbackRate = p.pitch;
    applyVolume();
    activeSession.activeAudioElements?.add(entry);
    audio.onended = () => {
      playingFlag = false;
      if (isAudioSessionAlive()) obj._fireEvent('ended');
    };
    audio.onplay = () => { playingFlag = true; };
    audio.onpause = () => { playingFlag = false; };
  }

  defineProp(obj, 'soundId', () => p.soundId, v => {
    p.soundId = String(v ?? '').trim();
    loadedFor = '';
    syncStudioProps();
    if (audio) audio.removeAttribute('src');
    if (wantPlay && isAudioSessionAlive()) obj.play();
  });
  defineProp(obj, 'volume', () => p.volume, v => { p.volume = num(v, 1, 0, 1); syncStudioProps(); applyVolume(); });
  defineProp(obj, 'pitch', () => p.pitch, v => { p.pitch = num(v, 1, 0.25, 4); syncStudioProps(); if (audio) audio.playbackRate = p.pitch; });
  defineProp(obj, 'looped', () => p.looped, v => { p.looped = Boolean(v); syncStudioProps(); if (audio) audio.loop = p.looped; });
  defineProp(obj, 'emitterSize', () => p.emitterSize, v => { p.emitterSize = Math.max(0, numOr(v, 0)); syncStudioProps(); });
  defineProp(obj, 'playing', () => (audio ? !audio.paused && !audio.ended : playingFlag), v => {
    if (v) obj.play();
    else obj.stop();
  });
  defineProp(obj, 'timePosition', () => audio?.currentTime ?? 0, v => { if (audio) { try { audio.currentTime = Math.max(0, numOr(v, 0)); } catch {} } });
  defineProp(obj, 'length', () => (audio && isFinite(audio.duration) ? audio.duration : 0), undefined);
  defineMethod(obj, 'play', async () => {
    if (!isAudioSessionAlive()) return;
    const callScope = activeSession.scriptExecutionScope;
    wantPlay = true;
    const curRaw = (obj._raw || block) as any;
    if (!curRaw.isVirtual) {
      const patch = { _scriptControlledAudio: true, playing: true };
      if (typeof obj._commitPatch === 'function') obj._commitPatch(patch);
      else hooks?.updateBlocks('update', { ...curRaw, ...patch });
    }
    broadcastSoundOp('play', callScope);
    if (!audio) { playingFlag = true; obj._fireEvent('played'); return; }
    if (await load()) {
      if (!wantPlay || !isAudioSessionAlive()) {
        cancelPendingAudio(audio);
        audio.pause();
        return;
      }
      try { audio.currentTime = 0; } catch {}
      applyVolume();
      const started = await playAudioWithUnlock(audio);
      if (!wantPlay || !isAudioSessionAlive()) {
        cancelPendingAudio(audio);
        audio.pause();
        return;
      }
      if (started) obj._fireEvent('played');
    }
  });
  defineMethod(obj, 'stop', () => {
    const callScope = activeSession.scriptExecutionScope;
    wantPlay = false;
    const curRaw = (obj._raw || block) as any;
    if (!curRaw.isVirtual) {
      const patch = { _scriptControlledAudio: true, playing: false, looped: false };
      if (typeof obj._commitPatch === 'function') obj._commitPatch(patch);
      else hooks?.updateBlocks('update', { ...curRaw, ...patch });
    }
    broadcastSoundOp('stop', callScope);
    cancelPendingAudio(audio);
    if (audio) { audio.pause(); try { audio.currentTime = 0; } catch {} }
    playingFlag = false;
    obj._fireEvent('stopped');
  });
  defineMethod(obj, 'pause', () => {
    const callScope = activeSession.scriptExecutionScope;
    wantPlay = false;
    const curRaw = (obj._raw || block) as any;
    if (!curRaw.isVirtual) {
      const patch = { _scriptControlledAudio: true, playing: false };
      if (typeof obj._commitPatch === 'function') obj._commitPatch(patch);
      else hooks?.updateBlocks('update', { ...curRaw, ...patch });
    }
    broadcastSoundOp('pause', callScope);
    cancelPendingAudio(audio);
    audio?.pause();
    playingFlag = false;
    obj._fireEvent('paused');
  });

  const tick = () => {
    if (p.emitterSize > 0) {
      const parent = obj.parent;
      if (parent && parent._isEntity && parent.position && parent._raw) {
        const lp = localPlayerPos();
        const pp = parent.position;
        const d = Math.sqrt((pp.x - lp.x) ** 2 + (pp.y - lp.y) ** 2 + (pp.z - lp.z) ** 2);
        spatial = Math.max(0, 1 - d / p.emitterSize);
      } else spatial = 1;
    } else spatial = 1;
    applyVolume();
  };
  rt.tickers.add(tick);
  obj._onDestroyHooks.push(() => {
    wantPlay = false;
    playingFlag = false;
    rt.tickers.delete(tick);
    cancelPendingAudio(audio);
    if (audio) { audio.pause(); try { audio.currentTime = 0; } catch {} audio.removeAttribute('src'); }
    if (entry) activeSession.activeAudioElements?.delete(entry);
  });
  if ((block as any).isVirtual && (p.playing || p.autoPlay) && isAudioSessionAlive()) obj.play();
};

// ---- Zone -----------------------------------------------------------------------------------------------------------

const installZone = (obj: any, block: any) => {
  const zoneRec = {
    id: obj._id,
    min: { x: 0, y: 0, z: 0 },
    max: { x: 0, y: 0, z: 0 },
    playersInside: new Set<string>(),
    onEnter: [(player: any) => obj._fireEvent('enter', player)] as Function[],
    onLeave: [(player: any) => obj._fireEvent('leave', player)] as Function[],
    entity: obj,
    isDestroyed: false
  };
  const sz = () => obj.size;
  const refresh = () => {
    const pp = obj.position; const s = sz();
    zoneRec.min = { x: pp.x - s.x / 2, y: pp.y - s.y / 2, z: pp.z - s.z / 2 };
    zoneRec.max = { x: pp.x + s.x / 2, y: pp.y + s.y / 2, z: pp.z + s.z / 2 };
  };
  refresh();
  activeSession.zones.push(zoneRec);
  const inside = (pt: Vec) =>
    pt.x >= zoneRec.min.x && pt.x <= zoneRec.max.x && pt.y >= zoneRec.min.y && pt.y <= zoneRec.max.y && pt.z >= zoneRec.min.z && pt.z <= zoneRec.max.z;
  defineMethod(obj, 'containsPoint', (...a: any[]) => { refresh(); return inside(parseVec3OrComponents(a)); });
  defineMethod(obj, 'isInside', (who: any) => {
    refresh();
    const pt = who && (isLocalPlayerObject(who) || who === activeSession.localPlayerInstance) ? localPlayerPos() : toVec3(who);
    return inside(pt);
  });
  defineProp(obj, 'playerInside', () => zoneRec.playersInside.has('local'), undefined);
  obj._onDestroyHooks.push(() => {
    zoneRec.isDestroyed = true;
    const i = activeSession.zones.indexOf(zoneRec);
    if (i >= 0) activeSession.zones.splice(i, 1);
  });
};

// ---- ForceField ---------------------------------------------------------------------------------------------------

const installForceField = (obj: any, block: any) => {
  const rt = getRuntime();
  const p = vprops(block);
  const wasVisible = isLocalForceFieldVisible();

  const updateShieldTarget = () => {
    const parent = obj.parent;
    obj._protectsLocal = isLocalPlayerObject(parent);
    if (!obj._protectsLocal && parent) {
      const resolvedPlayer = parent._player || parent;
      const remoteUid = resolvedPlayer?._remoteUid || resolvedPlayer?.uid;
      if (remoteUid && resolvedPlayer?._isRemotePlayer) {
        obj._protectedUid = String(remoteUid);
      }
    }
  };
  updateShieldTarget();

  activeSession.isPlayerForceFielded = isPlayerForceFieldedByUid;
  activeSession.isLocalForceFieldVisible = isLocalForceFieldVisible;
  let restore: (() => void) | null = null;
  const parent = obj.parent;
  if (parent && parent._raw && parent._isEntity && !parent._raw.isVirtual) {
    // Visual shield for parts: translucent neon tint, restored on destroy
    const prev = { material: parent.material, transparency: parent.transparency };
    parent.material = 'neon';
    parent.transparency = Math.max(0.45, prev.transparency);
    restore = () => { if (!parent._isDestroyed) { parent.material = prev.material; parent.transparency = prev.transparency; } };
  }
  rt.forceFields.add(obj);
  const notifyVisChange = () => {
    const localVis = isLocalForceFieldVisible();
    if (localVis !== rt.prevLocalForceFieldVisible) {
      rt.prevLocalForceFieldVisible = localVis;
      activeSession.onForceFieldChange?.(localVis);
    } else if (obj._protectsLocal) {
      activeSession.onForceFieldChange?.(localVis);
    }
    if (obj._protectedUid && activeSession.isHostAuthority !== false) {
      activeSession.onRemoteForceFieldChange?.(obj._protectedUid, isPlayerForceFieldVisibleByUid(obj._protectedUid));
    }
  };
  obj._onReparent = () => {
    updateShieldTarget();
    notifyVisChange();
  };
  if (obj._protectsLocal && !wasVisible && isLocalForceFieldVisible()) {
    rt.prevLocalForceFieldVisible = true;
    activeSession.onForceFieldChange?.(true);
  } else if (obj._protectedUid && activeSession.isHostAuthority !== false) {
    activeSession.onRemoteForceFieldChange?.(obj._protectedUid, isPlayerForceFieldVisibleByUid(obj._protectedUid));
  }
  defineProp(obj, 'visible', () => p.visible !== false, v => {
    p.visible = Boolean(v);
    notifyVisChange();
  });
  const tick = () => {
    if (obj._protectsLocal) activeSession.spawnProtectionUntil = Date.now() + 500;
  };
  rt.tickers.add(tick);
  const ffGen = activeSession.sessionGeneration ?? 0;
  const dur = numOr(p.duration, 0);
  let durTimer: any = null;
  if (dur > 0) {
    durTimer = setTimeout(() => {
      if ((activeSession.sessionGeneration ?? 0) !== ffGen || activeSession.isRuntimeActive === false) return;
      if (!obj._isDestroyed) obj.destroy?.();
    }, dur * 1000);
    activeSession.activeTimers.push(durTimer);
  }
  obj._onDestroyHooks.push(() => {
    rt.tickers.delete(tick);
    if (durTimer) { clearTimeout(durTimer); durTimer = null; }
    rt.forceFields.delete(obj);
    restore?.();
    if (obj._protectsLocal && !isLocalForceFielded()) {
      activeSession.spawnProtectionUntil = Date.now();
    }
    notifyVisChange();
  });
};

export const spawnForceField = (parent: any, duration?: number): any => {
  const dur = duration === undefined ? 5 : (typeof duration === 'number' ? duration : (Number(duration) || 0));
  return spawnVirtual('ForceField', {
    parent,
    duration: dur
  });
};

export const removeForceFieldsForPlayer = (target: any): void => {
  const rt = getRuntime();
  const isLocal = isLocalPlayerObject(target);
  const targetUid = !isLocal ? (target?._remoteUid || target?.uid || target?.id) : null;
  const toDestroy: any[] = [];
  for (const ff of rt.forceFields) {
    if (ff._isDestroyed) continue;
    if (isLocal && ff._protectsLocal) {
      toDestroy.push(ff);
    } else if (targetUid && ff._protectedUid === targetUid) {
      toDestroy.push(ff);
    }
  }
  toDestroy.forEach(ff => {
    try {
      ff.destroy?.();
    } catch {}
  });
  if (isLocal) {
    activeSession.spawnProtectionUntil = 0;
    activeSession.serverForceFieldActive = false;
    activeSession.onForceFieldChange?.(false);
  } else if (targetUid && activeSession.isHostAuthority !== false) {
    activeSession.onRemoteForceFieldChange?.(targetUid, false);
  }
};

// ---- ClickDetector -------------------------------------------------------------------------------------------------

const installClickDetector = (obj: any, block: any) => {
  const p = vprops(block);
  const initialDist = Math.max(0, numOr(p.maxActivationDistance ?? p.MaxActivationDistance ?? block.maxActivationDistance, 32));
  p.maxActivationDistance = initialDist;
  block.maxActivationDistance = initialDist;
  if (p.enabled === undefined && block.enabled !== undefined) {
    p.enabled = block.enabled;
  }
  block.enabled = p.enabled !== false;

  defineProp(obj, 'maxActivationDistance', () => p.maxActivationDistance, v => {
    const nextDist = Math.max(0, numOr(v, 32));
    p.maxActivationDistance = nextDist;
    block.maxActivationDistance = nextDist;
    if (typeof obj._commitPatch === 'function') {
      obj._commitPatch({ maxActivationDistance: nextDist });
    }
  });
  defineProp(obj, 'enabled', () => p.enabled !== false, v => {
    const nextEnabled = Boolean(v);
    p.enabled = nextEnabled;
    block.enabled = nextEnabled;
    if (typeof obj._commitPatch === 'function') {
      obj._commitPatch({ enabled: nextEnabled });
    }
  });
  defineSignal(obj, 'MouseClick', 'click');
  defineSignal(obj, 'mouseClick', 'click');
};

// ---- Appearance (texture / meshes) -----------------------------------------------------------------------------------

const withParentBlock = (obj: any, fn: (parent: any, raw: any) => void) => {
  const parent = obj.parent;
  if (parent && parent._isEntity && parent._raw && !parent._raw.isVirtual) fn(parent, parent._raw);
};

const installTexture = (obj: any, block: any) => {
  const p = vprops(block);
  p.face = p.face || 'Front';
  const apply = async () => {
    const src = String(p.texture ?? '').trim();
    withParentBlock(obj, (parent, raw) => {
      const patch: any = { face: p.face };
      if (!src) { patch.textureUrl = undefined; patch.textureId = undefined; }
      else if (isUrl(src)) { patch.textureUrl = src; patch.textureId = undefined; }
      else patch.textureId = src;
      if (typeof parent._commitPatch === 'function') parent._commitPatch(patch);
      else { Object.assign(raw, patch); parent.setColor?.(raw.color); }
    });
    if (src && !isUrl(src)) {
      const url = await resolveAssetUrl(src);
      if (url && String(p.texture ?? '').trim() === src) withParentBlock(obj, (parent, raw) => {
        if (typeof parent._commitPatch === 'function') parent._commitPatch({ textureUrl: url });
        else { raw.textureUrl = url; parent.setColor?.(raw.color); }
      });
    }
  };
  defineProp(obj, 'texture', () => p.texture ?? '', v => { p.texture = String(v ?? ''); apply(); });
  defineProp(obj, 'image', () => p.texture ?? '', v => { p.texture = String(v ?? ''); apply(); }, false);
  defineProp(obj, 'face', () => p.face, v => { p.face = String(v ?? 'Front'); apply(); });
  obj._onReparent = apply;
  obj._onDestroyHooks.push(() => withParentBlock(obj, (parent, raw) => {
    if (typeof parent._commitPatch === 'function') parent._commitPatch({ textureUrl: undefined, textureId: undefined });
    else { raw.textureUrl = undefined; raw.textureId = undefined; parent.setColor?.(raw.color); }
  }));
  if (p.texture) apply();
};

const MESH_SHAPES: Record<string, string> = { sphere: 'sphere', cylinder: 'cylinder', wedge: 'ramp', block: 'cube', brick: 'cube', head: 'head', cone: 'cone' };

const installMesh = (obj: any, block: any, kind: string) => {
  const p = vprops(block);
  let original: { shape?: string; modelAssetId?: string } | null = null;
  const apply = () => {
    withParentBlock(obj, (parent, raw) => {
      if (!original) original = { shape: raw.shape, modelAssetId: raw.modelAssetId };
      const type = kind === 'blockmesh' ? 'block' : kind === 'cylindermesh' ? 'cylinder' : String(p.meshType ?? 'block').toLowerCase();
      const patch: any = {};
      if (MESH_SHAPES[type]) patch.shape = MESH_SHAPES[type];
      if (p.meshId) patch.modelAssetId = String(p.meshId);
      if (typeof parent._commitPatch === 'function') parent._commitPatch(patch);
      else { Object.assign(raw, patch); parent.shape = raw.shape; }
    });
  };
  defineProp(obj, 'meshType', () => p.meshType ?? 'block', v => { p.meshType = String(v ?? 'block'); apply(); });
  defineProp(obj, 'meshId', () => p.meshId ?? '', v => { p.meshId = String(v ?? ''); apply(); });
  obj._onReparent = apply;
  obj._onDestroyHooks.push(() => withParentBlock(obj, (parent, raw) => {
    if (original) {
      const patch = { modelAssetId: original.modelAssetId, shape: original.shape ?? 'cube' };
      if (typeof parent._commitPatch === 'function') parent._commitPatch(patch);
      else { raw.modelAssetId = patch.modelAssetId; parent.shape = patch.shape; }
    }
  }));
  apply();
};

// ---- Character cosmetics --------------------------------------------------------------------------------------------

export const emitCosmetics = (patch: Record<string, any>) => {
  activeSession.localPlayerAvatar = { ...(activeSession.localPlayerAvatar || ({} as any)), ...patch };
  if (activeSession.onCosmeticsChange) activeSession.onCosmeticsChange(patch);
  else activeSession.onAvatarChangeCallbacks?.forEach(cb => cb(patch));
};

/** Applies "shirt"/"pants"/"hat" style values. Asset ids are resolved to a texture url asynchronously. */
const applyClothing = async (key: 'shirt' | 'pants' | 'graphic', value: any) => {
  const raw = String(value ?? '').trim();
  const idKey = key === 'shirt' ? 'shirt' : key === 'pants' ? 'pants' : 'graphicId';
  const urlKey = key === 'shirt' ? 'shirtUrl' : key === 'pants' ? 'pantsUrl' : 'graphicUrl';
  if (!raw) { emitCosmetics({ [idKey]: undefined, [urlKey]: undefined, ...(key === 'shirt' ? { shirtId: undefined } : {}) }); return; }
  const url = await resolveBricklaAsset(raw);
  emitCosmetics({ [idKey]: raw, ...(key === 'shirt' ? { shirtId: raw } : {}), [urlKey]: url || undefined });
};

const applyHat = async (value: any) => {
  const raw = String(value ?? '').trim();
  if (!raw) { emitCosmetics({ hat: 'none', hatId: undefined, wornHats: [], hatModelUrl: null }); return; }
  const url = await resolveBricklaAsset(raw);
  emitCosmetics({ hat: raw, hatId: raw, wornHats: [raw], hatModelUrl: url || undefined });
};

const applyFace = async (value: any) => {
  const raw = String(value ?? '').trim();
  if (!raw) { emitCosmetics({ faceUrl: undefined }); return; }
  const url = await resolveBricklaAsset(raw);
  if (url) emitCosmetics({ faceUrl: url });
};

const bodyColorsPatch = (c: any): Record<string, string> => {
  const cfg = luaToJs(c) || {};
  const out: Record<string, string> = {};
  const get = (...keys: string[]) => { for (const k of keys) if (cfg[k] !== undefined) return resolveColorHex(cfg[k], '#cccccc'); return undefined; };
  const head = get('head', 'Head'); const torso = get('torso', 'Torso');
  const arms = get('arms', 'Arms'); const legs = get('legs', 'Legs');
  const la = get('leftArm', 'LeftArm') ?? arms; const ra = get('rightArm', 'RightArm') ?? arms;
  const ll = get('leftLeg', 'LeftLeg') ?? legs; const rl = get('rightLeg', 'RightLeg') ?? legs;
  if (head) out.headColor = head;
  if (torso) out.torsoColor = torso;
  if (la) out.leftArmColor = la;
  if (ra) out.rightArmColor = ra;
  if (ll) out.leftLegColor = ll;
  if (rl) out.rightLegColor = rl;
  if (legs) out.legsColor = legs;
  return out;
};

const installCosmetic = (obj: any, block: any, kind: string) => {
  const p = vprops(block);
  const apply = () => {
    if (!isLocalPlayerObject(obj.parent)) return; // only the local avatar is rendered by the engine
    switch (kind) {
      case 'hat': applyHat(p.hat ?? p.id ?? p.assetId); break;
      case 'shirt': applyClothing('shirt', p.shirt ?? p.id ?? p.assetId ?? p.url); break;
      case 'pants': applyClothing('pants', p.pants ?? p.id ?? p.assetId ?? p.url); break;
      case 'shirtgraphic': applyClothing('graphic', p.graphic ?? p.id ?? p.assetId ?? p.url); break;
      case 'face': applyFace(p.face ?? p.id ?? p.assetId ?? p.url); break;
      case 'bodycolors': emitCosmetics(bodyColorsPatch(p)); break;
      case 'skin': {
        const c = resolveColorHex(p.color ?? p.skinColor, '#f1c27d');
        emitCosmetics({ skinColor: c, headColor: c, leftArmColor: c, rightArmColor: c });
        break;
      }
      case 'charactermesh': emitCosmetics({ bodyMeshUrl: String(p.meshId ?? p.id ?? '') }); break;
    }
  };
  const fieldFor: Record<string, string> = { hat: 'hat', shirt: 'shirt', pants: 'pants', shirtgraphic: 'graphic', face: 'face', skin: 'color', charactermesh: 'meshId' };
  const field = fieldFor[kind];
  if (field) {
    defineProp(obj, field, () => p[field] ?? '', v => { p[field] = v; apply(); });
    defineProp(obj, 'id', () => p[field] ?? '', v => { p[field] = v; apply(); }, false);
  } else {
    ['head', 'torso', 'arms', 'legs', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'].forEach(k =>
      defineProp(obj, k, () => p[k], v => { p[k] = resolveColorHex(v, '#cccccc'); apply(); }));
  }
  obj._onReparent = apply;
  obj._onDestroyHooks.push(() => {
    if (!isLocalPlayerObject(obj.parent)) return;
    if (kind === 'hat') applyHat('');
    else if (kind === 'shirt') applyClothing('shirt', '');
    else if (kind === 'pants') applyClothing('pants', '');
    else if (kind === 'shirtgraphic') applyClothing('graphic', '');
    else if (kind === 'face') applyFace('');
  });
  apply();
};

// ---- GUI instances (mapped onto the overlay container) ---------------------------------------------------------------

const GUI_PROP_KEYS = ['text', 'textColor', 'textSize', 'color', 'transparency', 'position', 'size', 'image', 'zIndex', 'anchor', 'placeholder', 'borderColor', 'cornerRadius'];

const normalizeGuiProps = (p: Record<string, any>): Record<string, any> => {
  const out: Record<string, any> = { ...p };
  if (out.backgroundColor !== undefined && out.color === undefined) out.color = out.backgroundColor;
  if (out.backgroundColor3 !== undefined && out.color === undefined) out.color = out.backgroundColor3;
  if (out.BackgroundColor3 !== undefined && out.color === undefined) out.color = out.BackgroundColor3;
  if (out.textColor3 !== undefined && out.textColor === undefined) out.textColor = out.textColor3;
  if (out.TextColor3 !== undefined && out.textColor === undefined) out.textColor = out.TextColor3;
  if (out.backgroundTransparency !== undefined && out.transparency === undefined) out.transparency = out.backgroundTransparency;
  if (out.BackgroundTransparency !== undefined && out.transparency === undefined) out.transparency = out.BackgroundTransparency;
  if (out.enabled !== undefined && out.visible === undefined) out.visible = out.enabled;
  if (out.Enabled !== undefined && out.visible === undefined) out.visible = out.Enabled;
  return out;
};

const installGui = (obj: any, block: any, kind: GuiKind) => {
  const p = vprops(block);
  const rt = getRuntime();
  if (typeof document === 'undefined') {
    // headless: keep the property surface so scripts do not crash
    GUI_PROP_KEYS.forEach(k => defineProp(obj, k, () => p[k], v => { p[k] = v; }));
    defineProp(obj, 'visible', () => p.visible !== false, v => { p.visible = Boolean(v); });
    defineProp(obj, 'enabled', () => p.visible !== false, v => { p.visible = Boolean(v); });
    return;
  }
  const parentElOf = (): HTMLElement | null => {
    const par = obj.parent;
    if (par && par._guiEl) return par._guiEl;
    return getGuiOverlayContainer();
  };
  const normalizedInit = normalizeGuiProps(p);
  if (normalizedInit.visible === false) p.visible = false;
  const el = createGuiElement(kind, { ...normalizedInit, id: p.id || `gui_${block.id}` }, parentElOf());
  if (!el) return;
  obj._guiEl = el;
  p.id = el.id;

  GUI_PROP_KEYS.forEach(k => {
    if (k === 'text') return;
    defineProp(obj, k, () => p[k], v => { p[k] = v; setGuiElementProp(el, k, v); });
  });
  defineProp(obj, 'backgroundColor', () => p.color, v => { p.color = v; setGuiElementProp(el, 'color', v); });
  defineProp(obj, 'backgroundColor3', () => p.color, v => { p.color = v; setGuiElementProp(el, 'color', v); });
  defineProp(obj, 'textColor3', () => p.textColor, v => { p.textColor = v; setGuiElementProp(el, 'textColor', v); });
  defineProp(obj, 'borderSizePixel', () => p.borderSizePixel ?? 1, v => { p.borderSizePixel = v; setGuiElementProp(el, 'borderSizePixel', v); });
  defineProp(obj, 'backgroundTransparency', () => p.transparency, v => { p.transparency = v; setGuiElementProp(el, 'transparency', v); });
  defineProp(obj, 'text', () => (kind === 'input' ? (el as HTMLInputElement).value : (el.textContent ?? '')), v => { p.text = String(v ?? ''); setGuiElementProp(el, 'text', v); });
  defineProp(obj, 'visible', () => p.visible !== false, v => { p.visible = Boolean(v); setGuiElementProp(el, 'visible', Boolean(v)); });
  defineProp(obj, 'enabled', () => p.visible !== false, v => { p.visible = Boolean(v); setGuiElementProp(el, 'visible', Boolean(v)); });
  if (p.visible === false) setGuiElementProp(el, 'visible', false);

  const fire = (name: string, ...a: any[]) => obj._fireEvent(name, ...a);
  const me = () => activeSession.localPlayerInstance;
  el.addEventListener('click', () => fire('click', me()));
  el.addEventListener('mousedown', () => fire('mousedown', me()));
  el.addEventListener('mouseup', () => fire('mouseup', me()));
  el.addEventListener('mouseenter', () => fire('mouseenter', me()));
  el.addEventListener('mouseleave', () => fire('mouseleave', me()));
  if (kind === 'input') {
    el.addEventListener('input', () => {
      const v = (el as HTMLInputElement).value;
      fire('changed', 'text', v);
      fire('textchanged', v);
    });
    el.addEventListener('keydown', (e: any) => { if (e.key === 'Enter') fire('focuslost', (el as HTMLInputElement).value, true); });
    el.addEventListener('blur', () => fire('focuslost', (el as HTMLInputElement).value, false));
  }
  defineMethod(obj, 'pin', (anchor: any) => setGuiElementProp(el, 'anchor', anchor));

  obj._onReparent = () => {
    const host = parentElOf();
    if (host && el.parentElement !== host) host.appendChild(el);
  };
  obj._onDestroyHooks.push(() => { rt.tickers.delete(billboardTick); el.remove(); });

  // billboard: follows a world entity (needs activeSession.worldToScreen from the engine)
  const offsetVec = (): Vec => (p.offset ? toVec3(p.offset) : { x: 0, y: 2.5, z: 0 });
  const billboardTick = () => {
    if (kind !== 'billboard') return;
    const adornee = p.adorneeId ? activeSession.wrappedBlocksMap.get(p.adorneeId) : obj.parent;
    const target = adornee && adornee._isEntity && !adornee._raw?.isVirtual ? adornee : isLocalPlayerObject(adornee) ? activeSession.localPlayerInstance : null;
    if (!target || !activeSession.worldToScreen) { el.style.display = 'none'; return; }
    const tp = target.position;
    const off = offsetVec();
    const lp = localPlayerPos();
    const maxD = numOr(p.maxDistance, 150);
    const d = Math.sqrt((tp.x - lp.x) ** 2 + (tp.y - lp.y) ** 2 + (tp.z - lp.z) ** 2);
    const s = activeSession.worldToScreen(tp.x + off.x, tp.y + off.y, tp.z + off.z);
    if (!s || !s.visible || d > maxD || p.visible === false) { el.style.display = 'none'; return; }
    el.style.display = '';
    el.style.left = `${s.x}px`;
    el.style.top = `${s.y}px`;
    el.style.transform = 'translate(-50%, -100%)';
  };
  if (kind === 'billboard') {
    defineProp(obj, 'offset', () => createVec3(offsetVec().x, offsetVec().y, offsetVec().z), v => { const t = toVec3(v); p.offset = { x: t.x, y: t.y, z: t.z }; });
    defineProp(obj, 'maxDistance', () => numOr(p.maxDistance, 150), v => { p.maxDistance = Math.max(1, numOr(v, 150)); });
    defineProp(obj, 'adornee', () => (p.adorneeId ? activeSession.wrappedBlocksMap.get(p.adorneeId) : obj.parent), v => { p.adorneeId = v?._id; });
    rt.tickers.add(billboardTick);
  }
  const guiGen = activeSession.sessionGeneration ?? 0;
  let guiDurTimer: any = null;
  if ((kind === 'message' || kind === 'hint') && numOr(p.duration, 0) > 0) {
    guiDurTimer = setTimeout(() => {
      if ((activeSession.sessionGeneration ?? 0) !== guiGen || activeSession.isRuntimeActive === false) return;
      if (!obj._isDestroyed) obj.destroy?.();
    }, p.duration * 1000);
    activeSession.activeTimers.push(guiDurTimer);
    obj._onDestroyHooks.push(() => {
      if (guiDurTimer) { clearTimeout(guiDurTimer); guiDurTimer = null; }
    });
  }
};

// ---- SelectionBox ---------------------------------------------------------------------------------------------------

const installSelectionBox = (obj: any, block: any) => {
  const p = vprops(block);
  const rt = getRuntime();
  let helper: any = null;
  const targetOf = () => (p.adorneeId ? activeSession.wrappedBlocksMap.get(p.adorneeId) : obj.parent);
  const publish = () => {
    const ids = new Set<string>();
    activeSession.activeWrappedBlocks.forEach(e => { if (!e._isDestroyed && e._raw.className === 'SelectionBox' && e._selectedId) ids.add(e._selectedId); });
    rt.highlighted = ids;
    activeSession.onHighlightChange?.(Array.from(ids));
  };
  const ensureHelper = (target: any) => {
    if (helper && !helper._isDestroyed) return helper;
    helper = CTX?.World.spawn('cube', {
      name: `${block.name || 'SelectionBox'}_Outline`,
      position: target.position,
      size: target.size,
      color: p.color || '#00e5ff',
      material: 'neon',
      transparency: numOr(p.surfaceTransparency, 0.7),
      solid: false,
      anchored: true,
      localOnly: true
    });
    if (helper) helper._raw.isHelper = true;
    return helper;
  };
  const tick = () => {
    const t = targetOf();
    if (!t || !t._isEntity || t._isDestroyed || t._raw?.isVirtual || p.visible === false) { if (helper && !helper._isDestroyed) helper.visible = false; obj._selectedId = undefined; return; }
    obj._selectedId = t._id;
    const h = ensureHelper(t);
    if (!h) return;
    const s = t.size;
    const pad = numOr(p.padding, 0.15);
    h.visible = true;
    h.setPosition(t.position);
    h.setRotation(t.rotation);
    h.setSize(s.x + pad, s.y + pad, s.z + pad);
    h.setColor(p.color || '#00e5ff');
  };
  defineProp(obj, 'color', () => p.color || '#00e5ff', v => { p.color = resolveColorHex(v, '#00e5ff'); });
  defineProp(obj, 'adornee', () => targetOf(), v => { p.adorneeId = v?._id; });
  defineProp(obj, 'visible', () => p.visible !== false, v => { p.visible = Boolean(v); });
  rt.tickers.add(tick);
  const publishTick = () => publish();
  obj._onDestroyHooks.push(() => {
    rt.tickers.delete(tick);
    if (helper && !helper._isDestroyed) helper.destroy();
    obj._selectedId = undefined;
    publishTick();
  });
  tick();
  publish();
};

// ---- Seats / vehicle seats ------------------------------------------------------------------------------------------

const seatRoot = (seat: any) => {
  const par = seat.parent;
  return par && par._isEntity && par._raw?.type === 'Model' ? par : seat;
};

const broadcastSeatState = (seat: any, occupied: boolean, occupiedUid: string | null) => {
  if (!seat || !seat._id) return;
  if (activeSession.isHostAuthority !== false && activeSession.p2pManager?.isHost) {
    activeSession.sendNetworkMessage?.('SEAT_STATE', {
      seatId: seat._id,
      occupied,
      occupiedUid: occupied ? (occupiedUid || activeSession.p2pManager?.getMyUid?.() || 'local') : null
    });
  }
};

const sitOn = (seat: any) => {
  const lp = activeSession.localPlayerInstance;
  if (!lp || !seat || seat._isDestroyed) return;
  if (activeSession.localPlayerSeat === seat && activeSession.localPlayerSitting) return;
  if (seat._occupied && seat._occupiedUid && seat._occupiedUid !== (activeSession.p2pManager?.getMyUid?.() || 'local')) return;

  if (activeSession.localPlayerSeat && activeSession.localPlayerSeat !== seat) {
    const prevSeat = activeSession.localPlayerSeat;
    prevSeat._occupied = false;
    prevSeat._occupiedUid = null;
    if (activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
      activeSession.sendClientCommand('SEAT_LEAVE', { seatId: prevSeat._id });
    } else {
      broadcastSeatState(prevSeat, false, null);
    }
  }

  activeSession.localPlayerSeat = seat;
  activeSession.localPlayerSitting = true;
  const sp = seat.position;
  const sz = seat.size;
  activeSession.teleportPlayerCallback?.({ x: sp.x, y: sp.y + sz.y / 2 + 2, z: sp.z });
  activeSession.onSitChangeCallbacks?.forEach(cb => cb(true));
  activeSession.onSeatChange?.(seat);
  seat._occupied = true;
  seat._occupiedUid = activeSession.p2pManager?.getMyUid?.() || 'local';
  if (seat._id) getRuntime().seatIds.add(seat._id);
  if (activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
    activeSession.sendClientCommand('SEAT_SIT', { seatId: seat._id });
  } else {
    broadcastSeatState(seat, true, seat._occupiedUid);
  }
  seat._fireEvent('seated', lp);
  emitPlayerEvent('seated', true, seat);
};

const leaveSeat = () => {
  const seat = activeSession.localPlayerSeat;
  if (!seat && !activeSession.localPlayerSitting) return;
  const rt = getRuntime();
  activeSession.localPlayerSeat = null;
  activeSession.localPlayerSitting = false;
  activeSession.onSitChangeCallbacks?.forEach(cb => cb(false));
  rt.seatDismountAt = nowMs() + 1500;
  activeSession.onSeatChange?.(null);
  if (seat) {
    seat._occupied = false;
    seat._occupiedUid = null;
    seat._throttle = 0;
    seat._steer = 0;
    if (activeSession.isHostAuthority === false && activeSession.sendClientCommand) {
      activeSession.sendClientCommand('SEAT_LEAVE', { seatId: seat._id });
    } else {
      broadcastSeatState(seat, false, null);
    }
    if (!seat._isDestroyed) seat._fireEvent('dismounted', activeSession.localPlayerInstance);
    emitPlayerEvent('seated', false, seat);
  } else {
    emitPlayerEvent('seated', false, null);
  }
};

const installSeat = (obj: any, block: any, vehicle: boolean) => {
  const rt = getRuntime();
  const p = vprops(block);
  block.seatKind = vehicle ? 'vehicle' : 'seat';
  p.maxSpeed = numOr(p.maxSpeed, 40);
  p.turnSpeed = numOr(p.turnSpeed, 90);
  let speed = 0;
  let lastSentThrottle = 0;
  let lastSentSteer = 0;
  let lastSentInputAt = 0;
  rt.seatIds.add(obj._id);
  defineProp(obj, 'occupant', () => {
    if (!obj._occupied) return null;
    const occUid = obj._occupiedUid;
    const myUid = activeSession.p2pManager?.getMyUid?.() || 'local';
    if (!occUid || occUid === myUid) return activeSession.localPlayerInstance;
    return playerRegistry.get(occUid) || null;
  }, undefined);
  defineProp(obj, 'disabled', () => Boolean(p.disabled), v => { p.disabled = Boolean(v); });
  defineMethod(obj, 'sit', (who?: any) => { if (!who || isLocalPlayerObject(who)) sitOn(obj); });
  defineSignal(obj, 'Seated', 'seated');
  if (vehicle) {
    defineProp(obj, 'maxSpeed', () => p.maxSpeed, v => { p.maxSpeed = Math.max(0, numOr(v, 40)); });
    defineProp(obj, 'turnSpeed', () => p.turnSpeed, v => { p.turnSpeed = numOr(v, 90); });
    defineProp(obj, 'throttle', () => (obj._occupied ? obj._throttle ?? 0 : 0), undefined);
    defineProp(obj, 'steer', () => (obj._occupied ? obj._steer ?? 0 : 0), undefined);
  }
  const key = (...names: string[]) => names.some(n => activeSession.keysDown.has(n));
  const tick = (dt: number) => {
    if (obj._isDestroyed) return;
    if (!obj._occupied) {
      if (activeSession.localPlayerSeat || p.disabled || nowMs() < rt.seatDismountAt || !activeSession.localPlayerState) return;
      const pl = localPlayerPos(); const sp = obj.position; const sz = obj.size;
      const horiz = Math.sqrt((pl.x - sp.x) ** 2 + (pl.z - sp.z) ** 2);
      if (horiz <= Math.max(sz.x, sz.z) / 2 + 1.2 && pl.y >= sp.y && pl.y <= sp.y + sz.y / 2 + 4) sitOn(obj);
      return;
    }

    const isLocalOccupant = activeSession.localPlayerSeat === obj;
    if (!isLocalOccupant) {
      // Non-host clients receive replicated seat occupancy from host; do not clear it locally.
      if (activeSession.isHostAuthority === false) {
        return;
      }
      // On Host, allow driving if a remote client is occupying this VehicleSeat
      if (vehicle && obj._occupiedUid) {
        const throttle = Math.max(-1, Math.min(1, Number(obj._remoteThrottle ?? 0) || 0));
        const steer = Math.max(-1, Math.min(1, Number(obj._remoteSteer ?? 0) || 0));
        obj._throttle = throttle;
        obj._steer = steer;
        speed += (throttle * p.maxSpeed - speed) * Math.min(1, dt * 3);
        const root = seatRoot(obj);
        const rot = root.rotation;
        const heading = rot.y - steer * p.turnSpeed * dt * (speed >= 0 ? 1 : -1) * Math.min(1, Math.abs(speed) / 5);
        const h = THREE.MathUtils.degToRad(heading);
        const rp = root.position;
        if (Math.abs(speed) > 0.01 || Math.abs(steer) > 0.01) {
          root.setRotation(rot.x, heading, rot.z);
          root.setPosition(rp.x - Math.sin(h) * speed * dt, rp.y, rp.z - Math.cos(h) * speed * dt);
        }
        return;
      }
      if (!obj._occupiedUid) {
        obj._occupied = false;
      }
      return;
    }

    if (!activeSession.localPlayerSitting && !vehicle) { leaveSeat(); return; }
    if (vehicle) {
      activeSession.localPlayerSitting = true; // movement keys drive the vehicle instead of standing the player up
      if (key('space')) { activeSession.localPlayerSitting = false; leaveSeat(); activeSession.onSitChangeCallbacks?.forEach(cb => cb(false)); return; }
      const throttle = (key('w', 'up') ? 1 : 0) - (key('s', 'down') ? 1 : 0);
      const steer = (key('d', 'right') ? 1 : 0) - (key('a', 'left') ? 1 : 0);
      obj._throttle = throttle; obj._steer = steer;

      if (activeSession.isHostAuthority === false) {
        const tNow = nowMs();
        if (throttle !== lastSentThrottle || steer !== lastSentSteer || ((throttle !== 0 || steer !== 0) && tNow - lastSentInputAt >= 50)) {
          lastSentThrottle = throttle;
          lastSentSteer = steer;
          lastSentInputAt = tNow;
          activeSession.sendClientCommand?.('VEHICLE_INPUT', { seatId: obj._id, throttle, steer });
        }
      } else {
        speed += (throttle * p.maxSpeed - speed) * Math.min(1, dt * 3);
        const root = seatRoot(obj);
        const rot = root.rotation;
        const heading = rot.y - steer * p.turnSpeed * dt * (speed >= 0 ? 1 : -1) * Math.min(1, Math.abs(speed) / 5);
        const h = THREE.MathUtils.degToRad(heading);
        const rp = root.position;
        root.setRotation(rot.x, heading, rot.z);
        root.setPosition(rp.x - Math.sin(h) * speed * dt, rp.y, rp.z - Math.cos(h) * speed * dt);
      }
    }
    const sp = obj.position; const sz = obj.size;
    const pl = localPlayerPos();
    if (vehicle || Math.abs(pl.x - sp.x) + Math.abs(pl.z - sp.z) > 2.5) {
      activeSession.teleportPlayerCallback?.({ x: sp.x, y: sp.y + sz.y / 2 + 2, z: sp.z });
    }
  };
  rt.tickers.add(tick);
  obj._onDestroyHooks.push(() => { rt.tickers.delete(tick); if (activeSession.localPlayerSeat === obj) leaveSeat(); });
};

/** Exposed so Player.local:sit(seat) can reuse the seat logic. */
export const seatLocalPlayer = (seat: any) => sitOn(seat);
export const unseatLocalPlayer = () => leaveSeat();

export const getActiveSeatStates = (): Array<{ seatId: string; occupied: boolean; occupiedUid: string | null }> => {
  const out: Array<{ seatId: string; occupied: boolean; occupiedUid: string | null }> = [];
  const rt = getRuntime();
  rt.seatIds.forEach(seatId => {
    const ent = activeSession.wrappedBlocksMap.get(seatId);
    if (ent && !ent._isDestroyed && ent._occupied) {
      out.push({ seatId, occupied: true, occupiedUid: ent._occupiedUid || null });
    }
  });
  return out;
};

export const applySeatStateUpdate = (seatId: string, occupied: boolean, occupiedUid: string | null) => {
  if (!seatId) return;
  const seatEnt = activeSession.wrappedBlocksMap.get(seatId);
  if (!seatEnt || seatEnt._isDestroyed) return;
  const myUid = activeSession.p2pManager?.getMyUid?.() || 'local';
  const wasLocalOccupant = activeSession.localPlayerSeat === seatEnt;
  if (occupied) getRuntime().seatIds.add(seatId);
  seatEnt._occupied = Boolean(occupied);
  seatEnt._occupiedUid = occupied ? (occupiedUid || null) : null;
  if (!occupied) {
    seatEnt._throttle = 0;
    seatEnt._steer = 0;
    seatEnt._remoteThrottle = 0;
    seatEnt._remoteSteer = 0;
  }
  if (wasLocalOccupant && (!occupied || (occupiedUid && occupiedUid !== myUid))) {
    const rt = getRuntime();
    activeSession.localPlayerSeat = null;
    activeSession.localPlayerSitting = false;
    activeSession.onSitChangeCallbacks?.forEach(cb => cb(false));
    rt.seatDismountAt = nowMs() + 1500;
    activeSession.onSeatChange?.(null);
    seatEnt._throttle = 0;
    seatEnt._steer = 0;
    if (!seatEnt._isDestroyed) seatEnt._fireEvent?.('dismounted', activeSession.localPlayerInstance);
    emitPlayerEvent('seated', false, seatEnt);
  }
};

// ---- Platform (optional patrol path) -------------------------------------------------------------------------------

const installPlatform = (obj: any, block: any) => {
  const rt = getRuntime();
  const p = vprops(block);
  let idx = 0;
  const path = (): Vec[] => (Array.isArray(p.path) ? p.path : []);
  defineProp(obj, 'speed', () => numOr(p.speed, 8), v => { p.speed = Math.max(0, numOr(v, 8)); });
  defineMethod(obj, 'setPath', (points: any, speed?: any) => {
    const list = luaToJs(points);
    p.path = (Array.isArray(list) ? list : []).map((q: any) => { const t = toVec3(q); return { x: t.x, y: t.y, z: t.z }; });
    if (speed !== undefined) p.speed = Math.max(0, numOr(speed, 8));
    idx = 0;
  });
  const tick = (dt: number) => {
    if (activeSession.isHostAuthority === false) return;
    const pts = path();
    if (obj._isDestroyed || pts.length === 0) return;
    const cur = obj.position;
    const tgt = pts[idx % pts.length];
    const dx = tgt.x - cur.x, dy = tgt.y - cur.y, dz = tgt.z - cur.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const step = numOr(p.speed, 8) * dt;
    if (dist <= step || dist < 0.01) {
      obj.setPosition(tgt.x, tgt.y, tgt.z);
      idx = p.loop === false ? Math.min(idx + 1, pts.length - 1) : (idx + 1) % pts.length;
      obj._fireEvent('reachedtarget', idx);
    } else {
      obj.setPosition(cur.x + (dx / dist) * step, cur.y + (dy / dist) * step, cur.z + (dz / dist) * step);
    }
  };
  rt.tickers.add(tick);
  obj._onDestroyHooks.push(() => rt.tickers.delete(tick));
};

// ---- Capture the flag -----------------------------------------------------------------------------------------------

const teamAccessors = (obj: any, block: any) => {
  defineProp(obj, 'team', () => toTeamObject((obj._raw || block).teamName), v => {
    const t = toTeamObject(v);
    const nextTeamName = t ? t.name : (typeof v === 'string' ? v : undefined);
    const col = t?.color;
    if (typeof obj._commitPatch === 'function') {
      obj._commitPatch({
        teamName: nextTeamName,
        ...(col && obj._raw?.className ? { color: resolveColorHex(col, obj._raw.color || '#cccccc') } : {})
      });
    } else {
      block.teamName = nextTeamName;
      if (col && obj._raw.className) obj.setColor?.(col);
    }
  });
};

const installFlag = (obj: any, block: any) => {
  const rt = getRuntime();
  teamAccessors(obj, block);
  rt.flagIds.add(obj._id);
  const home = { x: block.x, y: block.y, z: block.z };
  obj._flagState = { carrier: null as any, home };
  defineProp(obj, 'carrier', () => obj._flagState.carrier, undefined);
  defineProp(obj, 'home', () => createVec3(home.x, home.y, home.z), v => { const t = toVec3(v); home.x = t.x; home.y = t.y; home.z = t.z; });
  obj._returnFlag = (reason: string) => {
    obj._flagState.carrier = null;
    obj.setPosition(home.x, home.y, home.z);
    obj._fireEvent('returned', reason);
  };
  defineMethod(obj, 'return', () => obj._returnFlag('script'));
  const tick = () => {
    if (activeSession.isHostAuthority === false || obj._isDestroyed) return;
    const st = obj._flagState;
    if (st.carrier) {
      const carrierPlr = st.carrier;
      if (!carrierPlr || (carrierPlr.health !== undefined && carrierPlr.health <= 0)) {
        obj._returnFlag('dropped');
        return;
      }
      const pl = carrierPlr.position || localPlayerPos();
      const carrierTeam = carrierPlr.team?.name;
      obj.setPosition(pl.x, pl.y + 3.2, pl.z);
      rt.flagStandIds.forEach(id => {
        const stand = activeSession.wrappedBlocksMap.get(id);
        if (!stand || stand._isDestroyed) return;
        if (stand._raw.teamName && stand._raw.teamName === carrierTeam) {
          const sp = stand.position;
          if (Math.sqrt((sp.x - pl.x) ** 2 + (sp.z - pl.z) ** 2) <= 4.5 && Math.abs(sp.y - pl.y) < 6 && st.carrier) {
            const t = toTeamObject(carrierTeam);
            t?.addScore?.(1);
            st.carrier = null;
            obj.setPosition(home.x, home.y, home.z);
            obj._fireEvent('captured', carrierPlr, stand);
            stand._fireEvent('captured', carrierPlr, obj);
          }
        }
      });
      return;
    }
    const fp = obj.position;
    const allPlayers = playerRegistry.getAll();
    const candidates = allPlayers.length > 0 ? allPlayers : (activeSession.localPlayerInstance ? [activeSession.localPlayerInstance] : []);
    for (const candidate of candidates) {
      if (!candidate || (candidate.health !== undefined && candidate.health <= 0)) continue;
      const pl = candidate === activeSession.localPlayerInstance ? localPlayerPos() : candidate.position;
      if (!pl) continue;
      const candTeam = candidate === activeSession.localPlayerInstance ? localTeamName() : candidate.team?.name;
      if (Math.sqrt((fp.x - pl.x) ** 2 + (fp.z - pl.z) ** 2) <= 3.5 && Math.abs(fp.y - pl.y) < 6) {
        if (block.teamName && block.teamName === candTeam) continue; // own flag cannot be picked up
        st.carrier = candidate;
        obj._fireEvent('pickedup', candidate);
        break;
      }
    }
  };
  rt.tickers.add(tick);
  obj._onDestroyHooks.push(() => rt.tickers.delete(tick));
};

const installFlagStand = (obj: any, block: any) => {
  const rt = getRuntime();
  teamAccessors(obj, block);
  rt.flagStandIds.add(obj._id);
};

// ---------------------------------------------------------------------------------------------------------------
// Spawn dispatch (World:spawn / Instance.new for the extended types)
// ---------------------------------------------------------------------------------------------------------------

let CTX: ExtendedCtx | null = null;

const VIRTUAL_TYPES: Record<string, string> = {
  intvalue: 'IntValue', numbervalue: 'NumberValue', stringvalue: 'StringValue', boolvalue: 'BoolValue',
  vector3value: 'Vector3Value', colorvalue: 'ColorValue', objectvalue: 'ObjectValue',
  sound: 'Sound', zone: 'Zone', forcefield: 'ForceField', clickdetector: 'ClickDetector',
  texture: 'Texture', decal: 'Texture', specialmesh: 'SpecialMesh', blockmesh: 'BlockMesh', cylindermesh: 'CylinderMesh',
  hat: 'Hat', shirt: 'Shirt', pants: 'Pants', shirtgraphic: 'ShirtGraphic', face: 'Face', bodycolors: 'BodyColors',
  charactermesh: 'CharacterMesh', skin: 'Skin', selectionbox: 'SelectionBox',
  screengui: 'ScreenGui', frame: 'Frame', textlabel: 'TextLabel', textbutton: 'TextButton', button: 'TextButton', textbox: 'TextBox', imagelabel: 'ImageLabel',
  imagebutton: 'ImageButton', billboardgui: 'BillboardGui', billboard: 'BillboardGui', message: 'Message', hint: 'Hint'
};

interface PartAlias { shape: string; className: string; defaults: Record<string, any> }
const PART_ALIASES: Record<string, PartAlias> = {
  wedge: { shape: 'ramp', className: 'Wedge', defaults: {} },
  cornerwedge: { shape: 'wedge_corner', className: 'CornerWedge', defaults: {} },
  seat: { shape: 'chair', className: 'Seat', defaults: { size: { x: 2, y: 1, z: 2 } } },
  vehicleseat: { shape: 'chair', className: 'VehicleSeat', defaults: { size: { x: 2, y: 1, z: 2 } } },
  platform: { shape: 'cube', className: 'Platform', defaults: { size: { x: 8, y: 1, z: 8 } } },
  flag: { shape: 'cube', className: 'Flag', defaults: { size: { x: 1, y: 4, z: 0.4 }, color: '#ffffff' } },
  flagstand: { shape: 'cube', className: 'FlagStand', defaults: { size: { x: 4, y: 0.5, z: 4 }, color: '#888888' } },
  configuration: { shape: 'folder', className: 'Configuration', defaults: {} }
};

/** Converts a spawn property value to something JSON-safe (vectors/colors become plain data). */
const sanitizeProp = (v: any, depth = 0): any => {
  if (v === null || v === undefined || depth > 6) return undefined;
  if (typeof v === 'function') return undefined;
  if (typeof v !== 'object') return v;
  if (v._isVec3) return { x: v.x, y: v.y, z: v.z };
  if (v._isColor) return v.toHex();
  if (v._isEntity) return undefined;
  if (Array.isArray(v)) return v.map(i => sanitizeProp(i, depth + 1));
  const out: Record<string, any> = {};
  Object.keys(v).forEach(k => { const s = sanitizeProp(v[k], depth + 1); if (s !== undefined) out[k] = s; });
  return out;
};

const fireChildAdded = (ent: any) => {
  const par = ent.parent;
  if (!par || !CTX) return;
  if (par === CTX.World) emitWorldEvent('childadded', ent);
  else par._fireEvent?.('childadded', ent);
};

const spawnVirtual = (className: string, props: any) => {
  const ctx = CTX!;
  const lower = className.toLowerCase();
  const parentArg = props.parent ?? props.Parent;
  const vp: Record<string, any> = {};
  Object.keys(props).forEach(k => {
    if (k === 'parent' || k === 'Parent' || k === 'name' || k === 'Name') return;
    const s = sanitizeProp(props[k]);
    if (s !== undefined) vp[k] = s;
  });
  if (props.adornee?._id) vp.adorneeId = props.adornee._id;
  delete vp.adornee;
  if (lower === 'objectvalue') vp.__ref = props.value ?? null;

  const block: any = {
    id: rid('v'),
    name: props.name ? String(props.name) : className,
    type: 'Folder',
    className,
    isVirtual: true,
    x: 0, y: 0, z: 0,
    color: '#ffffff',
    scale: [1, 1, 1],
    rotation: [0, 0, 0],
    solid: false,
    vprops: vp
  };
  if (lower === 'zone') {
    const pos = props.position ? toVec3(props.position, { x: 0, y: 1, z: 0 }) : { x: 0, y: 1, z: 0 };
    const size = props.size ? toVec3(props.size, { x: 10, y: 10, z: 10 }) : { x: 10, y: 10, z: 10 };
    block.x = pos.x; block.y = pos.y; block.z = pos.z;
    block.scale = [size.x, size.y, size.z];
    delete vp.position; delete vp.size;
  }
  if (parentArg && parentArg !== ctx.World) {
    if (parentArg._raw?.id) block.parentId = parentArg._raw.id;
    else if (parentArg === ctx.InitialItems) block.parentId = 'InitialItems';
    else if (typeof parentArg === 'object') block.__vparent = parentArg; // consumed by wrapEntity
  }
  const ent = ctx.wrapEntity(block);
  fireChildAdded(ent);
  return ent;
};

const extendedSpawn = (rawType: string, lowerRaw: string, props: any, _propsArg: any): any => {
  const ctx = CTX!;
  const lower = lowerRaw.replace(/[\s_-]/g, '');
  if (lower === 'team') return ctx.Teams.create(props.name ?? 'Team', props.color, props.autoHide);
  if (VIRTUAL_TYPES[lower]) return spawnVirtual(VIRTUAL_TYPES[lower], props);
  const alias = PART_ALIASES[lower];
  if (alias) {
    const merged: Record<string, any> = { name: PART_ALIASES[lower].className, ...alias.defaults, ...props, className: alias.className };
    const ent = ctx.World.spawn(alias.shape, merged);
    if (props.team !== undefined && 'team' in ent) ent.team = props.team;
    if (props.path !== undefined && ent.setPath) ent.setPath(props.path, props.speed);
    if (props.interactRadius !== undefined) ent.setInteractRadius(props.interactRadius);
    return ent;
  }
  void rawType;
  return undefined;
};

// ---------------------------------------------------------------------------------------------------------------
// Network request / respond envelopes
// ---------------------------------------------------------------------------------------------------------------

export const handleNetworkEnvelope = (sender: string, name: string, data: any, senderUid?: string): boolean => {
  if (!data || typeof data !== 'object') return false;
  const rt = getRuntime();
  if (name === '__bricklaRes' && data.id) {
    const pending = rt.pendingRequests.get(data.id);
    if (pending) {
      clearTimeout(pending.timer);
      rt.pendingRequests.delete(data.id);
      callLuaCallback(pending.cb, data.data, sender);
    }
    return true;
  }
  if (data.__bricklaReq) {
    const reqId = data.__bricklaReq;
    const respond = bindMethod(null, (response: any) => {
      const payload = { id: reqId, data: luaToJs(response) };
      if (senderUid && activeSession.sendNetworkMessageToUid) {
        activeSession.sendNetworkMessageToUid(senderUid, '__bricklaRes', payload);
      } else {
        activeSession.sendNetworkMessage?.('__bricklaRes', payload);
      }
    });
    (activeSession.networkListeners[name] || []).slice().forEach(cb => callLuaCallback(cb, data.data, sender, respond));
    return true;
  }
  return false;
};

// ---------------------------------------------------------------------------------------------------------------
// installExtendedApi
// ---------------------------------------------------------------------------------------------------------------

const SKY_FACES = ['bk', 'dn', 'ft', 'lf', 'rt', 'up'] as const;

export const installExtendedApi = (ctx: ExtendedCtx) => {
  CTX = ctx;
  const { World, Players, localPlayer, localChar, Sound, Network, Input, Gui } = ctx;
  const rt = getRuntime();

  // ---- World additions -------------------------------------------------------------------------------------------
  World.findByType = bindMethod(World, (typeArg: any) => {
    const t = String(typeArg ?? '').toLowerCase();
    if (!t) return [];
    return activeSession.activeWrappedBlocks.filter(b => !b._isDestroyed && (b.isA?.(t) || String(b._raw.shape || '').toLowerCase() === t));
  });
  World.FindByType = World.findByType;
  World.getChildren = bindMethod(World, () =>
    activeSession.activeWrappedBlocks.filter(b => !b._isDestroyed && !b._raw.parentId && !b._virtualParent));
  World.GetChildren = World.getChildren;
  World.bindToRender = bindMethod(World, (name: any, priority: any, fn: any) => {
    if (typeof fn !== 'function') return;
    registerCallbackScope(fn);
    const n = String(name ?? '');
    rt.renderBindings = rt.renderBindings.filter(b => b.name !== n);
    rt.renderBindings.push({ name: n, priority: numOr(priority, 0), fn });
    rt.renderBindings.sort((a, b) => a.priority - b.priority);
  });
  World.BindToRender = World.bindToRender;
  World.unbindFromRender = bindMethod(World, (name: any) => {
    const n = String(name ?? '');
    rt.renderBindings = rt.renderBindings.filter(b => b.name !== n);
  });
  World.UnbindFromRender = World.unbindFromRender;

  // ---- Players ---------------------------------------------------------------------------------------------------
  Players.get = Players.find;
  Players.Get = Players.find;
  const playersOn = bindMethod(Players, (evt: any, cb: any) => {
    const e = String(evt ?? '').toLowerCase();
    if (typeof cb !== 'function') return undefined;
    registerCallbackScope(cb);
    const isJoin = e === 'join' || e === 'added' || e === 'playeradded';
    const isLeave = e === 'leave' || e === 'removing' || e === 'playerremoving';
    const isChat = e === 'chatted' || e === 'chat';
    if (isChat) {
      return Players.Chatted?.connect(cb);
    }
    const list = isJoin ? (activeSession.playerAddedSignals ||= [])
      : isLeave ? (activeSession.playerRemovingSignals ||= []) : null;
    if (!list) return undefined;
    list.push(cb);
    if (isJoin) {
      const existing = Players.getPlayers?.() || playerRegistry.getAll();
      existing.forEach((p: any) => {
        callLuaCallback(cb, p, Boolean(activeSession._migratingStartup));
      });
    }
    const disconnect = () => { const i = list.indexOf(cb); if (i >= 0) list.splice(i, 1); };
    return { disconnect, Disconnect: disconnect };
  });
  Players.on = playersOn;
  Players.On = playersOn;

  // ---- Player.local events / control -------------------------------------------------------------------------------
  [localPlayer, localChar].filter(Boolean).forEach(target => {
    const onPlayerEvent = bindMethod(target, (evt: any, cb: any) => {
      const e = String(evt ?? '').toLowerCase();
      if (!e || typeof cb !== 'function') return undefined;
      registerCallbackScope(cb);
      if (e === 'chatted' || e === 'chat') {
        if (target.Chatted?.connect) return target.Chatted.connect(cb);
      }
      const list = (rt.playerEvents[e] ||= []);
      list.push(cb);
      const disconnect = () => { const i = list.indexOf(cb); if (i >= 0) list.splice(i, 1); };
      return { disconnect, Disconnect: disconnect };
    });
    const offPlayerEvent = bindMethod(target, (evt: any, cb: any) => {
      const list = rt.playerEvents[String(evt ?? '').toLowerCase()] || [];
      const i = list.indexOf(cb);
      if (i >= 0) list.splice(i, 1);
    });
    target.on = onPlayerEvent; target.On = onPlayerEvent; target.off = offPlayerEvent; target.Off = offPlayerEvent;
  });

  // keep health events accurate for Lua-originated changes + respect forceFields for damage
  const wrapAfter = (name: string, guard?: () => boolean) => {
    const orig = localPlayer[name];
    if (typeof orig !== 'function') return;
    localPlayer[name] = bindMethod(localPlayer, (...args: any[]) => {
      if (guard && guard()) return;
      orig(...args);
      notifyLocalHealth();
    });
  };
  wrapAfter('takeDamage', isLocalForceFielded);
  wrapAfter('heal');
  wrapAfter('setHealth');
  wrapAfter('kill');
  localPlayer.TakeDamage = localPlayer.takeDamage;
  localPlayer.Heal = localPlayer.heal;
  localPlayer.SetHealth = localPlayer.setHealth;
  localPlayer.Kill = localPlayer.kill;

  const origRespawn = localPlayer.respawn;
  localPlayer.respawn = bindMethod(localPlayer, () => {
    origRespawn?.();
    onPlayerRespawned();
  });
  localPlayer.Respawn = localPlayer.respawn;

  Object.defineProperty(localPlayer, 'sitState', {
    get: () => (activeSession.localPlayerSitting ? 'seated' : 'standing'),
    enumerable: true, configurable: true
  });
  Object.defineProperty(localPlayer, 'seat', { get: () => activeSession.localPlayerSeat ?? null, enumerable: true, configurable: true });

  localPlayer.sit = bindMethod(localPlayer, (seat?: any) => {
    if (seat && seat._isEntity) { seatLocalPlayer(seat); return; }
    if (activeSession.localPlayerSitting) return;
    activeSession.localPlayerSitting = true;
    activeSession.onSitChangeCallbacks?.forEach(cb => cb(true));
    emitPlayerEvent('seated', true, null);
  });
  localPlayer.stand = bindMethod(localPlayer, () => {
    if (!activeSession.localPlayerSitting && !activeSession.localPlayerSeat) return;
    if (activeSession.localPlayerSeat) unseatLocalPlayer();
    else {
      activeSession.localPlayerSitting = false;
      activeSession.onSitChangeCallbacks?.forEach(cb => cb(false));
      emitPlayerEvent('seated', false, null);
    }
  });
  localPlayer.jump = bindMethod(localPlayer, () => {
    if (activeSession.localPlayerSeat || activeSession.localPlayerSitting) {
      leaveSeat();
    }
    const body = activeSession.physicsEngine?.playerBody;
    if (body) {
      body.wakeUp?.();
      body.velocity.y = (numOr(activeSession.localPlayerJumpPower, 50) / 50) * 8.5;
    }
    emitPlayerEvent('jumped');
  });

  localPlayer.setShirt = bindMethod(localPlayer, (id: any) => { applyClothing('shirt', id); });
  localPlayer.setPants = bindMethod(localPlayer, (id: any) => { applyClothing('pants', id); });
  localPlayer.setHat = bindMethod(localPlayer, (id: any) => { applyHat(id); });
  localPlayer.setFace = bindMethod(localPlayer, (id: any) => { applyFace(id); });
  localPlayer.setBodyColors = bindMethod(localPlayer, (cfg: any) => { emitCosmetics(bodyColorsPatch(cfg)); });

  // ---- Sound global (returns the Sound instance so it can be stopped) ----------------------------------------------
  Sound.play = bindMethod(Sound, (idArg: any, volArg?: any, pitchArg?: any, loopedArg?: any) => {
    const raw = String(idArg ?? '').trim();
    if (!raw) {
      ctx.logOutput(`[Warn] Sound.play: no sound asset specified`);
      return null;
    }
    const clean = raw.replace(/^#/, '').trim();
    const isDirectUrl = /^(https?:|data:|blob:)/i.test(clean) || clean.includes('://');
    if (isDirectUrl) {
      ctx.logOutput(`[Warn] Sound.play: external URLs are not allowed ("${raw}"). Only Brickla Asset IDs are permitted (e.g. "1/123" or "2/123").`);
      return null;
    }
    const idPart = clean.startsWith('1/') || clean.startsWith('2/') ? clean.slice(2).trim() : clean;
    if (!/^\d+$/.test(idPart)) {
      ctx.logOutput(`[Warn] Sound.play: invalid asset id "${raw}" (letters are not allowed in script asset IDs)`);
      return null;
    }

    const playGen = activeSession.sessionGeneration ?? 0;
    const capturedScope = activeSession.scriptExecutionScope;
    const vol = volArg !== undefined ? numOr(volArg, 1) : 1;
    const pitch = pitchArg !== undefined ? numOr(pitchArg, 1) : 1;
    const looped = Boolean(loopedArg);

    const s = World.spawn('sound', {
      soundId: raw,
      volume: vol,
      pitch: pitch,
      looped: looped
    });
    if (s?._raw) {
      (s._raw as any)._soundScope = capturedScope;
    }
    s.on('ended', () => { if (!s.looped) s.destroy(); });

    resolveBricklaAsset(raw).then(url => {
      if ((activeSession.sessionGeneration ?? 0) !== playGen || activeSession.isRuntimeActive === false || s?._isDestroyed) {
        s?.destroy?.();
        return;
      }
      if (url) {
        const prevScope = activeSession.scriptExecutionScope;
        if (capturedScope) activeSession.scriptExecutionScope = capturedScope;
        try {
          s.play();
        } finally {
          activeSession.scriptExecutionScope = prevScope;
        }
      } else {
        ctx.logOutput(`[Warn] Sound.play: could not resolve sound asset "${raw}"`);
        s.destroy();
      }
    }).catch(err => {
      if ((activeSession.sessionGeneration ?? 0) !== playGen || activeSession.isRuntimeActive === false) return;
      ctx.logOutput(`[Warn] Sound.play: error resolving asset "${raw}": ${err?.message || err}`);
      s.destroy();
    });

    return s;
  });
  Sound.Play = Sound.play;
  const stopAllSoundsFn = bindMethod(Sound, () => {
    const callScope = activeSession.scriptExecutionScope;
    activeSession.activeWrappedBlocks
      .filter(b => !b._isDestroyed && (b._raw.className === 'Sound' || b._raw.type === 'Sound' || b._raw.shape === 'sound'))
      .forEach(b => b.stop());
    activeSession.activeAudioElements?.forEach((entry: any) => {
      try {
        cancelPendingAudio(entry.audio);
        entry.audio?.pause();
        entry.audio.currentTime = 0;
      } catch {}
    });
    if (callScope === 'server' && activeSession.isHostAuthority !== false) {
      activeSession.sendNetworkMessage?.('SOUND_SYNC', { op: 'stopAll' });
    }
  });
  Sound.stopAll = stopAllSoundsFn;
  Sound.StopAll = stopAllSoundsFn;
  Sound.stop = stopAllSoundsFn;
  Sound.Stop = stopAllSoundsFn;

  // ---- Network:request ------------------------------------------------------------------------------------------------
  Network.request = bindMethod(Network, (nameArg: any, dataArg: any, cb: any, timeoutArg?: any) => {
    const name = String(nameArg ?? '');
    if (!name) return;
    if (isReservedNetChannel(name)) {
      pushDevConsoleLog(
        `[Warn] [Network] Channel "${name}" uses reserved prefix "__brk." and was ignored.`,
        'warning',
        activeSession.scriptExecutionScope || 'client',
        activeSession.scriptExecutionName
      );
      return;
    }
    if (typeof cb === 'function') registerCallbackScope(cb);
    const timeoutMs = Math.max(100, numOr(timeoutArg, 5) * 1000);
    const reqGen = activeSession.sessionGeneration ?? 0;
    const reqId = rid('req');
    const payload = luaToJs(dataArg);
    let resolved = false;
    const timer = setTimeout(() => {
      if (resolved) return;
      resolved = true;
      if ((activeSession.sessionGeneration ?? 0) !== reqGen || activeSession.isRuntimeActive === false) return;
      if (rt.pendingRequests.delete(reqId)) {
        callLuaCallback(cb, undefined, 'timeout');
      }
    }, timeoutMs);
    activeSession.activeTimers.push(timer);
    rt.pendingRequests.set(reqId, {
      cb: (...args: any[]) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timer);
        if ((activeSession.sessionGeneration ?? 0) !== reqGen || activeSession.isRuntimeActive === false) return;
        callLuaCallback(cb, ...args);
      },
      timer
    });
    // local listeners answer first (also makes single-player testing work)
    const respondLocal = bindMethod(null, (response: any) => {
      const p = rt.pendingRequests.get(reqId);
      if (!p) return;
      clearTimeout(p.timer);
      rt.pendingRequests.delete(reqId);
      callLuaCallback(p.cb, luaToJs(response), localPlayer.name);
    });
    (activeSession.networkListeners[name] || []).slice().forEach(l => callLuaCallback(l, payload, localPlayer.name, respondLocal));
    activeSession.sendNetworkMessage?.(name, { __bricklaReq: reqId, data: payload });
  });
  Network.Request = Network.request;

  // ---- Mouse alias -------------------------------------------------------------------------------------------------------
  const Mouse: any = { _id: 'Mouse', toString: () => '[Mouse]' };
  const mouseHit = () => Input.getMouseHit();
  defineProp(Mouse, 'x', () => activeSession.mouseState.x, undefined);
  defineProp(Mouse, 'y', () => activeSession.mouseState.y, undefined);
  defineProp(Mouse, 'hit', () => { const h = mouseHit(); return h ? (h.position ?? h.point) : undefined; }, undefined);
  defineProp(Mouse, 'target', () => { const h = mouseHit(); return h ? (h.entity ?? undefined) : undefined; }, undefined);
  defineProp(Mouse, 'normal', () => { const h = mouseHit(); return h ? h.normal : undefined; }, undefined);
  defineProp(Mouse, 'isDown', () => Input.isMouseDown(), undefined);
  Mouse.on = Input.on;
  Mouse.On = Input.on;
  Mouse.getHit = bindMethod(Mouse, () => mouseHit());
  Mouse.GetHit = Mouse.getHit;

  // ---- Sky ---------------------------------------------------------------------------------------------------------------------
  const Sky: any = { _id: 'SkySystem', toString: () => '[Sky]' };
  const sky = () => (activeSession.sky ||= {});
  const publishSky = () => {
    const s = sky();
    activeSession.onSkyChange?.({ bk: s.bk, dn: s.dn, ft: s.ft, lf: s.lf, rt: s.rt, up: s.up });
    s.onChangeCallbacks?.forEach(cb => cb());
    activeSession.lighting.onChangeCallbacks?.forEach(cb => cb());
  };
  const setFace = async (face: typeof SKY_FACES[number], value: any) => {
    const raw = String(value ?? '').trim();
    const s = sky();
    if (!raw) { s[face] = undefined; publishSky(); return; }
    const url = await resolveAssetUrl(raw);
    if (url) { s[face] = url; publishSky(); }
  };
  const faceName: Record<string, typeof SKY_FACES[number]> = { Bk: 'bk', Dn: 'dn', Ft: 'ft', Lf: 'lf', Rt: 'rt', Up: 'up' };
  Object.keys(faceName).forEach(suffix => {
    const face = faceName[suffix];
    ['skybox', 'Skybox'].forEach(prefix => {
      Object.defineProperty(Sky, `${prefix}${suffix}`, {
        get: () => sky()[face] ?? '',
        set: (v: any) => { setFace(face, v); },
        enumerable: true, configurable: true
      });
    });
  });
  Sky.setSkybox = bindMethod(Sky, (urls: any) => {
    const t = luaToJs(urls);
    if (Array.isArray(t)) { SKY_FACES.forEach((f, i) => { if (t[i] !== undefined) setFace(f, t[i]); }); return; }
    if (t && typeof t === 'object') {
      Object.keys(t).forEach(k => {
        const f = k.toLowerCase().replace(/^skybox/, '').slice(0, 2) as typeof SKY_FACES[number];
        if ((SKY_FACES as readonly string[]).includes(f)) setFace(f, t[k]);
      });
    }
  });
  Sky.SetSkybox = Sky.setSkybox;
  Sky.clear = bindMethod(Sky, () => { activeSession.sky = { onChangeCallbacks: sky().onChangeCallbacks }; publishSky(); });
  Sky.Clear = Sky.clear;

  // ---- Modules ----------------------------------------------------------------------------------------------------------------
  const Modules: any = { _id: 'ModulesSystem' };
  Modules.register = bindMethod(Modules, (name: any, valueOrFactory: any) => {
    const n = String(name ?? '').trim();
    if (!n) return;
    if (valueOrFactory && (typeof valueOrFactory === 'function' || typeof valueOrFactory === 'object')) {
      registerCallbackScope(valueOrFactory);
    }
    const isFn = typeof valueOrFactory === 'function' && /^function:\s*0x/i.test(String(valueOrFactory));
    rt.modules.set(n, { value: isFn ? undefined : valueOrFactory, factory: isFn ? valueOrFactory : null, loaded: !isFn });
  });
  Modules.Register = Modules.register;
  Modules.require = bindMethod(Modules, (name: any) => {
    const n = String(name ?? '').trim();
    const m = rt.modules.get(n);
    if (!m) { ctx.logOutput(`[Warn] Modules.require: module "${n}" is not registered`); return undefined; }
    if (!m.loaded) {
      m.loaded = true; // set first so circular requires do not recurse forever
      m.value = callLuaCallback(m.factory);
    }
    return m.value;
  });
  Modules.Require = Modules.require;
  Modules.has = bindMethod(Modules, (name: any) => rt.modules.has(String(name ?? '').trim()));

  // ---- Selection -------------------------------------------------------------------------------------------------------------
  const Selection: any = { _id: 'SelectionSystem' };
  Selection.clear = bindMethod(Selection, () => {
    const rt = getRuntime();
    if (rt.selection) {
      try { rt.selection.destroy?.(); } catch {}
    }
    rt.selection = null;
    return undefined;
  });
  Selection.set = bindMethod(Selection, (ent: any, color?: any) => {
    Selection.clear();
    if (!ent || !ent._isEntity || ent._raw?.isVirtual) return undefined;
    const box = World.spawn('selectionBox', { parent: ent, color: color ? resolveColorHex(color, '#00e5ff') : '#00e5ff' });
    getRuntime().selection = box;
    return box;
  });
  Selection.get = bindMethod(Selection, () => {
    const box = getRuntime().selection;
    if (!box || box._isDestroyed) return undefined;
    return box.parent ?? undefined;
  });
  Selection.Clear = Selection.clear; Selection.Set = Selection.set; Selection.Get = Selection.get;

  // ---- Instance.new ----------------------------------------------------------------------------------------------------------
  const Instance: any = { _id: 'InstanceFactory' };
  Instance.new = bindMethod(Instance, (type: any, parent?: any) => World.spawn(type, parent ? { parent } : {}));
  Instance.New = Instance.new;
  Instance.create = Instance.new;

  return {
    spawn: extendedSpawn,
    globals: {
      Instance,
      Sky,
      Mouse,
      Modules,
      Selection
    } as Record<string, any>
  };
};
