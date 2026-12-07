import test from 'node:test';
import assert from 'node:assert/strict';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';

// Provide minimal browser-safe shims when importing runtime modules in Node/Bun
if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = globalThis;
}
if (!(globalThis as any).window.location) {
  (globalThis as any).window.location = { search: '', hostname: 'localhost', href: 'http://localhost/' };
}
if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null,
    createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {} })
  };
}
if (typeof (globalThis as any).localStorage === 'undefined') {
  const mem = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); }
  };
}

import { createBlockUpdateApplier, type BlockPatchMessage, type BlockXformEntry } from '../src/runtime/blockReplication';
import { PlayerStateStore, playerStateStore } from '../src/runtime/playerStateStore';
import { encodeNetArgs, decodeNetArgs, isReservedNetChannel, type CodecDeps } from '../src/api/networkCodec';
import { isMovementPlausible, createRateLimiter } from '../src/api/antiCheat';
import { ScriptReplicationService, classifyScriptBlock, type ScriptSyncPacket } from '../src/services/scriptReplicationService';
import { P2PManager, stripServerScriptSources, type P2PMessage } from '../src/services/p2pService';
import { PhysicsEngine, isBlockPinned } from '../Engine/PhysicsEngine';
import {
  activeSession,
  computeHostAuthority,
  createGameApi,
  createRaycastResult,
  createRemotePlayerProxy,
  createVec3,
  dispatchEntityClick,
  dispatchEntityInteract,
  dispatchEntityMouseDown,
  dispatchEntityMouseUp,
  dispatchEntityTouched,
  resetRuntimeSession
} from '../src/api/GameApiBridge';
import {
  applySeatStateUpdate,
  gateEntityPointer,
  getActiveSeatStates,
  isLocalForceFieldVisible,
  isPlayerForceFieldedByUid,
  isPlayerForceFieldVisibleByUid,
  resetExtendedRuntime,
  seatLocalPlayer,
  unseatLocalPlayer
} from '../src/api/extendedApi';
import { playerRegistry } from '../src/api/playersApi';
import type { Block } from '../src/types';

function makeBlock(overrides: Partial<Block> = {}): Block {
  return {
    id: overrides.id || 'blk_1',
    name: overrides.name || 'Part',
    type: overrides.type || 'Block',
    shape: overrides.shape || 'cube',
    x: overrides.x ?? 0,
    y: overrides.y ?? 2,
    z: overrides.z ?? 0,
    scale: overrides.scale || [2, 2, 2],
    color: overrides.color || '#3366ff',
    rotation: overrides.rotation || [0, 0, 0],
    pinned: overrides.pinned ?? true,
    solid: overrides.solid ?? true,
    ...overrides
  };
}

// ============================================================================
// 1. BLOCK REPLICATION & REVISION PARITY
// ============================================================================
test('blockReplication: maintains exact Host/Client rev parity across all mutation paths', () => {
  let hostBlocks: Block[] = [makeBlock({ id: 'b1', color: '#111111', x: 0, y: 1, z: 0 })];
  let clientBlocks: Block[] = [{ ...hostBlocks[0] }];

  const sentFull: Array<{ action: 'add' | 'update' | 'delete'; block: Block }> = [];
  const sentPatches: BlockPatchMessage[] = [];
  const sentXforms: BlockXformEntry[] = [];
  const requestedMissing: string[][] = [];

  const hostApplier = createBlockUpdateApplier({
    getBlocks: () => hostBlocks,
    setBlocksArray: (next) => { hostBlocks = next; },
    setReactBlocks: (u) => { hostBlocks = u(hostBlocks); },
    getWrapped: () => undefined,
    deleteWrapped: () => {},
    wrapEntity: undefined,
    getMeshGroup: () => undefined,
    getPhysicsEngine: () => undefined,
    sendFullBlockUpdate: (action, block) => { sentFull.push({ action, block }); },
    sendPatchUpdate: (patch) => { sentPatches.push(patch); },
    queueXformUpdate: (entry) => { sentXforms.push(entry); }
  });

  const clientApplier = createBlockUpdateApplier({
    getBlocks: () => clientBlocks,
    setBlocksArray: (next) => { clientBlocks = next; },
    setReactBlocks: (u) => { clientBlocks = u(clientBlocks); },
    getWrapped: () => undefined,
    deleteWrapped: () => {},
    wrapEntity: undefined,
    getMeshGroup: () => undefined,
    getPhysicsEngine: () => undefined,
    requestMissingBlocks: (ids) => { requestedMissing.push(ids); }
  });

  // 1a) No-op update must NOT bump rev or send anything
  hostApplier.applyLocalMutation('update', { ...hostBlocks[0] });
  assert.equal(hostApplier.getBlockRev('b1'), 0);
  assert.equal(sentPatches.length, 0);
  assert.equal(sentFull.length, 0);

  // 1b) Transform-only update routes to BLOCK_XFORM and must NOT desync revByBlockId
  hostApplier.applyLocalMutation('update', { ...hostBlocks[0], x: 5, y: 3, z: -2 }, { transformOnly: true });
  assert.equal(sentXforms.length, 1);
  assert.equal(hostApplier.getBlockRev('b1'), 0);
  clientApplier.applyIncomingXforms(sentXforms);
  assert.equal(clientBlocks[0].x, 5);
  assert.equal(clientApplier.getBlockRev('b1'), hostApplier.getBlockRev('b1'));

  // 1c) Small property diff (<= 6 fields) sends BLOCK_PATCH { set } and bumps rev on both
  hostApplier.applyLocalMutation('update', { ...hostBlocks[0], color: '#ff0000', transparency: 0.5 });
  assert.equal(sentPatches.length, 1);
  assert.equal(sentPatches[0].rev, 1);
  clientApplier.applyIncomingPatch(sentPatches[0]);
  assert.equal(clientBlocks[0].color, '#ff0000');
  assert.equal(clientApplier.getBlockRev('b1'), hostApplier.getBlockRev('b1'));

  // 1d) Large multi-field update (> 6 fields) sends BLOCK_PATCH { full } keeping rev parity
  hostApplier.applyLocalMutation('update', {
    ...hostBlocks[0],
    color: '#00ff00',
    transparency: 0.2,
    opacity: 0.8,
    material: 'neon',
    lightEnabled: true,
    lightRange: 25,
    lightIntensity: 2,
    shape: 'sphere'
  });
  assert.equal(sentPatches.length, 2);
  assert.ok(sentPatches[1].full);
  assert.equal(sentPatches[1].rev, 2);
  clientApplier.applyIncomingPatch(sentPatches[1]);
  assert.equal(clientBlocks[0].shape, 'sphere');
  assert.equal(clientApplier.getBlockRev('b1'), hostApplier.getBlockRev('b1'));

  // 1e) Delete clears rev tracking on Host & Client so deleted block isn't left in digest
  hostApplier.applyLocalMutation('delete', hostBlocks[0]);
  assert.equal(hostApplier.getBlockRevs().length, 0);
  assert.equal(sentFull.length, 1);
  clientApplier.applyIncoming('delete', sentFull[0].block);
  assert.equal(clientBlocks.length, 0);
  assert.equal(clientApplier.getBlockRev('b1'), 0);
  assert.equal(requestedMissing.length, 0);
});

test('blockReplication: buffers out-of-order patches and drains cleanly on add', () => {
  let clientBlocks: Block[] = [];
  const requested: string[][] = [];

  const clientApplier = createBlockUpdateApplier({
    getBlocks: () => clientBlocks,
    setBlocksArray: (next) => { clientBlocks = next; },
    setReactBlocks: (u) => { clientBlocks = u(clientBlocks); },
    getWrapped: () => undefined,
    deleteWrapped: () => {},
    wrapEntity: undefined,
    getMeshGroup: () => undefined,
    getPhysicsEngine: () => undefined,
    requestMissingBlocks: (ids) => { requested.push(ids); }
  });

  // Patch rev 2 arrives before block 'b_late' exists
  clientApplier.applyIncomingPatch({ id: 'b_late', rev: 2, set: { color: '#abcdef' } });
  clientApplier.applyIncomingPatch({ id: 'b_late', rev: 1, set: { name: 'EarlyName', color: '#000000' } });
  assert.equal(clientApplier.getBlockRev('b_late'), 0);
  assert.equal(requested.length, 1);

  // Full block arrives -> buffered patches drain sorted by rev (1 then 2)
  clientApplier.applyIncoming('add', makeBlock({ id: 'b_late', name: 'Orig', color: '#ffffff' }));
  assert.equal(clientBlocks.length, 1);
  assert.equal(clientBlocks[0].name, 'EarlyName');
  assert.equal(clientBlocks[0].color, '#abcdef');
  assert.equal(clientApplier.getBlockRev('b_late'), 2);

  // Stale rev <= 2 must be ignored
  clientApplier.applyIncomingPatch({ id: 'b_late', rev: 2, set: { color: '#999999' } });
  assert.equal(clientBlocks[0].color, '#abcdef');
});

