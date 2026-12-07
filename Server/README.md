# Brickla Dedicated Game Server (C++ / Linux)

Authoritative multiplayer physics (Bullet3) and Lua scripting (Lua 5.4) server for Brickla (`wss://gameserver.brickla.top`).

## Features
- **Authoritative Physics (Bullet Physics)**: Static/dynamic block colliders, player capsule movement, knockback, explosions, raycasts, spatial queries, gravity & dynamic rigid body sync at 20 Hz.
- **Authoritative Server Lua VM (Lua 5.4)**: Runs server scripts (`Workspace`, parts, tools, `Teams`, `Lighting`, `Sound`, `Debris`, `Tween`, `Network`, `Chat`, `Gui`, `Players`) with an instruction-count watchdog against infinite loops.
- **WebSocket + HTTP on one port**:
  - `wss://gameserver.brickla.top` -> WebSocket game room protocol
  - `GET /health` -> server status
  - `GET /servers?gameId=<id>` -> active rooms list
  - `GET /counts` -> online player counts per game
- **Map & Identity Integration**: Loads authoritative game `mapData`, `baseplate`, `lighting`, and server scripts directly from Firestore (`blocka-3b9e2`) via HTTPS and enforces anti-cheat movement plausibility, rate limits, and server-side tool/seat/command validation.

## Quick Start on Ubuntu / Debian VPS

1. Install dependencies:
```bash
chmod +x install_deps.sh
./install_deps.sh
```

2. Compile:
```bash
make -j$(nproc)
```

3. Run:
```bash
./brickla-server --host 127.0.0.1 --port 8080
```

4. Configure HTTPS/WSS with Nginx + Certbot (`wss://gameserver.brickla.top`):
- Copy `deploy/nginx-gameserver.conf` to `/etc/nginx/sites-available/gameserver.brickla.top`
- Enable site and issue certificate with `sudo certbot --nginx -d gameserver.brickla.top`
- Install `deploy/brickla-server.service` to `/etc/systemd/system/brickla-server.service` and enable with `systemctl enable --now brickla-server`

## Environment Variables
- `PORT`: Listening port (default `8080`)
- `HOST`: Bind address (default `0.0.0.0`)
- `FIREBASE_PROJECT_ID`: Firebase project ID (default `blocka-3b9e2`)
- `FIRESTORE_DATABASE_ID`: Firestore database ID (default `(default)`)
- `ALLOW_CLIENT_MAP_SEED`: Allow fallback client map metadata when offline (`1` or `0`, default `1`)
