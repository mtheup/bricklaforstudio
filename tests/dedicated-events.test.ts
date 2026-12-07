import test from 'node:test';
import assert from 'node:assert/strict';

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

import { P2PManager, type P2PMessage } from '../src/services/p2pService';
import {
  activeSession,
  createGameApi,
  dispatchDropTool,
  dispatchEntityClick,
  dispatchEntityInteract,
  dispatchEntityMouseDown,
  dispatchEntityMouseUp,
  dispatchEntityTouched,
  dispatchToolActivated,
  dispatchToolDeactivated,
  dispatchToolEquipped,
  dispatchToolUnequipped,
  resetRuntimeSession
} from '../src/api/GameApiBridge';
import {
  applySeatStateUpdate,
  resetExtendedRuntime,
  seatLocalPlayer,
  unseatLocalPlayer
} from '../src/api/extendedApi';
import { playerRegistry } from '../src/api/playersApi';
import { playerStateStore } from '../src/runtime/playerStateStore';
import type { Block } from '../src/types';

class MockWebSocket {
  public readyState = 1; // OPEN
  public url: string;
  public sentPackets: P2PMessage[] = [];
  private listeners: Record<string, Function[]> = {};

  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => {
      this.emit('open', {});
    });
  }

  public addEventListener(ev: string, fn: Function) {
    (this.listeners[ev] ||= []).push(fn);
  }

  public send(raw: string | P2PMessage) {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    this.sentPackets.push(parsed);
  }

  public close() {
    this.readyState = 3;
    this.emit('close', { code: 1000, reason: 'closed' });
  }

  public emit(ev: string, payload: any) {
    (this.listeners[ev] || []).forEach(fn => fn(payload));
  }

  public receiveFromServer(msg: P2PMessage) {
    this.emit('message', { data: JSON.stringify(msg) });
  }
}

function makeBlock(overrides: Partial<Block> = {}): Block {
  return {
    id: overrides.id || 'blk_1',
    name: overrides.name || 'Part',
    type: overrides.type || 'Block',
    shape: overrides.shape || 'cube',
    x: overrides.x ?? 0,
    y: overrides.y ?? 2,
    z: overrides.z ?? 0,
    scale: overrides.scale || [4, 2, 4],
    color: overrides.color || '#3366ff',
    rotation: overrides.rotation || [0, 0, 0],
    pinned: overrides.pinned ?? true,
    solid: overrides.solid ?? true,
    ...overrides
  };
}