// ============================================================================
// 2. PLAYER STATE STORE
// ============================================================================
test('playerStateStore: enforces authority writes, monotonic revs, and snapshot restore', () => {
  const hostStore = new PlayerStateStore();
  const clientStore = new PlayerStateStore();
  const emitted: any[] = [];

  hostStore.configure({
    isAuthority: () => true,
    onEmitPatch: (p) => emitted.push(p)
  });
  clientStore.configure({
    isAuthority: () => false
  });

  hostStore.ensurePlayer('u1');
  hostStore.setStat('u1', 'Coins', 50);
  hostStore.addStat('u1', 'Coins', 25);
  hostStore.setHealth('u1', 60);
  hostStore.setTeam('u1', 'Red', '#ef4444');
  assert.equal(emitted.length, 4);

  // Client cannot mutate locally when not authority
  clientStore.ensurePlayer('u1');
  clientStore.setStat('u1', 'Coins', 99999);
  assert.equal(clientStore.getStat('u1', 'Coins'), 0);

  // Apply patches out of order: rev 4 first, then rev 2 should be ignored
  assert.equal(clientStore.applyPatch(emitted[3]), true);
  assert.equal(clientStore.applyPatch(emitted[1]), false);
  assert.equal(clientStore.getState('u1')?.teamName, 'Red');

  // Snapshot syncs full state to late joiner
  const lateStore = new PlayerStateStore();
  lateStore.loadSnapshot(hostStore.getSnapshot());
  assert.equal(lateStore.getStat('u1', 'Coins'), 75);
  assert.equal(lateStore.getState('u1')?.health, 60);
});

// ============================================================================
// 3. NETWORK CODEC & ANTI-CHEAT
// ============================================================================
test('networkCodec: encodes and decodes Vec3, Color, Entity, Player, and reserved prefixes', () => {
  assert.equal(isReservedNetChannel('__brk.req'), true);
  assert.equal(isReservedNetChannel('__brk.res'), true);
  assert.equal(isReservedNetChannel('ChatEvent'), false);

  const entityA = { _isEntity: true, _id: 'ent_a' };
  const playerB = { _isRemotePlayer: true, uid: 'uid_b', setStat: () => {} };
  const deps: CodecDeps = {
    luaToJs: (v) => v,
    createVec3: (x, y, z) => ({ _isVec3: true, x, y, z }),
    createColor: (r, g, b) => ({ _isColor: true, r, g, b, hex: '#ffffff' }),
    resolveEntityById: (id) => (id === 'ent_a' ? entityA : null),
    resolvePlayerByUid: (uid) => (uid === 'uid_b' ? playerB : null)
  };

  const encoded = encodeNetArgs(
    [
      { _isVec3: true, x: 1, y: 2, z: 3 },
      { _isColor: true, r: 0.5, g: 0.25, b: 1, hex: '#8040ff' },
      entityA,
      playerB,
      { nested: [1, 'ok', true] }
    ],
    deps
  );

  const decoded = decodeNetArgs(encoded, deps);
  assert.deepEqual(decoded[0], { _isVec3: true, x: 1, y: 2, z: 3 });
  assert.equal(decoded[1]._isColor, true);
  assert.equal(decoded[2], entityA);
  assert.equal(decoded[3], playerB);
  assert.deepEqual(decoded[4], { nested: [1, 'ok', true] });
});

test('antiCheat: validates movement plausibility and sliding-window rate limiter', () => {
  const t0 = 10000;
  // Normal walk: 4 units in 0.2s = 20 u/s (well below threshold)
  assert.equal(
    isMovementPlausible({ x: 0, y: 0, z: 0, t: t0 }, { x: 4, y: 0, z: 0, t: t0 + 200 }, 16, false),
    true
  );
  // Speedhack/teleport without flag: 100 units in 0.1s = 1000 u/s
  assert.equal(
    isMovementPlausible({ x: 0, y: 0, z: 0, t: t0 }, { x: 100, y: 0, z: 0, t: t0 + 100 }, 16, false),
    false
  );
  // Authorized teleport bypasses speed check
  assert.equal(
    isMovementPlausible({ x: 0, y: 0, z: 0, t: t0 }, { x: 100, y: 0, z: 0, t: t0 + 100 }, 16, true),
    true
  );

  const limit3 = createRateLimiter(3);
  assert.equal(limit3('u1'), true);
  assert.equal(limit3('u1'), true);
  assert.equal(limit3('u1'), true);
  assert.equal(limit3('u1'), false);
});

// ============================================================================
// 4. SCRIPT REPLICATION & SCOPING
// ============================================================================
test('scriptReplicationService: classifies scopes, strips server source, and replicates GuiScripts', () => {
  const hostSvc = new ScriptReplicationService();
  const clientSvc = new ScriptReplicationService();

  const serverScript = makeBlock({
    id: 'srv_s1',
    type: 'Script',
    parentId: 'Workspace',
    source: '--@HTML <div>SecretBossHP</div>\nPlayers.onPlayerAdded(function(p) end)'
  });
  const clientScript = makeBlock({
    id: 'cli_s1',
    type: 'Script',
    parentId: 'GuiScripts',
    source: 'Gui.notify("Welcome")'
  });
  const worldBlocks = [serverScript, clientScript];

  assert.equal(classifyScriptBlock(serverScript, worldBlocks).scope, 'server');
  assert.equal(classifyScriptBlock(clientScript, worldBlocks).scope, 'client');

  // Server source must be stripped before replicating block metadata; client source kept
  const strippedServer = hostSvc.stripSourceIfServer(serverScript, worldBlocks);
  assert.equal(strippedServer.source, '');
  assert.equal((strippedServer as any).hasServerScript, true);
  const strippedClient = hostSvc.stripSourceIfServer(clientScript, worldBlocks);
  assert.equal(strippedClient.source, clientScript.source);

  // Plan execution on Host vs Client
  const hostPlanSrv = hostSvc.planScriptExecution(serverScript, worldBlocks, serverScript.source, true);
  assert.equal(hostPlanSrv.runLuaLocally, true);
  assert.equal(hostPlanSrv.replicateServerHtml, true);
  const clientPlanSrv = clientSvc.planScriptExecution(serverScript, worldBlocks, serverScript.source, false);
  assert.equal(clientPlanSrv.runLuaLocally, false);
  assert.equal(clientPlanSrv.mountHtmlLocally, true);

  // Attach mock P2P to test runtime ScriptSyncPacket flow Host -> Client
  const sentPackets: ScriptSyncPacket[] = [];
  const mockHostP2P: any = {
    isHost: true,
    serverId: 'srv_1',
    currentHostEpoch: 2,
    sendScriptSync: (pkt: ScriptSyncPacket) => sentPackets.push(pkt)
  };
  const mockClientP2P: any = {
    isHost: false,
    serverId: 'srv_1',
    currentHostEpoch: 2
  };

  const clientRan: string[] = [];
  const clientMounted: Array<[string, string]> = [];
  const clientUnmounted: string[] = [];

  hostSvc.attachP2P(mockHostP2P);
  clientSvc.attachP2P(mockClientP2P, {
    onRunClientScript: (blk) => clientRan.push(blk.id),
    onMountHtml: (id, html) => clientMounted.push([id, html]),
    onUnmountHtml: (id) => clientUnmounted.push(id)
  });

  // Register runtime GuiScript + server HTML mount on Host
  hostSvc.registerScript(clientScript, worldBlocks, clientScript.source, { runtimeSpawn: true });
  hostSvc.registerScript(serverScript, worldBlocks, serverScript.source, {
    extractedHtml: '<div>SecretBossHP</div>'
  });

  assert.equal(sentPackets.length, 2);
  sentPackets.forEach(p => clientSvc.handleIncomingSync(p, 'host_uid'));

  assert.deepEqual(clientRan, ['cli_s1']);
  assert.deepEqual(clientMounted, [['srv_s1', '<div>SecretBossHP</div>']]);

  // Late joiner via snapshot receives both without duplicate execution
  const lateSvc = new ScriptReplicationService();
  const lateRan: string[] = [];
  const lateMounted: Array<[string, string]> = [];
  lateSvc.attachP2P(mockClientP2P, {
    onRunClientScript: (blk) => lateRan.push(blk.id),
    onMountHtml: (id, html) => lateMounted.push([id, html])
  });
  lateSvc.applySnapshot(hostSvc.getSnapshot());
  assert.deepEqual(lateRan, ['cli_s1']);
  assert.deepEqual(lateMounted, [['srv_s1', '<div>SecretBossHP</div>']]);

  // Removing server script replicates REMOVE_SCRIPT and unmounts client HTML
  hostSvc.handleScriptRemovedOrDisabled('srv_s1', true);
  assert.equal(sentPackets.length, 3);
  clientSvc.handleIncomingSync(sentPackets[2], 'host_uid');
  assert.deepEqual(clientUnmounted, ['srv_s1']);
});

