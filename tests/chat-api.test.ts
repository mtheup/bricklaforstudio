import test from 'node:test';
import assert from 'node:assert/strict';

// Browser-safe shims for Node runtime testing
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

import {
  createGameApi,
  activeSession,
  resetRuntimeSession,
  dispatchChatMessage
} from '../src/api/GameApiBridge';
import { runLuaScript } from '../src/api/luaApi';
import type { Block } from '../src/types';

test('Chat API & Detection Engine Unit Tests', async (t) => {
  resetRuntimeSession();

  const blocks: Block[] = [
    {
      id: 'part_door',
      name: 'Door',
      type: 'Basic',
      shape: 'cube',
      x: 0,
      y: 0,
      z: 0,
      scale: [2, 4, 1],
      color: '#8b4513'
    }
  ];

  const logs: string[] = [];
  const logOutput = (msg: string) => logs.push(msg);
  const updateBlocks = () => {};

  const api = createGameApi(
    blocks,
    updateBlocks,
    logOutput,
    'TestPlayer',
    {
      getHealth: () => 100,
      setHealth: () => {},
      getWalkSpeed: () => 16,
      setWalkSpeed: () => {}
    }
  );

  await t.test('globals Chat, say, game, workspace exist and are populated', () => {
    assert.ok(api.Chat, 'Chat service should be present');
    assert.ok(api.say, 'say global should be present');
    assert.ok(api.game, 'game global should be present');
    assert.ok(api.workspace, 'workspace global should be present');
    assert.strictEqual(api.game.GetService('Chat'), api.Chat);
    assert.strictEqual(api.game.GetService('Players'), api.Players);
    assert.strictEqual(api.game.GetService('Workspace'), api.World);
  });

  await t.test('Chat.detect triggers on keyword matches', () => {
    let detectedKeyword = '';
    let detectedSender = '';

    const sub = api.Chat.detect('magic', (player: any, match: string, raw: string) => {
      detectedKeyword = match;
      detectedSender = player?.Name || player?.name;
    });

    dispatchChatMessage('TestPlayer', 'I found a magic crystal!', 'local_host');
    assert.strictEqual(detectedKeyword, 'magic');
    assert.strictEqual(detectedSender, 'TestPlayer');

    // Test unsubscribe
    detectedKeyword = '';
    sub.Disconnect();
    dispatchChatMessage('TestPlayer', 'Another magic item', 'local_host');
    assert.strictEqual(detectedKeyword, '');
  });

  await t.test('Chat.onCommand handles prefix and space-separated arguments', () => {
    let executedCommand = '';
    let receivedArgs: any = null;
    let senderName = '';

    api.Chat.onCommand('heal', (player: any, args: any, raw: string) => {
      executedCommand = 'heal';
      receivedArgs = args;
      senderName = player?.Name || player?.name;
    });

    // Test with colon prefix :heal 50
    dispatchChatMessage('TestPlayer', ':heal 50 potion', 'local_host');
    assert.strictEqual(executedCommand, 'heal');
    assert.strictEqual(receivedArgs[0], '50');
    assert.strictEqual(receivedArgs[1], 'potion');
    assert.strictEqual(receivedArgs[1], '50'); // 1-indexed Lua compatibility
    assert.strictEqual(receivedArgs[2], 'potion');

    // Test with slash prefix /heal
    executedCommand = '';
    dispatchChatMessage('TestPlayer', '/heal 100', 'local_host');
    assert.strictEqual(executedCommand, 'heal');
    assert.strictEqual(receivedArgs[0], '100');

    // Test with exclamation prefix !heal
    executedCommand = '';
    dispatchChatMessage('TestPlayer', '!heal', 'local_host');
    assert.strictEqual(executedCommand, 'heal');
  });

  await t.test('player.Chatted and Players.Chatted fire on chat dispatch', () => {
    let playerChattedMsg = '';
    let playersGlobalMsg = '';

    api.Player.local.Chatted.Connect((msg: string) => {
      playerChattedMsg = msg;
    });

    api.Players.Chatted.Connect((player: any, msg: string) => {
      playersGlobalMsg = `${player?.Name}: ${msg}`;
    });

    dispatchChatMessage('TestPlayer', 'Hello world!', 'local_host');
    assert.strictEqual(playerChattedMsg, 'Hello world!');
    assert.strictEqual(playersGlobalMsg, 'TestPlayer: Hello world!');
  });

  await t.test('say.chat sends messages and triggers onSendChatMessage hook', () => {
    let sentText = '';
    let sentSender = '';

    activeSession.onSendChatMessage = (text, sender) => {
      sentText = text;
      sentSender = sender || '';
    };

    api.say.chat('Hello from say.chat');
    assert.strictEqual(sentText, 'Hello from say.chat');
    assert.strictEqual(sentSender, 'TestPlayer');
  });

  await t.test('Lua Script Execution: Chat, say.chat, game:GetService("Chat")', () => {
    const luaScript = `
      local ChatService = game:GetService("Chat")
      local detected = false

      ChatService.onCommand("open", function(player, args)
        print("LUA_COMMAND_OPEN:" .. tostring(args[1] or "all"))
      end)

      ChatService.detect("secret", function(player, match)
        print("LUA_DETECTED_SECRET:" .. tostring(match))
      end)

      Player.local.Chatted:Connect(function(msg)
        print("LUA_PLAYER_CHATTED:" .. tostring(msg))
      end)

      say.chat("Lua greeted the chat!")
    `;

    runLuaScript(
      luaScript,
      blocks,
      updateBlocks,
      logOutput,
      'TestPlayer'
    );

    assert.ok(logs.some(l => l.includes('Lua greeted the chat!')), 'say.chat should have sent message');

    // Dispatch chat commands and verify Lua handlers fired
    dispatchChatMessage('TestPlayer', ':open door', 'local_host');
    assert.ok(logs.some(l => l.includes('LUA_COMMAND_OPEN:door')), 'Lua onCommand should have fired');

    dispatchChatMessage('TestPlayer', 'The secret password is 123', 'local_host');
    assert.ok(logs.some(l => l.includes('LUA_DETECTED_SECRET:secret')), 'Lua detect should have fired');

    dispatchChatMessage('TestPlayer', 'Test chatted message', 'local_host');
    assert.ok(logs.some(l => l.includes('LUA_PLAYER_CHATTED:Test chatted message')), 'Lua player.Chatted should have fired');
  });
});