async function connectTestClient(options?: { role?: 'co' | 'dev' | 'mod' | 'user'; isAdmin?: boolean }) {
  const sockets: MockWebSocket[] = [];
  const prevWs = (globalThis as any).WebSocket;
  (globalThis as any).WebSocket = class extends MockWebSocket {
    constructor(url: string) {
      super(url);
      sockets.push(this);
    }
  };

  try {
    const client = new P2PManager(
      'player_1',
      'JogadorTeste',
      { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' },
      options?.role || 'dev',
      options?.isAdmin ?? true,
      false
    );

    const blocks: Block[] = [
      makeBlock({ id: 'InitialScripts', name: 'InitialScripts', type: 'Folder', parentId: 'Workspace' }),
      makeBlock({ id: 'InitialItems', name: 'InitialItems', type: 'Folder', parentId: 'Workspace' }),
      makeBlock({
        id: 'pad_direct',
        name: 'TouchPad',
        type: 'Block',
        x: 0,
        y: 1,
        z: 0
      }),
      makeBlock({
        id: 'pad_direct_script',
        name: 'TouchScript',
        type: 'Script',
        parentId: 'pad_direct',
        source: '',
        // Server strips source on INIT and marks hasServerScript = true
        hasServerScript: true
      } as any),
      makeBlock({
        id: 'pad_global_target',
        name: 'GlobalTouchTarget',
        type: 'Block',
        x: 6,
        y: 1,
        z: 0
      }),
      makeBlock({
        id: 'btn_click',
        name: 'ClickButton',
        type: 'Block',
        x: 10,
        y: 2,
        z: 0
      }),
      makeBlock({
        id: 'hazard_lava',
        name: 'Lava',
        type: 'Block',
        action: 'kill',
        x: 14,
        y: 1,
        z: 0
      }),
      makeBlock({
        id: 'chair_1',
        name: 'Chair',
        className: 'Seat',
        shape: 'chair',
        x: 2,
        y: 1,
        z: 8
      }),
      makeBlock({
        id: 'sword_1',
        name: 'Espada',
        type: 'Tool',
        parentId: 'InitialItems'
      }),
      makeBlock({
        id: 'dyn_ball',
        name: 'Bola',
        shape: 'sphere',
        pinned: false,
        x: 4,
        y: 3,
        z: 4
      })
    ];

    const connectPromise = client.connectDedicatedServer({
      serverId: 'room_test',
      gameId: 'game_test',
      wsUrl: 'wss://gameserver.brickla.top'
    });

    await new Promise(r => setTimeout(r, 15));
    const ws = sockets[0];
    assert.ok(ws, 'MockWebSocket created');

    const joinPacket = ws.sentPackets.find(p => p.type === 'JOIN_ROOM');
    assert.ok(joinPacket, 'JOIN_ROOM sent immediately on WS open');
    assert.equal(joinPacket.payload.gameId, 'game_test');
    assert.equal(joinPacket.payload.uid, 'player_1');

    // Simulate server INIT response
    ws.receiveFromServer({
      type: 'INIT',
      senderUid: '__dedicated_server__',
      payload: {
        hostUid: '__dedicated_server__',
        serverId: 'room_test',
        gameId: 'game_test',
        blocks,
        players: [],
        lighting: { brightness: 1, time: 14 },
        baseplate: { visible: true, color: '#22c55e', size: [100, 1, 100] },
        mySpawn: { x: 0, y: 0.7, z: 0 }
      }
    });

    const ok = await connectPromise;
    assert.equal(ok, true);
    return { client, ws, blocks };
  } finally {
    (globalThis as any).WebSocket = prevWs;
  }
}

test('Dedicated Server Client Events: sends ALL player inputs, interactions, tools, seats, chat, network, physics, block requests & admin commands', async () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();
  playerStateStore.configure({ isAuthority: () => false });

  const { client, ws, blocks } = await connectTestClient({ role: 'dev', isAdmin: true });

  // Wire activeSession exactly like GameCanvas does in dedicated server client mode
  activeSession.isHostAuthority = false;
  activeSession.p2pManager = client;
  activeSession.getLiveBlocks = () => blocks;
  activeSession.sendClientCommand = (cmd, data) => client.sendClientCommand(cmd, data);
  activeSession.sendNetworkMessage = (name, data) => client.sendNetworkMessage(name, data);
  activeSession.sendPhysicsImpulse = (blockId, impulse, point) => client.sendPhysicsImpulse(blockId, impulse, point);
  const api = createGameApi(blocks, () => {}, () => {}, 'JogadorTeste', () => {});
  try {
    ws.sentPackets.length = 0; // clear handshake packets

    // 1. Walking & jumping -> PLAYER_INPUT with clamped/rounded movement and monotonic seq
    client.sendPlayerInput({
      moveX: 0.707106,
      moveZ: -0.707106,
      jump: true,
      rotY: 1.5707,
      anim: 'jump',
      x: 1.23456,
      y: 2.5,
      z: -3.4,
      vx: 2.25,
      vy: 8.5,
      vz: -2.25
    });
    const inputPkt = ws.sentPackets.find(p => p.type === 'PLAYER_INPUT');
    assert.ok(inputPkt, 'PLAYER_INPUT packet sent');
    assert.equal(inputPkt.payload.jump, true);
    assert.equal(inputPkt.payload.anim, 'jump');
    assert.equal(inputPkt.payload.moveX, 0.707);
    assert.equal(inputPkt.payload.x, 1.235);
    assert.equal(typeof inputPkt.seq, 'number');

    // 2. Touch -> ENTITY_TOUCHED (child server-marked Script on part)
    dispatchEntityTouched('pad_direct');
    const touchCmd = ws.sentPackets.find(p => p.type === 'CLIENT_COMMAND' && p.payload.cmd === 'ENTITY_TOUCHED');
    assert.ok(touchCmd, 'ENTITY_TOUCHED packet sent for part with server script');
    assert.equal(touchCmd.payload.blockId, 'pad_direct');

    // 3. Pointer clicks, mousedown, mouseup & interact -> ENTITY_* commands
    dispatchEntityMouseDown('btn_click', { x: 10, y: 2, z: 0 }, 0);
    dispatchEntityClick('btn_click', { x: 10, y: 2, z: 0 }, 0);
    dispatchEntityMouseUp('btn_click', { x: 10, y: 2, z: 0 }, 0);
    dispatchEntityInteract('btn_click');

    const cmds = ws.sentPackets
      .filter(p => p.type === 'CLIENT_COMMAND')
      .map(p => p.payload.cmd);
    assert.equal(cmds.includes('ENTITY_MOUSEDOWN'), true);
    assert.equal(cmds.includes('ENTITY_CLICK'), true);
    assert.equal(cmds.includes('ENTITY_MOUSEUP'), true);
    assert.equal(cmds.includes('ENTITY_INTERACT'), true);

    // 4. Built-in block action -> BLOCK_ACTION
    activeSession.sendClientCommand?.('BLOCK_ACTION', { blockId: 'hazard_lava' });
    const actCmd = ws.sentPackets.find(p => p.type === 'CLIENT_COMMAND' && p.payload.cmd === 'BLOCK_ACTION');
    assert.ok(actCmd, 'BLOCK_ACTION sent');
    assert.equal(actCmd.payload.blockId, 'hazard_lava');

    // 5. Respawn confirmation -> PLAYER_RESPAWNED
    activeSession.sendClientCommand?.('PLAYER_RESPAWNED', { x: 0, y: 0.7, z: 0 });
    const respawnCmd = ws.sentPackets.find(p => p.type === 'CLIENT_COMMAND' && p.payload.cmd === 'PLAYER_RESPAWNED');
    assert.ok(respawnCmd, 'PLAYER_RESPAWNED sent');

    // 6. Tool lifecycle -> TOOL_EQUIPPED, TOOL_ACTIVATED, TOOL_DEACTIVATED, TOOL_UNEQUIPPED, TOOL_DROP
    const sword = blocks.find(b => b.id === 'sword_1')!;
    dispatchToolEquipped(sword);
    dispatchToolActivated(sword, { x: 10, y: 2, z: 0 }, undefined, undefined, { x: 0, y: 0, z: -1 });
    dispatchToolDeactivated(sword);
    dispatchToolUnequipped(sword);
    dispatchDropTool(sword);

    const toolCmds = ws.sentPackets
      .filter(p => p.type === 'CLIENT_COMMAND')
      .map(p => p.payload.cmd);
    assert.equal(toolCmds.includes('TOOL_EQUIPPED'), true);
    assert.equal(toolCmds.includes('TOOL_ACTIVATED'), true);
    assert.equal(toolCmds.includes('TOOL_DEACTIVATED'), true);
    assert.equal(toolCmds.includes('TOOL_UNEQUIPPED'), true);
    assert.equal(toolCmds.includes('TOOL_DROP'), true);

    // 7. Seat lifecycle -> SEAT_SIT, SEAT_LEAVE + host reconciliation
    const wrapEntityFn = activeSession._cachedSessionApi!.wrapEntity;
    const seatEnt = wrapEntityFn(blocks.find(b => b.id === 'chair_1')!);
    seatLocalPlayer(seatEnt);
    unseatLocalPlayer();
    const seatCmds = ws.sentPackets
      .filter(p => p.type === 'CLIENT_COMMAND')
      .map(p => p.payload.cmd);
    assert.equal(seatCmds.includes('SEAT_SIT'), true);
    assert.equal(seatCmds.includes('SEAT_LEAVE'), true);

    // If another player owns the seat on server, client must immediately dismount
    seatLocalPlayer(seatEnt);
    applySeatStateUpdate('chair_1', true, 'other_uid');
    assert.equal(activeSession.localPlayerSeat, null);
    assert.equal(activeSession.localPlayerSitting, false);

    // 8. Chat -> CHAT
    client.sendChat('Ola servidor dedicado!');
    const chatPkt = ws.sentPackets.find(p => p.type === 'CHAT');
    assert.ok(chatPkt, 'CHAT packet sent');
    assert.equal(chatPkt.payload.text, 'Ola servidor dedicado!');

    // 9. Network API toServer -> NET_MSG (and reserved channels blocked)
    const net = api.Network;
    net.toServer('ComprarItem', { item: 'pocao', qtd: 2 });
    net.toServer('SEAT_STATE', { spoof: true });
    net.toServer('__brk.res', { spoof: true });
    const netMsgs = ws.sentPackets.filter(p => p.type === 'NET_MSG');
    assert.equal(netMsgs.length, 1);
    assert.equal(netMsgs[0].payload.name, 'ComprarItem');

    // 10. Physics impulse hint -> PHYSICS_IMPULSE
    activeSession.sendPhysicsImpulse?.('dyn_ball', { x: 0, y: 12, z: -4 });
    const impPkt = ws.sentPackets.find(p => p.type === 'PHYSICS_IMPULSE');
    assert.ok(impPkt, 'PHYSICS_IMPULSE packet sent');
    assert.equal(impPkt.payload.blockId, 'dyn_ball');

    // 11. Block reconciliation -> REQUEST_BLOCK
    client.requestBlocks(['missing_1'], ['pad_direct', 'ghost_1']);
    const reqBlkPkt = ws.sentPackets.find(p => p.type === 'REQUEST_BLOCK');
    assert.ok(reqBlkPkt, 'REQUEST_BLOCK packet sent');
    assert.deepEqual(reqBlkPkt.payload.ids, ['missing_1']);

    // 12. Admin F9 command -> ADMIN_COMMAND
    const adminOk = client.sendAdminCommand({ action: 'exec_lua', code: 'print(123)' });
    assert.equal(adminOk, true);
    const adminPkt = ws.sentPackets.find(p => p.type === 'ADMIN_COMMAND');
    assert.ok(adminPkt, 'ADMIN_COMMAND packet sent');
    assert.equal(adminPkt.payload.action, 'exec_lua');
  } finally {
    client.destroy();
    resetRuntimeSession();
    resetExtendedRuntime();
  }
});