// ============================================================================
// 5. P2P HOST <-> CLIENT PROTOCOL & SECURITY AUDIT
// ============================================================================
function createMockConnectionPair() {
  const listenersA: Record<string, Function[]> = {};
  const listenersB: Record<string, Function[]> = {};
  const sentToB: any[] = [];
  const sentToA: any[] = [];

  const connA: any = {
    open: true,
    label: 'control',
    peer: 'peer_client',
    on: (ev: string, fn: Function) => {
      (listenersA[ev] ||= []).push(fn);
    },
    send: (data: any) => {
      sentToB.push(data);
      (listenersB['data'] || []).forEach(fn => fn(data));
    },
    close: () => {
      connA.open = false;
      connB.open = false;
      (listenersA['close'] || []).forEach(fn => fn());
      (listenersB['close'] || []).forEach(fn => fn());
    }
  };

  const connB: any = {
    open: true,
    label: 'control',
    peer: 'peer_host',
    on: (ev: string, fn: Function) => {
      (listenersB[ev] ||= []).push(fn);
    },
    send: (data: any) => {
      sentToA.push(data);
      (listenersA['data'] || []).forEach(fn => fn(data));
    },
    close: () => connA.close()
  };

  return { connA, connB, sentToA, sentToB };
}

test('p2pService: rejects client spoofing, strips server scripts on patch, and fires onPlayerJoin when POS precedes PLAYER_JOIN', () => {
  const host = new P2PManager('host_uid', 'HostPlayer', { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' });
  host.isHost = true;
  host.hostUid = 'host_uid';
  host.serverId = 'srv_test';

  const secretServerScript = makeBlock({
    id: 'secret_s',
    type: 'Script',
    parentId: 'Workspace',
    source: 'secret_server_code()'
  });
  const worldBlock = makeBlock({ id: 'b_world', color: '#123456' });
  host.currentBlocks = [secretServerScript, worldBlock];

  // Bind a client connection to Host
  const pair = createMockConnectionPair();
  const hostAny = host as any;
  hostAny.connections.set('client_1', pair.connA);
  hostAny.connToUid.set(pair.connA, 'client_1');
  host.remotePlayers.set('client_1', {
    uid: 'client_1',
    displayName: 'ClientOne',
    avatar: { headColor: '#fff', torsoColor: '#f00', legsColor: '#000' },
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle'
  });

  // Wire client_1 P2PManager
  const client = new P2PManager('client_1', 'ClientOne', { headColor: '#fff', torsoColor: '#f00', legsColor: '#000' });
  client.isHost = false;
  client.hostUid = 'host_uid';
  client.serverId = 'srv_test';
  (client as any).hostConn = pair.connB;

  const clientNetMsgs: Array<{ name: string; data: any }> = [];
  const joinedEvents: string[] = [];
  const clientPatches: any[] = [];
  client.onNetworkMessage = (_s, name, data) => clientNetMsgs.push({ name, data });
  client.onPlayerJoin = (rp) => joinedEvents.push(rp.uid);
  client.onBlockPatch = (patch) => clientPatches.push(patch);

  pair.connB.on('data', (msg: P2PMessage) => {
    (client as any).handleClientDataMessage(msg, () => {});
  });

  // 5a) Server-only NET_MSG spoof from non-host client must be blocked on Host
  const hostNetMsgs: string[] = [];
  host.onNetworkMessage = (_s, name) => hostNetMsgs.push(name);
  const spoofedMsgs: P2PMessage[] = [
    { type: 'NET_MSG', senderUid: 'client_1', payload: { name: 'SEAT_STATE', data: { seatId: 's1', occupied: true } } },
    { type: 'NET_MSG', senderUid: 'client_1', payload: { name: 'GUI_SYNC', data: { op: 'notify' } } },
    { type: 'NET_MSG', senderUid: 'client_1', payload: { name: 'REMOTE_PLAYER_ACTION', data: { action: 'kick' } } },
    { type: 'NET_MSG', senderUid: 'client_1', payload: { name: '__brk.res', data: {} } },
    { type: 'BLOCK', senderUid: 'client_1', payload: { action: 'delete', block: worldBlock } },
    { type: 'KICK', senderUid: 'client_1', payload: { targetUid: 'host_uid' } }
  ];
  spoofedMsgs.forEach(m => hostAny.handleHostIncomingMessage(pair.connA, 'client_1', m));
  assert.equal(hostNetMsgs.length, 0);

  // 5b) sendBlockPatch with `full` strips server script source
  host.sendBlockPatch({ id: 'secret_s', rev: 3, full: secretServerScript });
  assert.equal(clientPatches.length, 1);
  assert.equal(clientPatches[0].full.source, '');
  assert.equal(clientPatches[0].full.hasServerScript, true);

  // 5c) Client receives POS before PLAYER_JOIN for client_2 -> onPlayerJoin must fire ONCE
  (client as any).handleClientDataMessage(
    {
      type: 'POS',
      senderUid: 'client_2',
      seq: 1,
      payload: { displayName: 'ClientTwo', x: 1, y: 2, z: 3, rotY: 0, anim: 'walk' }
    },
    () => {}
  );
  assert.deepEqual(joinedEvents, ['client_2']);

  (client as any).handleClientDataMessage(
    {
      type: 'PLAYER_JOIN',
      senderUid: 'client_2',
      payload: { uid: 'client_2', displayName: 'ClientTwo', role: 'mod', isAdmin: false }
    },
    () => {}
  );
  assert.deepEqual(joinedEvents, ['client_2']);
  assert.equal(client.remotePlayers.get('client_2')?.role, 'mod');

  // 5d) Client also blocks server-only NET_MSG if senderUid !== hostUid
  (client as any).handleClientDataMessage(
    {
      type: 'NET_MSG',
      senderUid: 'client_2',
      payload: { senderName: 'Attacker', name: 'SEAT_STATE', data: { seatId: 's1', occupied: false } }
    },
    () => {}
  );
  assert.equal(clientNetMsgs.length, 0);
});

// ============================================================================
// 6. PHYSICS ENGINE SYNC & RE-PINNING
// ============================================================================
test('PhysicsEngine: supports unpin -> re-pin transitions and zeroes kinematic push drift on Client', () => {
  resetRuntimeSession();

  // Host world: unpinned dynamic block starts pinned=false, then gets re-pinned to true
  const hostPhys = new PhysicsEngine();
  hostPhys.isHost = true;
  const dynBlock = makeBlock({ id: 'dyn_1', pinned: false, x: 0, y: 10, z: 0 });
  hostPhys.init([dynBlock]);

  const hostBody = hostPhys.bodies.get('dyn_1')!;
  assert.equal(hostBody.type, CANNON.Body.DYNAMIC);
  assert.ok(hostBody.mass > 0);
  hostPhys.step(1 / 60);

  // Re-pin via syncBlocks (simulating block update / BLOCK_PATCH pinned=true)
  const repinnedBlock = { ...dynBlock, pinned: true, anchored: true, x: 2, y: 5, z: 2 };
  hostPhys.syncBlocks([repinnedBlock]);
  assert.equal(hostPhys.blockStates.get('dyn_1')?.isPinned, true);
  assert.equal(hostBody.type, CANNON.Body.STATIC);
  assert.equal(hostBody.mass, 0);

  // Client world: unpinned block must be KINEMATIC (mass 0) and respect re-pin -> STATIC too
  const clientPhys = new PhysicsEngine();
  clientPhys.isHost = false;
  clientPhys.init([dynBlock]);
  const clientBody = clientPhys.bodies.get('dyn_1')!;
  assert.equal(clientBody.type, CANNON.Body.KINEMATIC);
  assert.equal(clientBody.mass, 0);

  // Simulate locally pushed block while Host snapshot is stationary: velocity must zero instead of drifting forever
  clientBody.velocity.set(8, 0, -5);
  (clientPhys as any).lastLocalPushTime.set('dyn_1', Date.now());
  const beforeX = clientBody.position.x;
  clientPhys.applyRemotePhysicsSync([
    {
      id: 'dyn_1',
      x: beforeX,
      y: clientBody.position.y,
      z: clientBody.position.z,
      qx: 0, qy: 0, qz: 0, qw: 1,
      vx: 0, vy: 0, vz: 0,
      avx: 0, avy: 0, avz: 0,
      sleeping: true
    }
  ]);
  assert.equal(clientBody.velocity.x, 0);
  assert.equal(clientBody.velocity.z, 0);
  clientPhys.step(1 / 60);
  assert.equal(clientBody.position.x, beforeX);

  // Large desync snaps and normalizes non-unit quaternion
  clientPhys.applyRemotePhysicsSync([
    {
      id: 'dyn_1',
      x: 50,
      y: 3,
      z: -20,
      qx: 0, qy: 0, qz: 0, qw: 2, // unnormalized quat
      vx: 0, vy: 0, vz: 0,
      avx: 0, avy: 0, avz: 0,
      sleeping: false
    }
  ]);
  assert.equal(clientBody.position.x, 50);
  assert.ok(Math.abs(clientBody.quaternion.w - 1) < 1e-5);

  // Re-pin on client via syncBlocks
  clientPhys.syncBlocks([repinnedBlock]);
  assert.equal(clientPhys.blockStates.get('dyn_1')?.isPinned, true);
  assert.equal(clientBody.type, CANNON.Body.STATIC);

  // Client applyImpulse must be ignored (host-authoritative)
  clientPhys.setBlockPinned('dyn_1', false);
  clientPhys.applyImpulse('dyn_1', { x: 10, y: 10, z: 10 });
  assert.equal(clientBody.velocity.x, 0);
});

// ============================================================================
// 7. TOOLS, SEATS & MULTIPLAYER GAME API BRIDGE
// ============================================================================
test('GameApiBridge & extendedApi: giveTool avoids InitialItems pollution, removeTool clears equipped, and Seat state syncs authoritatively', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();

  let blocks: Block[] = [
    makeBlock({ id: 'InitialItems', name: 'InitialItems', type: 'Folder' }),
    makeBlock({ id: 'tool_sword', name: 'Sword', type: 'Tool', parentId: 'InitialItems' }),
    makeBlock({ id: 'seat_1', name: 'Chair', className: 'Seat', shape: 'chair', x: 10, y: 1, z: 10 })
  ];
  const worldBlockEvents: Array<{ action: string; id: string }> = [];
  const sentNetMsgs: Array<{ name: string; data: any }> = [];
  const sentClientCmds: Array<{ cmd: string; data: any }> = [];

  const mockRemoteRp = {
    uid: 'client_1',
    displayName: 'Bob',
    avatar: { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' },
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle' as const,
    equippedTool: null,
    equippedToolVisual: null
  };

  activeSession.isHostAuthority = true;
  activeSession.p2pManager = {
    isHost: true,
    getMyUid: () => 'host_uid',
    remotePlayers: new Map([['client_1', mockRemoteRp]]),
    onRemotePlayersChange: () => {}
  };
  activeSession.getRemotePlayers = () => Array.from(activeSession.p2pManager.remotePlayers.values());
  activeSession.sendNetworkMessage = (name, data) => sentNetMsgs.push({ name, data });
  activeSession.sendClientCommand = (cmd, data) => sentClientCmds.push({ cmd, data });
  activeSession.getLiveBlocks = () => blocks;

  const api = createGameApi(
    blocks,
    (action, b) => {
      worldBlockEvents.push({ action, id: b.id });
      if (action === 'add') blocks = [...blocks, b];
      if (action === 'delete') blocks = blocks.filter(x => x.id !== b.id);
    },
    () => {},
    'HostPlayer',
    () => {}
  );
  const wrapEntityFn = activeSession._cachedSessionApi!.wrapEntity;

  const initialCountBefore = blocks.length;

  // 7a) localPlayer.giveTool('Sword') creates virtual tool and does NOT pollute InitialItems
  const grantedLocal = api.Player.local.giveTool('Sword');
  assert.ok(grantedLocal);
  assert.equal(blocks.length, initialCountBefore);
  assert.equal(worldBlockEvents.length, 0);

  // 7b) Remote player giveTool('Sword') + removeTool clears equippedTool cleanly
  const remoteProxy = api.Players.find('Bob');
  assert.ok(remoteProxy);
  const grantedRemote = remoteProxy.giveTool('Sword');
  assert.ok(grantedRemote);
  assert.equal(blocks.length, initialCountBefore);
  assert.equal(worldBlockEvents.length, 0);

  // Mark granted tool as equipped on Host remotePlayers, then remove it
  const rpEntry = activeSession.p2pManager.remotePlayers.get('client_1');
  rpEntry.equippedTool = grantedRemote._raw;
  rpEntry.equippedToolVisual = grantedRemote._raw;
  remoteProxy.removeTool(grantedRemote._id);
  assert.equal(rpEntry.equippedTool, null);
  assert.equal(rpEntry.equippedToolVisual, null);

  // 7c) Host sits -> SEAT_STATE broadcast & captured in getActiveSeatStates
  const seatEnt = wrapEntityFn(blocks.find(b => b.id === 'seat_1')!);
  seatLocalPlayer(seatEnt);
  assert.equal(seatEnt._occupied, true);
  assert.equal(getActiveSeatStates().length, 1);
  assert.equal(sentNetMsgs.some(m => m.name === 'SEAT_STATE' && m.data.occupied === true), true);

  unseatLocalPlayer();
  assert.equal(seatEnt._occupied, false);
  assert.equal(getActiveSeatStates().length, 0);
  assert.equal(sentNetMsgs.some(m => m.name === 'SEAT_STATE' && m.data.occupied === false), true);

  // 7d) Client seat reconciliation: if Host reports another player owns the seat, client dismounts cleanly
  activeSession.isHostAuthority = false;
  activeSession.p2pManager.isHost = false;
  activeSession.p2pManager.getMyUid = () => 'client_1';
  seatLocalPlayer(seatEnt);
  assert.equal(activeSession.localPlayerSeat, seatEnt);

  applySeatStateUpdate('seat_1', true, 'other_player');
  assert.equal(activeSession.localPlayerSeat, null);
  assert.equal(activeSession.localPlayerSitting, false);
  assert.equal(seatEnt._occupiedUid, 'other_player');
});

test('p2pService: REQUEST_BLOCK reconciles missing & ghost blocks and POS anti-cheat issues POS_CORRECTION', () => {
  const host = new P2PManager('host_uid', 'Host', { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' });
  host.isHost = true;
  host.hostUid = 'host_uid';
  host.serverId = 'srv_reconcile';

  const srvScript = makeBlock({ id: 's_host', type: 'Script', parentId: 'Workspace', source: 'topSecret()' });
  const livePart = makeBlock({ id: 'b_live', color: '#22cc88' });
  host.currentBlocks = [srvScript, livePart];
  host.getLiveBlocks = () => host.currentBlocks;
  host.getBlockRev = (id) => (id === 'b_live' ? 4 : 1);

  const pair = createMockConnectionPair();
  const hostAny = host as any;
  hostAny.connections.set('c1', pair.connA);
  hostAny.connToUid.set(pair.connA, 'c1');
  host.remotePlayers.set('c1', {
    uid: 'c1',
    displayName: 'C1',
    avatar: { headColor: '#fff', torsoColor: '#f00', legsColor: '#000' },
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle'
  });
  hostAny.playerPosHistory.set('c1', { x: 0, y: 1, z: 0, t: Date.now() - 50 });

  // Client requests missing 'b_live' and reports stale 'b_ghost' in knownIds
  hostAny.handleHostIncomingMessage(pair.connA, 'c1', {
    type: 'REQUEST_BLOCK',
    senderUid: 'c1',
    payload: {
      ids: ['s_host'],
      knownIds: ['b_ghost']
    }
  });

  const patchesToClient = pair.sentToB.filter(m => m.type === 'BLOCK_PATCH').map(m => m.payload);
  const patchedS = patchesToClient.find(p => p.id === 's_host');
  const patchedLive = patchesToClient.find(p => p.id === 'b_live');
  const patchedGhost = patchesToClient.find(p => p.id === 'b_ghost');
  assert.ok(patchedS?.full && patchedS.full.source === '');
  assert.ok(patchedLive?.full && patchedLive.rev === 4);
  assert.equal(patchedGhost?.deleted, true);

  // Trigger 3 consecutive implausible moves -> Host emits POS_CORRECTION
  const tNow = Date.now();
  hostAny.playerPosHistory.set('c1', { x: 0, y: 1, z: 0, t: tNow - 10 });
  for (let i = 1; i <= 3; i++) {
    hostAny.handleHostIncomingMessage(pair.connA, 'c1', {
      type: 'POS',
      senderUid: 'c1',
      seq: i,
      payload: { x: 500 * i, y: 1, z: 0, rotY: 0, anim: 'walk' }
    });
  }
  const corr = pair.sentToB.find(m => m.type === 'POS_CORRECTION');
  assert.ok(corr);
  assert.equal(corr.payload.x, 0);
});

test('GameApiBridge Network: routes toServer, toClient, and ask RPC with host/client scope guards', async () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();

  const blocks: Block[] = [];
  const hostP2P = new P2PManager('host_uid', 'Host', { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' });
  hostP2P.isHost = true;
  hostP2P.hostUid = 'host_uid';
  hostP2P.serverId = 'srv_net';
  const pair = createMockConnectionPair();
  (hostP2P as any).connections.set('client_1', pair.connA);
  (hostP2P as any).connToUid.set(pair.connA, 'client_1');
  hostP2P.remotePlayers.set('client_1', {
    uid: 'client_1',
    displayName: 'Alice',
    avatar: { headColor: '#fff', torsoColor: '#f00', legsColor: '#000' },
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle'
  });

  // Verify Network API toServer / toClient / handleNetworkEnvelope
  const receivedOnHost: any[] = [];
  const netDeliveries: Array<{ uid: string; name: string; data: any }> = [];
  activeSession.isHostAuthority = true;
  activeSession.p2pManager = hostP2P;
  activeSession.sendNetworkMessage = (name, data) => {
    if (activeSession.isHostAuthority) {
      netDeliveries.push({ uid: '*', name, data });
    }
  };
  activeSession.sendNetworkMessageToUid = (uid, name, data) => {
    netDeliveries.push({ uid, name, data });
  };

  const api = createGameApi(blocks, () => {}, () => {}, 'Host', () => {});
  const net = api.Network;

  // Register server handler and invoke via host RPC handler directly
  activeSession.scriptExecutionScope = 'server';
  net.on('BuyItem', (sender: any, itemName: string) => {
    receivedOnHost.push({ senderName: sender?.name, itemName });
    return { ok: true, item: itemName };
  });

  // Client invokes toClient while in server scope -> targets client_1
  const targetProxy = api.Players.find('Alice');
  net.toClient(targetProxy, 'ShopResult', { _isVec3: true, x: 7, y: 8, z: 9 });
  assert.equal(netDeliveries.length, 1);
  assert.equal(netDeliveries[0].uid, 'client_1');
  assert.equal(netDeliveries[0].name, 'ShopResult');
  assert.equal(netDeliveries[0].data.__brkDir, 's2c');
  assert.equal(netDeliveries[0].data.args[0].__brkType, 'vec3');

  // Reserved prefix __brk.* is blocked for user scripts
  net.send('__brk.spoof', 123);
  assert.equal(netDeliveries.length, 1);

  // Clean shutdown of pending ask timers
  resetRuntimeSession();
});

test('PhysicsEngine: Host dynamic gravity drop converges on Client via getDynamicStates + applyRemotePhysicsSync', () => {
  resetRuntimeSession();
  const hostPhys = new PhysicsEngine();
  hostPhys.isHost = true;
  const clientPhys = new PhysicsEngine();
  clientPhys.isHost = false;

  const fallingBlock = makeBlock({ id: 'fall_1', pinned: false, x: 0, y: 20, z: 0 });
  hostPhys.init([fallingBlock]);
  clientPhys.init([fallingBlock]);

  const hBody = hostPhys.bodies.get('fall_1')!;
  const cBody = clientPhys.bodies.get('fall_1')!;
  const startY = hBody.position.y;

  // Step Host for 0.5s under gravity
  for (let i = 0; i < 30; i++) {
    hostPhys.step(1 / 60);
  }
  assert.ok(hBody.position.y < startY - 1.0);

  // Broadcast dynamic states to Client several ticks
  const states = hostPhys.getDynamicStates();
  assert.equal(states.length, 1);
  for (let i = 0; i < 12; i++) {
    clientPhys.applyRemotePhysicsSync(states);
  }
  assert.ok(Math.abs(cBody.position.y - hBody.position.y) < 0.05);
});

test('Non-host Client forwards ENTITY_TOUCHED for nested Model/Folder (> depth 6) and server-marked child Scripts', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();

  // Build deep hierarchy (> depth 6): RootModel -> Model_1 -> ... -> Folder_7 -> KillPart
  // Server-side kill Script lives inside a sibling Model under RootModel (source stripped on client, hasServerScript=true)
  const blocks: Block[] = [
    makeBlock({ id: 'root_trap', name: 'Trap', type: 'Model', x: 0, y: 0, z: 0 }),
    makeBlock({ id: 'sub_model', name: 'KillLogic', type: 'Model', parentId: 'root_trap' }),
    makeBlock({
      id: 'kill_script',
      name: 'KillScript',
      type: 'Script',
      parentId: 'sub_model',
      source: '',
      // @ts-ignore test stripped client marker
      hasServerScript: true
    })
  ];

  let parentId = 'root_trap';
  for (let d = 1; d <= 8; d++) {
    const id = `folder_${d}`;
    blocks.push(makeBlock({ id, name: `Layer${d}`, type: 'Folder', parentId }));
    parentId = id;
  }
  const deepPart = makeBlock({ id: 'deep_lava_part', name: 'LavaPad', type: 'Block', parentId });
  blocks.push(deepPart);

  const sentCommands: Array<{ cmd: string; payload: any }> = [];
  activeSession.isHostAuthority = false;
  activeSession.getLiveBlocks = () => blocks;
  activeSession.sendClientCommand = (cmd, payload) => {
    sentCommands.push({ cmd, payload });
  };

  // Even with no wrapped entities yet, rawById ancestor walk + Model recursion detects kill_script
  dispatchEntityTouched('deep_lava_part');
  assert.equal(sentCommands.length, 1);
  assert.equal(sentCommands[0].cmd, 'ENTITY_TOUCHED');
  assert.equal(sentCommands[0].payload.blockId, 'deep_lava_part');

  // Second rapid touch within 200ms is throttled
  dispatchEntityTouched('deep_lava_part');
  assert.equal(sentCommands.length, 1);
});

test('Non-host Client forwards click, mousedown, mouseup, interact and RaycastResult exposes .instance', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();

  const btnBlock = makeBlock({ id: 'btn_kill', name: 'KillButton', x: 10, y: 2, z: 0 });
  const blocks: Block[] = [btnBlock];
  createGameApi(blocks, () => {}, () => {}, 'Guest', () => {});

  const sentCommands: Array<{ cmd: string; payload: any }> = [];
  activeSession.isHostAuthority = false;
  activeSession.getLiveBlocks = () => blocks;
  activeSession.sendClientCommand = (cmd, payload) => {
    sentCommands.push({ cmd, payload });
  };

  dispatchEntityMouseDown('btn_kill', { x: 10, y: 2, z: 0 }, 0);
  dispatchEntityClick('btn_kill', { x: 10, y: 2, z: 0 }, 0);
  dispatchEntityMouseUp('btn_kill', { x: 10, y: 2, z: 0 }, 0);
  dispatchEntityInteract('btn_kill');

  assert.deepEqual(
    sentCommands.map(c => c.cmd),
    ['ENTITY_MOUSEDOWN', 'ENTITY_CLICK', 'ENTITY_MOUSEUP', 'ENTITY_INTERACT']
  );
  assert.deepEqual(sentCommands[1].payload, {
    blockId: 'btn_kill',
    hitPoint: { x: 10, y: 2, z: 0 },
    button: 0
  });

  // PointerLock raycast result contract: .instance must equal .entity and .part
  const hitEnt = activeSession.wrappedBlocksMap.get('btn_kill');
  const rayRes = createRaycastResult(hitEnt, createVec3(10, 2, 0), createVec3(0, 1, 0), 5);
  assert.equal(rayRes.instance, hitEnt);
  assert.equal(rayRes.entity, hitEnt);
  assert.equal(rayRes.part, hitEnt);
});

test('Host remote player proxy attaches Character/Humanoid even when cached early and supports Humanoid:kill()', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();
  playerStateStore.configure({ isAuthority: () => true });

  const uid = 'client_kill_test';
  // Simulate an early partial proxy pre-registered before Character attachment
  const partialEarlyProxy: any = {
    uid,
    _remoteUid: uid,
    _isRemotePlayer: true,
    name: 'Victim',
    Name: 'Victim',
    get position() { return createVec3(0, 2, 0); },
    kill() {
      playerStateStore.setHealth(uid, 0);
    },
    takeDamage(amt: number) {
      const cur = playerStateStore.getState(uid)?.health ?? 100;
      playerStateStore.setHealth(uid, Math.max(0, cur - amt));
    },
    heal() {},
    setHealth(h: number) { playerStateStore.setHealth(uid, h); },
    setSpeed() {}
  };
  playerRegistry.upsertRemote({ uid }, () => partialEarlyProxy);
  playerStateStore.ensurePlayer(uid);

  activeSession.isHostAuthority = true;
  activeSession.scriptExecutionScope = 'server';

  // Resolving cached early proxy MUST attach Character + Humanoid
  const resolved = createRemotePlayerProxy({
    uid,
    displayName: 'Victim',
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle'
  });
  assert.ok(resolved.Character, 'cached remote proxy must have Character');
  assert.ok(resolved.character, 'cached remote proxy must have character');
  assert.ok(resolved.Character.Humanoid, 'Character must have Humanoid');
  assert.ok(resolved.Humanoid, 'remote proxy must expose Humanoid');

  resolved.Character.Humanoid.kill();
  assert.equal(playerStateStore.getState(uid)?.health, 0);

  // Fresh remote proxy (not pre-cached) also exposes Humanoid:kill()
  playerRegistry.reset();
  const uid2 = 'client_fresh_kill';
  playerStateStore.ensurePlayer(uid2);
  const fresh = createRemotePlayerProxy({
    uid: uid2,
    displayName: 'FreshVictim',
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle'
  });
  assert.ok(fresh.Character?.Humanoid);
  fresh.Character.Humanoid.kill();
  assert.equal(playerStateStore.getState(uid2)?.health, 0);
});

test('Host ForceField attached to remote player protects against takeDamage()', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();
  playerStateStore.configure({ isAuthority: () => true });

  const uid = 'client_ff_1';
  playerStateStore.ensurePlayer(uid);
  const blocks: Block[] = [];
  const api = createGameApi(blocks, () => {}, () => {}, 'Host', () => {});

  activeSession.isHostAuthority = true;
  activeSession.scriptExecutionScope = 'server';

  const remote = createRemotePlayerProxy({
    uid,
    displayName: 'ShieldedGuest',
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle'
  });

  // Attach ForceField to remote player
  const ff = api.Instance.new('ForceField', remote);
  assert.equal(isPlayerForceFieldedByUid(uid), true);

  remote.takeDamage(60);
  assert.equal(playerStateStore.getState(uid)?.health, 100);

  // Destroying ForceField allows damage again
  ff.destroy();
  assert.equal(isPlayerForceFieldedByUid(uid), false);
  remote.takeDamage(60);
  assert.equal(playerStateStore.getState(uid)?.health, 40);
});

test('gateEntityPointer checks Model child part positions when hitPoint is omitted', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();

  // Player is at (1000, 0, 0); Model raw block defaults to (0, 0, 0), child Part sits near player at (1005, 0, 0)
  const blocks: Block[] = [
    makeBlock({ id: 'far_model', name: 'FarModel', type: 'Model', x: 0, y: 0, z: 0 }),
    makeBlock({ id: 'near_part', name: 'NearButton', type: 'Block', parentId: 'far_model', x: 1005, y: 0, z: 0 })
  ];
  createGameApi(blocks, () => {}, () => {}, 'Host', () => {});

  const modelEnt = activeSession.wrappedBlocksMap.get('far_model');
  const remoteCaller = {
    _isRemotePlayer: true,
    uid: 'client_near',
    position: createVec3(1000, 0, 0)
  };

  assert.equal(
    gateEntityPointer(modelEnt, 'click', null, 0, remoteCaller),
    true,
    'Model pointer check should measure distance to child part instead of raw (0,0,0)'
  );
});

