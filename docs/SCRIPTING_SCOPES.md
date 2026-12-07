# Brickla Scripting Scopes & Multiplayer Synchronization

This document describes how Brickla separates **Server (`Host`)** and **Client** Lua script execution and synchronizes state in P2P multiplayer rooms.

---

## 1. Script Placement & Execution Scopes

`classifyScriptExecution` determines a script's scope from its `parentId` ancestry:

| Location | Scope | Where It Runs |
| --- | --- | --- |
| `GuiScripts` (or any descendant of `GuiScripts`) | `client` | Runs on **every peer** (clients and host). |
| `Workspace` / parts / `InitialScripts` / anywhere else | `server` | Runs **only on the Host** (`isHostAuthority`). |

- **Server scripts with `@HTML`**: Non-host clients mount the declared `@HTML` DOM snippet locally without running the server Lua code; the Host replicates dynamic `Gui:*` calls via `GUI_SYNC` and `INIT` snapshots.
- **No direct cross-scope mutation**: Client scripts should never assume local block or player-stat mutations replicate globally. Use `Network.toServer` / `Network.ask` to request server actions.

---

## 2. API Scope Rules & Dev Console Warnings

In development, Brickla logs deduplicated `[Scope]` warnings (and `/scopes` in the Developer Console lists script scopes and `peerRole`):

- **Server-only APIs** (Host-authoritative): `Player:setStat`, `Player:addStat`, `Player:setTeam`, `Player:setHealth`, `Player:takeDamage`, `Player:heal`, `Player:respawn`, `Player:kick`, `Network.toClient`, `Network.toAll`, `Network.onServer`, `Teams.*`, `Lighting.*`, persistent `World:spawn` / world mutation.
- **Client-only APIs**: `Input.*`, `Camera.*`, local `Gui:on` DOM handlers, `Gui:prompt` / `Gui:confirm`.
- **Shared APIs**: Reading properties (`Player.host`, `Players.getAll()`, `World:find()`, `Tween`), math/utility helpers, `Debug:log`.

---

## 3. Player Lifecycle & Identity (`Players` / `Player`)

- **UID-keyed registry**: Players are tracked by unique `uid` (not display name), including the Host.
- **`Player.host`**: Resolves to the current room Host's `PlayerProxy`.
- **`Player.local`**:
  - In `client` scope: always the local peer's player.
  - In `server` scope: resolves to the triggering player inside player events (`touch`, `click`, `onServer`, `join`, `leave`, tool events), or logs a `[Scope]` warning outside player events.
- **`Players.on('join', fn)` / `Players.on('leave', fn)`** (and `Player.onPlayerAdded` / `Player.onPlayerRemoving`):
  - When a script connects `join`, it fires **immediately** for all currently active players (including the Host), passing `(player, migrated)`.
  - `migrated` is `true` if the Host migrated mid-match and the script booted on the newly elected Host.

---

## 4. Authoritative Player State (`PlayerStateStore`)

Player stats (`leaderstats`), `team`, `health`, `maxHealth`, `walkSpeed`, and `scale` live in the Host-authoritative `PlayerStateStore` (keyed by `uid` with monotonic `rev`):

- `addStat(name, delta)` applies atomically on the Host without race conditions.
- State changes emit reliable `PLAYER_STATE_PATCH` deltas to all clients; late joiners receive the full snapshot during `INIT`.
- Clients cannot overwrite `leaderstats` or `team` via position (`POS`) packets or legacy broadcast messages.

---

## 5. Directional Networking (`Network`)

Prefer directional channels over the legacy symmetric bus:

- **Client → Host**: `Network.toServer(channel, ...args)` and `Network.onServer(channel, function(player, ...args) ... end)` (the `player` argument is bound from the authenticated peer `uid`, ignoring any client payload `senderUid`).
- **Host → Client(s)**:
  - `Network.toClient(playerOrUid, channel, ...args)` (unicast)
  - `Network.toAll(channel, ...args)` (broadcast)
  - `Network.toOthers(exceptPlayerOrUid, channel, ...args)`
  - `Network.onClient(channel, function(...args) ... end)`
- **RPC**: `Network.ask(channel, ...args)` sends Client → Host, awaits `Network.handle(channel, fn)`, and replies unicast only to the requester (`sendToUid`).
- **Reserved prefix**: Channels starting with `__brk.` are reserved for internal RPC/system framing.

*(Legacy `Network.send`, `Network.on`, `Network.invoke`, `Network.handle`, and `Network.request` remain as backward-compatible aliases with dev warnings where directional misuse is detected.)*

---

## 6. Local-Only Spawning & Block Replication

- Pass `{ localOnly = true }` when spawning client-side visual/VFX blocks via `World.spawn` (or `SelectionBox` / local indicators):
  ```lua
  local fx = World.spawn("sphere", { x = 0, y = 5, z = 0, localOnly = true })
  ```
  `localOnly` blocks are excluded from `INIT`, `BLOCK_PATCH`, `BLOCK_XFORM`, and `PHYSICS_SYNC`.
- Host block mutations replicate through `createBlockUpdateApplier`:
  - Property diffs use reliable `BLOCK_PATCH` (`{ id, rev, set }`).
  - Smooth high-frequency transforms (`Tween` / `fastUpdateBlockVisual`) batch into 30 Hz `BLOCK_XFORM` frames over the unreliable `state` data channel.

---

## 7. Host Migration & Background Simulation

- **Idempotent migration (`createdBy`)**: During Host migration (`onHostMigrated`), `PlayerStateStore` and `PlayerRegistry` reconcile existing players before server startup scripts re-run with `migrated = true`. `World.spawn` uses deterministic `createdBy: { scriptId, key }` keys so inherited map entities are not duplicated on the new Host.
- **Background tab fallback**: When the Host switches tabs (`document.hidden`), a 33ms fallback interval continues stepping server `PhysicsEngine` + `dispatchFrameUpdate`, and displays a dismissible HUD reminder to keep the Host tab active for 60Hz performance.