test('Dedicated Server Inbound Sync: handles INIT.scriptStats, SCRIPT_STATS, POS_CORRECTION, and PLAYER_STATE_PATCH', async () => {
  resetRuntimeSession();
  resetExtendedRuntime();
  playerRegistry.reset();
  playerStateStore.configure({ isAuthority: () => false });

  const sockets: MockWebSocket[] = [];
  const prevWs = (globalThis as any).WebSocket;
  (globalThis as any).WebSocket = class extends MockWebSocket {
    constructor(url: string) {
      super(url);
      sockets.push(this);
    }
  };

  const client = new P2PManager(
    'player_1',
    'JogadorTeste',
    { headColor: '#fff', torsoColor: '#00f', legsColor: '#0f0' },
    'dev',
    true,
    false
  );

  try {
    let initialStateReceived: any = null;
    const receivedScriptStatsUpdates: any[][] = [];
    const corrections: Array<{ x: number; y: number; z: number; vx?: number; vy?: number; vz?: number }> = [];

    client.onInitialGameState = (st) => {
      initialStateReceived = st;
    };
    client.onScriptStats = (stats) => {
      receivedScriptStatsUpdates.push(stats);
    };
    client.onPositionCorrection = (pos) => {
      corrections.push(pos);
    };
    client.onPlayerStatePatch = (patch) => {
      playerStateStore.applyPatch(patch);
    };

    const connectPromise = client.connectDedicatedServer({
      serverId: 'room_stats',
      gameId: 'game_stats',
      wsUrl: 'wss://gameserver.brickla.top'
    });
    await new Promise(r => setTimeout(r, 15));
    const ws = sockets[0];
    assert.ok(ws);

    ws.receiveFromServer({
      type: 'INIT',
      senderUid: '__dedicated_server__',
      payload: {
        hostUid: '__dedicated_server__',
        serverId: 'room_stats',
        gameId: 'game_stats',
        blocks: [],
        players: [],
        scriptStats: [
          {
            id: 'scr_1',
            name: 'GameLoop',
            parentName: 'InitialScripts',
            runs: 1,
            errors: 0,
            lastRunAt: 1000,
            lastError: '',
            isEmpty: false,
            lineCount: 14,
            hasServerSource: true,
            scope: 'server'
          }
        ],
        playerStates: {
          player_1: {
            uid: 'player_1',
            rev: 1,
            health: 100,
            maxHealth: 100,
            walkSpeed: 16,
            scale: 1,
            forceField: false,
            leaderstats: {}
          }
        },
        lighting: { brightness: 1, time: 14 },
        baseplate: { visible: true, color: '#22c55e', size: [100, 1, 100] },
        mySpawn: { x: 0, y: 0.7, z: 0 }
      }
    });

    const ok = await connectPromise;
    assert.equal(ok, true);
    assert.ok(Array.isArray(initialStateReceived?.scriptStats));
    assert.equal(initialStateReceived.scriptStats[0].lineCount, 14);
    assert.equal(initialStateReceived.scriptStats[0].runs, 1);

    // Live SCRIPT_STATS update (e.g., error in callback)
    ws.receiveFromServer({
      type: 'SCRIPT_STATS',
      senderUid: '__dedicated_server__',
      payload: {
        stats: [
          {
            id: 'scr_1',
            name: 'GameLoop',
            parentName: 'InitialScripts',
            runs: 1,
            errors: 1,
            lastRunAt: 2000,
            lastError: 'attempt to index nil value',
            isEmpty: false,
            lineCount: 14,
            hasServerSource: true,
            scope: 'server'
          }
        ]
      }
    });
    assert.equal(receivedScriptStatsUpdates.length, 1);
    assert.equal(receivedScriptStatsUpdates[0][0].errors, 1);

    // Spoofed SCRIPT_STATS from another uid must be rejected
    ws.receiveFromServer({
      type: 'SCRIPT_STATS',
      senderUid: 'hacker_uid',
      payload: { stats: [{ id: 'scr_1', runs: 999 }] }
    });
    assert.equal(receivedScriptStatsUpdates.length, 1);

    // Monotonic POS_CORRECTION
    ws.receiveFromServer({
      type: 'POS_CORRECTION',
      senderUid: '__dedicated_server__',
      payload: { corrSeq: 2, x: 5, y: 2, z: -3, vy: 12 }
    });
    ws.receiveFromServer({
      type: 'POS_CORRECTION',
      senderUid: '__dedicated_server__',
      payload: { corrSeq: 1, x: 99, y: 99, z: 99 } // stale, must be ignored
    });
    assert.equal(corrections.length, 1);
    assert.equal(corrections[0].x, 5);
    assert.equal(corrections[0].vy, 12);

    // PLAYER_STATE_PATCH syncs health/walkSpeed/leaderstats
    ws.receiveFromServer({
      type: 'PLAYER_STATE_PATCH',
      senderUid: '__dedicated_server__',
      payload: {
        uid: 'player_1',
        rev: 3,
        patch: { health: 65, walkSpeed: 28, leaderstats: { Moedas: 50 } }
      }
    });
    const st = playerStateStore.getState('player_1');
    assert.equal(st?.health, 65);
    assert.equal(st?.walkSpeed, 28);
    assert.equal(st?.leaderstats?.Moedas, 50);
  } finally {
    (globalThis as any).WebSocket = prevWs;
    client.destroy();
    resetRuntimeSession();
    resetExtendedRuntime();
  }
});