test('ForceField visibility tracks spawnProtectionUntil, visible property, and Host->Client playerStateStore sync', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();

  const emittedPatches: any[] = [];
  playerStateStore.configure({
    isAuthority: () => true,
    onEmitPatch: (patch) => emittedPatches.push(patch)
  });

  const uid = 'guest_ff_vis';
  playerStateStore.ensurePlayer(uid);
  const blocks: Block[] = [];
  const api = createGameApi(blocks, () => {}, () => {}, 'Host', () => {});

  activeSession.isHostAuthority = true;
  activeSession.scriptExecutionScope = 'server';
  const remoteChanges: Array<{ uid: string; active: boolean }> = [];
  activeSession.onRemoteForceFieldChange = (targetUid, active) => {
    remoteChanges.push({ uid: targetUid, active });
    playerStateStore.setForceField(targetUid, active);
  };

  // Spawn protection activates local ForceField visibility
  activeSession.spawnProtectionUntil = Date.now() + 2000;
  assert.equal(isLocalForceFieldVisible(), true);
  activeSession.spawnProtectionUntil = 0;
  assert.equal(isLocalForceFieldVisible(), false);

  // Remote ForceField creation -> notifies Host sync & commits playerStateStore patch
  const remote = createRemotePlayerProxy({
    uid,
    displayName: 'GuestShield',
    x: 0, y: 1, z: 0, rotY: 0, anim: 'idle'
  });
  const ff = api.Instance.new('ForceField', remote);
  assert.equal(isPlayerForceFieldVisibleByUid(uid), true);
  assert.equal(playerStateStore.getState(uid)?.forceField, true);
  assert.ok(emittedPatches.some(p => p.uid === uid && p.patch.forceField === true));

  // Hiding ForceField hides visual bubble while keeping damage protection
  ff.visible = false;
  assert.equal(isPlayerForceFieldVisibleByUid(uid), false);
  assert.equal(isPlayerForceFieldedByUid(uid), true);
  assert.equal(playerStateStore.getState(uid)?.forceField, false);

  // Restoring visibility & destroying cleans up both
  ff.visible = true;
  assert.equal(isPlayerForceFieldVisibleByUid(uid), true);
  ff.destroy();
  assert.equal(isPlayerForceFieldVisibleByUid(uid), false);
  assert.equal(playerStateStore.getState(uid)?.forceField, false);
  assert.equal(remoteChanges[remoteChanges.length - 1]?.active, false);
});

test('Native Brickla API: player.giveForceField, entity.on("touch"), and World.spawn("forcefield")', () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();

  const uid = 'brickla_player_ff';
  playerStateStore.ensurePlayer(uid, { health: 100, maxHealth: 100, forceField: false });

  const touchPart = makeBlock({ id: 'touch_ff_part', name: 'ShieldPad', type: 'Block', x: 0, y: 0, z: 0 });
  const blocks: Block[] = [touchPart];
  const api = createGameApi(blocks, () => {}, () => {}, 'Host', () => {});

  activeSession.isHostAuthority = true;
  activeSession.scriptExecutionScope = 'server';

  const remote = createRemotePlayerProxy({
    uid,
    displayName: 'BricklaHero',
    x: 0, y: 0, z: 0
  });

  // 1. Initial state: no forcefield
  assert.equal(remote.hasForceField, false);
  assert.equal(isPlayerForceFieldedByUid(uid), false);

  // 2. entity.on("touch", function(player) player.giveForceField(10) end)
  let touchedPlayerReceived: any = null;
  const wrappedPad = activeSession.wrappedBlocksMap.get('touch_ff_part');
  wrappedPad.on('touch', (player: any) => {
    touchedPlayerReceived = player;
    player.giveForceField(10);
  });

  dispatchEntityTouched('touch_ff_part', remote);
  assert.ok(touchedPlayerReceived, 'Touch listener received player parameter');
  assert.equal(touchedPlayerReceived.name, 'BricklaHero');
  assert.equal(remote.hasForceField, true);
  assert.equal(isPlayerForceFieldedByUid(uid), true);

  // Protected: takeDamage has no effect
  remote.takeDamage(50);
  assert.equal(playerStateStore.getState(uid)?.health, 100);

  // 3. removeForceField
  remote.removeForceField();
  assert.equal(remote.hasForceField, false);
  assert.equal(isPlayerForceFieldedByUid(uid), false);

  // Damage succeeds after shield removed
  remote.takeDamage(30);
  assert.equal(playerStateStore.getState(uid)?.health, 70);

  // 4. World.spawn("forcefield", { parent = player, duration = 5 })
  const worldSpawnedFf = api.World.spawn('forcefield', { parent: remote, duration: 5 });
  assert.ok(worldSpawnedFf, 'World.spawn forcefield succeeded');
  assert.equal(remote.hasForceField, true);
  assert.equal(isPlayerForceFieldedByUid(uid), true);

  // Clean up
  worldSpawnedFf.destroy();
  assert.equal(remote.hasForceField, false);
  assert.equal(isPlayerForceFieldedByUid(uid), false);
});

test('Dedicated WSS Transport: connectDedicatedServer negotiates JOIN_ROOM -> INIT, streams PLAYER_INPUT, and applies POS_CORRECTION', async () => {
  const sentPackets: any[] = [];
  const prevWs = (globalThis as any).WebSocket;

  class MockWebSocket {
    public readyState = 0;
    private listeners: Record<string, Array<(ev: any) => void>> = {};
    public url: string;
    constructor(url: string) {
      this.url = url;
      setTimeout(() => {
        this.readyState = 1;
        this.emit('open', {});
      }, 5);
    }
    addEventListener(type: string, fn: (ev: any) => void) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    emit(type: string, ev: any) {
      (this.listeners[type] || []).forEach(fn => fn(ev));
    }
    send(raw: string) {
      const parsed = JSON.parse(raw);
      sentPackets.push(parsed);
      if (parsed.type === 'JOIN_ROOM') {
        this.emit('message', {
          data: JSON.stringify({
            type: 'INIT',
            senderUid: '__dedicated_server__',
            payload: {
              hostUid: '__dedicated_server__',
              serverId: 'room_42',
              gameId: 'game_1',
              blocks: [{ id: 'b1', name: 'Part', type: 'Block', shape: 'cube', x: 0, y: 2, z: 0, scale: [4, 1, 4], color: '#fff', pinned: true, solid: true }],
              players: [
                { uid: 'player_self', displayName: 'Self', x: 0, y: 1, z: 0 },
                { uid: 'player_other', displayName: 'Other', x: 2, y: 1, z: 0 }
              ],
              mySpawn: { x: 0, y: 1.5, z: 0 },
              dynamicStates: [{ id: 'dyn_1', x: 1, y: 2, z: 3, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, avx: 0, avy: 0, avz: 0, sleeping: false }],
              seatStates: []
            }
          })
        });
      }
    }
    close() {
      this.readyState = 3;
      this.emit('close', {});
    }
  }

  (globalThis as any).WebSocket = MockWebSocket;
  let mgr: P2PManager | null = null;
  try {
    mgr = new P2PManager('player_self', 'Self', { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' });
    let initBlocksCount = 0;
    let initSpawnY = 0;
    let initPhysicsCount = 0;
    let corrPos: any = null;
    let syncStatesCount = 0;
    let blockXformCount = 0;

    mgr.onInitialBlocks = (b) => { initBlocksCount = b.length; };
    mgr.onInitialGameState = (gs) => {
      initSpawnY = gs?.mySpawn?.y ?? 0;
      initPhysicsCount = gs?.physicsStates?.length ?? 0;
    };
    mgr.onPositionCorrection = (p) => { corrPos = p; };
    mgr.onPhysicsSync = (st) => { syncStatesCount = st.length; };
    mgr.onBlockXform = (entries) => { blockXformCount = entries.length; };

    const ok = await mgr.connectDedicatedServer({
      serverId: 'auto',
      gameId: 'game_1',
      maxPlayers: 10,
      wsUrl: 'wss://gameserver.brickla.top'
    });

    assert.equal(ok, true);
    assert.equal(mgr.isDedicatedServer, true);
    assert.equal(mgr.isHost, false);
    assert.equal(mgr.hostUid, '__dedicated_server__');
    assert.equal(mgr.serverId, 'room_42');
    assert.equal(initBlocksCount, 1);
    assert.equal(initSpawnY, 1.5);
    assert.equal(initPhysicsCount, 1);
    assert.equal(mgr.remotePlayers.has('player_other'), true);

    const joinPkt = sentPackets.find(p => p.type === 'JOIN_ROOM');
    assert.ok(joinPkt);
    assert.equal(joinPkt.payload.gameId, 'game_1');

    mgr.sendPlayerInput({
      moveX: 0.5,
      moveZ: -0.5,
      jump: true,
      rotY: 1.2,
      anim: 'jump',
      x: 1, y: 2, z: 3,
      vx: 2, vy: 5, vz: -2
    });
    const inputPkt = sentPackets.find(p => p.type === 'PLAYER_INPUT');
    assert.ok(inputPkt);
    assert.equal(inputPkt.payload.jump, true);
    assert.equal(inputPkt.payload.moveX, 0.5);

    (mgr as any).handleClientDataMessage({
      type: 'POS_CORRECTION',
      senderUid: '__dedicated_server__',
      payload: { x: 4, y: 8, z: -2, vx: 0, vy: 15, vz: 0 }
    }, () => {});
    assert.equal(corrPos.x, 4);
    assert.equal(corrPos.vy, 15);

    (mgr as any).handleClientDataMessage({
      type: 'PHYSICS_SYNC',
      senderUid: '__dedicated_server__',
      seq: 1,
      payload: { states: [{ id: 'dyn_1', x: 2, y: 3, z: 4, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, avx: 0, avy: 0, avz: 0, sleeping: false }] }
    }, () => {});
    assert.equal(syncStatesCount, 1);

    (mgr as any).handleClientDataMessage({
      type: 'BLOCK_XFORM',
      senderUid: '__dedicated_server__',
      seq: 2,
      payload: { entries: [{ id: 'b1', x: 1, y: 5, z: 0 }] }
    }, () => {});
    assert.equal(blockXformCount, 1);
  } finally {
    mgr?.destroy();
    (globalThis as any).WebSocket = prevWs;
  }
});

test('Dedicated Server Authority: isMultiplayerPlay forces computeHostAuthority() = false, supports REQUEST_MAP_SEED -> MAP_SEED, and auto-reconnects on mid-session WS drop', async () => {
  resetRuntimeSession();
  activeSession.isMultiplayerPlay = true;
  assert.equal(computeHostAuthority(), false, 'Multiplayer mode must disable client host authority even without serverId in URL');
  activeSession.isMultiplayerPlay = false;
  assert.equal(computeHostAuthority(), true, 'Solo mode without serverId retains local authority');

  const sentPackets: any[] = [];
  const prevWs = (globalThis as any).WebSocket;
  const instances: any[] = [];

  class ReconnectMockWebSocket {
    public readyState = 0;
    private listeners: Record<string, Array<(ev: any) => void>> = {};
    public url: string;
    constructor(url: string) {
      this.url = url;
      instances.push(this);
      setTimeout(() => {
        this.readyState = 1;
        this.emit('open', {});
      }, 5);
    }
    addEventListener(type: string, fn: (ev: any) => void) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    emit(type: string, ev: any) {
      (this.listeners[type] || []).forEach(fn => fn(ev));
    }
    send(raw: string) {
      const parsed = JSON.parse(raw);
      sentPackets.push(parsed);
      if (parsed.type === 'JOIN_ROOM' && instances.length === 1) {
        // Simulate server asking for map seed because Firestore had no doc, then sending INIT
        this.emit('message', {
          data: JSON.stringify({
            type: 'REQUEST_MAP_SEED',
            senderUid: '__dedicated_server__',
            payload: { gameId: 'game_fallback', serverId: 'room_99' }
          })
        });
      } else if (parsed.type === 'MAP_SEED' || (parsed.type === 'JOIN_ROOM' && instances.length > 1)) {
        this.emit('message', {
          data: JSON.stringify({
            type: 'INIT',
            senderUid: '__dedicated_server__',
            payload: {
              hostUid: '__dedicated_server__',
              serverId: 'room_99',
              gameId: 'game_fallback',
              blocks: [{ id: 'srv_b1', name: 'ServerPart', type: 'Block', shape: 'cube', x: 0, y: 1, z: 0, scale: [4, 1, 4], color: '#fff', pinned: true, solid: true }],
              players: [{ uid: 'p1', displayName: 'Tester', x: 0, y: 1, z: 0 }],
              baseplate: { color: '#112233', size: [120, 2, 120], visible: true },
              mySpawn: { x: 0, y: 2, z: 0 },
              dynamicStates: [],
              seatStates: []
            }
          })
        });
      }
    }
    close() {
      this.readyState = 3;
      this.emit('close', { code: 1006, reason: 'network drop' });
    }
  }

  (globalThis as any).WebSocket = ReconnectMockWebSocket;
  let mgr: P2PManager | null = null;
  try {
    mgr = new P2PManager('p1', 'Tester', { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' });
    let resolvedServerId = '';
    let disconnectedCount = 0;
    let initCount = 0;

    mgr.onInitialGameState = () => {
      initCount++;
    };
    mgr.onDisconnected = () => {
      disconnectedCount++;
    };

    const ok = await mgr.connectDedicatedServer({
      serverId: 'auto',
      gameId: 'game_fallback',
      maxPlayers: 8,
      wsUrl: 'wss://gameserver.brickla.top',
      getMapSeed: () => ({
        blocks: [{ id: 'seed_b1', name: 'Seed', type: 'Block', shape: 'cube', x: 0, y: 0, z: 0, scale: [2, 1, 2], color: '#aaa', pinned: true, solid: true }]
      }),
      onServerIdResolved: (id) => {
        resolvedServerId = id;
      }
    });

    assert.equal(ok, true);
    assert.equal(resolvedServerId, 'room_99');
    assert.equal(initCount, 1);

    // JOIN_ROOM stayed lightweight (did not inline blocks) and answered REQUEST_MAP_SEED with MAP_SEED
    const firstJoin = sentPackets.find(p => p.type === 'JOIN_ROOM');
    assert.equal(firstJoin.payload.mapSeed, undefined);
    const seedPkt = sentPackets.find(p => p.type === 'MAP_SEED');
    assert.ok(seedPkt);
    assert.equal(seedPkt.payload.blocks[0].id, 'seed_b1');

    // Trigger unexpected mid-game close and verify transparent auto-reconnect recovers without fatal disconnect
    instances[0].close();
    assert.equal(disconnectedCount, 0);

    await new Promise(r => setTimeout(r, 1750));
    assert.ok(instances.length >= 2, 'Auto-reconnect should open a new WebSocket');
    assert.equal(initCount, 2, 'Reconnect should receive fresh INIT');
    assert.equal(disconnectedCount, 0, 'Successful auto-reconnect must not fire onDisconnected');
  } finally {
    mgr?.destroy();
    (globalThis as any).WebSocket = prevWs;
    resetRuntimeSession();
  }
});

test('Dedicated Server F9 Admin Commands & Log Streaming: sendAdminCommand guards, DEV_CONSOLE_LOG host verification, and jumpPower sync', () => {
  const mgr = new P2PManager('u_admin', 'AdminUser', { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' });
  try {
    // 1. Disconnected / non-dedicated guard returns false
    assert.equal(mgr.sendAdminCommand({ action: 'reload' }), false);

    // 2. Wire active dedicated connection mock
    const sent: P2PMessage[] = [];
    (mgr as any).isDedicatedServer = true;
    (mgr as any).hostUid = '__dedicated_server__';
    (mgr as any).hostConn = {
      open: true,
      send: (msg: P2PMessage) => sent.push(msg),
      close: () => {}
    };

    assert.equal(mgr.sendAdminCommand({ action: 'exec_lua', code: 'print("hello")' }), true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, 'ADMIN_COMMAND');
    assert.equal(sent[0].senderUid, 'u_admin');
    assert.equal(sent[0].payload.action, 'exec_lua');
    assert.equal(sent[0].payload.code, 'print("hello")');

    // 3. DEV_CONSOLE_LOG accepts logs from hostUid and ignores spoofed senders
    const logs: Array<{ message: string; type: string; source: string; scriptName: string }> = [];
    mgr.onDevConsoleLog = (entry) => logs.push(entry);

    // Spoofed senderUid must be ignored
    mgr.handleClientDataMessage({
      type: 'DEV_CONSOLE_LOG',
      senderUid: 'spoofed_player',
      payload: { message: 'fake error', type: 'error', source: 'server', scriptName: 'Hack' }
    }, () => {});
    assert.equal(logs.length, 0);

    // Authentic dedicated server log
    mgr.handleClientDataMessage({
      type: 'DEV_CONSOLE_LOG',
      senderUid: '__dedicated_server__',
      payload: { message: 'Server ready', type: 'output', source: 'server', scriptName: 'InitScript' }
    }, () => {});
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0], {
      message: 'Server ready',
      type: 'output',
      source: 'server',
      scriptName: 'InitScript'
    });

    // 4. Destroyed guard blocks sendAdminCommand
    mgr.destroy();
    assert.equal(mgr.sendAdminCommand({ action: 'reload' }), false);
  } finally {
    mgr.destroy();
  }

  // 5. PlayerStateStore synchronizes jumpPower via ensurePlayer, loadSnapshot, and applyPatch
  const store = new PlayerStateStore();
  store.configure({ isAuthority: () => false });
  const initial = store.ensurePlayer('u1');
  assert.equal(initial.jumpPower, 50);

  store.loadSnapshot({
    u1: {
      uid: 'u1',
      rev: 2,
      leaderstats: {},
      teamName: null,
      health: 100,
      maxHealth: 100,
      walkSpeed: 20,
      jumpPower: 95,
      scale: 1
    }
  });
  assert.equal(store.getState('u1')?.jumpPower, 95);

  const applied = store.applyPatch({
    uid: 'u1',
    rev: 3,
    patch: { jumpPower: 120 }
  });
  assert.equal(applied, true);
  assert.equal(store.getState('u1')?.jumpPower, 120);
});

