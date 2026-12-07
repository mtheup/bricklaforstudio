#include "Room.hpp"
#include "JsonUtils.hpp"
#include <algorithm>
#include <cmath>
#include <iostream>

namespace brickla {

namespace {

std::string toLowerStr(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return s;
}

bool isServerOnlyChannel(const std::string& ch) {
  static const std::set<std::string> blocked = {
      "REMOTE_PLAYER_ACTION", "GUI_SYNC", "SOUND_SYNC", "SYNC_LIGHTING",
      "SYNC_TEAMS_LIST", "SYNC_LEADERSTATS", "SYNC_TEAM", "SEAT_STATE", "EXPLOSION_FX", "CAMERA_FX"};
  if (blocked.count(ch) > 0) return true;
  if (ch.rfind("__brk.", 0) == 0 && ch != "__brk.req") return true;
  return false;
}

std::string makeMsg(const std::string& type, const nlohmann::json& payload, const std::string& senderUid = "__dedicated_server__", uint64_t seq = 0) {
  nlohmann::json env = {
      {"type", type},
      {"senderUid", senderUid},
      {"payload", payload}};
  if (seq > 0) env["seq"] = seq;
  return env.dump();
}

} // namespace

Room::Room(std::string serverId, std::string gameId, int maxPlayers, SendFn sendFn, BroadcastFn broadcastFn, DisconnectFn disconnectFn)
    : serverId_(std::move(serverId)),
      gameId_(std::move(gameId)),
      maxPlayers_(std::max(1, std::min(100, maxPlayers))),
      createdAtMs_(nowMs()),
      lastActivityMs_(nowMs()),
      sendFn_(std::move(sendFn)),
      broadcastFn_(std::move(broadcastFn)),
      disconnectFn_(std::move(disconnectFn)) {
  lua_ = std::make_unique<LuaRuntime>(this);
}

Room::~Room() = default;

void Room::initializeWorld(
    const std::vector<BlockData>& blocks,
    const BaseplateData& baseplate,
    const LightingData& lighting,
    const std::string& creatorUid) {
  if (worldInitialized_) return;
  initialBlocks_ = blocks;
  initialBaseplate_ = baseplate;
  initialLighting_ = lighting;
  baseplate_ = baseplate;
  lighting_ = lighting;
  creatorUid_ = creatorUid;
  devConsoleHistory_.clear();

  worldTimeScale_ = 1.0;
  blocksById_.clear();
  blockOrder_.clear();
  for (const auto& b : blocks) {
    blocksById_[b.id] = b;
    blockOrder_.push_back(b.id);
  }
  rebuildScriptParentSet();

  physics_.init(blocks, baseplate_);
  lua_->reset();
  lua_->startAllScripts(blocks);
  lua_->fireWorldEvent("mapLoaded");
  worldInitialized_ = true;
}

void Room::reloadWorld() {
  if (!worldInitialized_) return;
  worldTimeScale_ = 1.0;
  seatOwners_.clear();
  zoneOverlaps_.clear();
  serverHtmlMounts_.clear();
  guiOpsLog_.clear();
  pendingXforms_.clear();
  prevDynStates_.clear();
  teams_.clear();
  devConsoleHistory_.clear();

  baseplate_ = initialBaseplate_;
  lighting_ = initialLighting_;

  blocksById_.clear();
  blockOrder_.clear();
  for (const auto& b : initialBlocks_) {
    blocksById_[b.id] = b;
    blockOrder_.push_back(b.id);
  }
  rebuildScriptParentSet();

  physics_.init(initialBlocks_, baseplate_);

  int64_t tNow = nowMs();
  for (auto& [uid, pl] : players_) {
    pl.hasCheckpoint = false;
    pl.seatedBlockId.clear();
    pl.equippedTool = nullptr;
    pl.equippedToolVisual = nullptr;
    pl.ownedToolIds.clear();
    pl.virtualTools.clear();
    pl.health = 100.0;
    pl.maxHealth = 100.0;
    pl.walkSpeed = 16.0;
    pl.jumpPower = 50.0;
    pl.scale = 1.0;
    pl.forceField = false;
    pl.forceFieldUntilMs = 0;
    pl.deadSinceMs = 0;
    pl.respawnGraceUntilMs = tNow + 2000;
    pl.teleportGraceUntilMs = tNow + 1200;
    pl.rev += 1;

    for (const auto& [bid, b] : blocksById_) {
      std::string pLow = toLowerStr(b.parentId);
      if (b.type == "Tool" && (pLow == "initialitems" || pLow == "starterpack")) {
        pl.ownedToolIds.insert(bid);
      }
    }

    Vec3 sp = findBestSpawnStuds();
    pl.x = studsToUnits(sp.x);
    pl.y = studsToUnits(sp.y);
    pl.z = studsToUnits(sp.z);
    pl.prevAuthX = pl.x;
    pl.prevAuthY = pl.y;
    pl.prevAuthZ = pl.z;
    physics_.addOrUpdatePlayer(pl.uid, pl.x, pl.y, pl.z, pl.scale);
  }

  lua_->reset();
  lua_->startAllScripts(initialBlocks_);
  lua_->fireWorldEvent("mapLoaded");

  for (const auto& [uid, pl] : players_) {
    sendFn_(uid, makeMsg("INIT", buildInitPayloadFor(pl)));
    if (isRoomAdmin(pl)) {
      for (const auto& entry : devConsoleHistory_) {
        sendFn_(uid, makeMsg("DEV_CONSOLE_LOG", entry));
      }
    }
    lua_->firePlayerEvent("playerAdded", uid);
  }
  emitDevConsoleLog("Mapa e scripts recarregados no servidor.", "info", "CommandLine");
}

Vec3 Room::findBestSpawnStuds(const std::string& teamName) const {
  if (!teamName.empty()) {
    for (const auto& t : teams_) {
      if (t.name == teamName && t.hasSpawn) {
        return {t.spawnX, t.spawnY, t.spawnZ};
      }
    }
  }
  std::vector<const BlockData*> spawns;
  for (const auto& id : blockOrder_) {
    auto it = blocksById_.find(id);
    if (it != blocksById_.end() && it->second.shape == "spawn") {
      spawns.push_back(&it->second);
    }
  }
  if (!spawns.empty()) {
    const auto* sp = spawns[players_.size() % spawns.size()];
    double yTop = sp->y + (sp->scale[1] * 0.5) + 3.0;
    return {sp->x, yTop, sp->z};
  }
  return {0.0, 3.5, 0.0};
}

bool Room::addPlayer(const PlayerSessionData& initialPlayer, std::string& rejectCode, std::string& rejectReason) {
  lastActivityMs_ = nowMs();

  auto existingIt = players_.find(initialPlayer.uid);
  if (existingIt != players_.end()) {
    // Session conflict (273) on old connection
    sendFn_(initialPlayer.uid, makeMsg("SESSION_CONFLICT", {{"reason", "This account launched the experience from another device. (Error Code: 273)"}}));
    disconnectFn_(initialPlayer.uid, "session_conflict");
    players_.erase(existingIt);
    physics_.removePlayer(initialPlayer.uid);
  } else if (static_cast<int>(players_.size()) >= maxPlayers_) {
    rejectCode = "server_full";
    rejectReason = "Server is full.";
    return false;
  }

  PlayerSessionData pl = initialPlayer;
  Vec3 sp = findBestSpawnStuds();
  pl.x = studsToUnits(sp.x);
  pl.y = studsToUnits(sp.y);
  pl.z = studsToUnits(sp.z);
  pl.prevAuthX = pl.x;
  pl.prevAuthY = pl.y;
  pl.prevAuthZ = pl.z;
  pl.prevPosTimeMs = nowMs();
  pl.lastHeartbeatMs = nowMs();
  pl.respawnGraceUntilMs = nowMs() + 2000;
  pl.teleportGraceUntilMs = nowMs() + 1200;

  // Assign starter tools
  for (const auto& [bid, b] : blocksById_) {
    std::string pLow = toLowerStr(b.parentId);
    if (b.type == "Tool" && (pLow == "initialitems" || pLow == "starterpack")) {
      pl.ownedToolIds.insert(bid);
    }
  }

  // Auto-assignable team if teams exist
  if (!teams_.empty()) {
    for (const auto& t : teams_) {
      if (t.autoAssignable) {
        pl.teamName = t.name;
        pl.teamColor = t.color;
        break;
      }
    }
  }

  players_[pl.uid] = pl;
  physics_.addOrUpdatePlayer(pl.uid, pl.x, pl.y, pl.z, pl.scale);

  // Send authoritative INIT snapshot to joining player
  sendFn_(pl.uid, makeMsg("INIT", buildInitPayloadFor(pl)));

  if (isRoomAdmin(pl)) {
    for (const auto& entry : devConsoleHistory_) {
      sendFn_(pl.uid, makeMsg("DEV_CONSOLE_LOG", entry));
    }
  }

  // Broadcast PLAYER_JOIN to everyone else
  nlohmann::json joinPayload = {
      {"uid", pl.uid},
      {"displayName", pl.displayName},
      {"avatar", pl.avatar},
      {"role", pl.role},
      {"isAdmin", pl.isAdmin},
      {"x", pl.x},
      {"y", pl.y},
      {"z", pl.z},
      {"rotY", pl.rotY},
      {"anim", pl.anim},
      {"health", pl.health},
      {"maxHealth", pl.maxHealth},
      {"walkSpeed", pl.walkSpeed},
      {"jumpPower", pl.jumpPower},
      {"scale", pl.scale},
      {"forceField", pl.forceField},
      {"teamName", pl.teamName},
      {"teamColor", pl.teamColor},
      {"leaderstats", pl.leaderstats}};
  broadcastFn_(makeMsg("PLAYER_JOIN", joinPayload, pl.uid), pl.uid);

  lua_->firePlayerEvent("playerAdded", pl.uid);
  return true;
}

void Room::removePlayer(const std::string& uid) {
  auto it = players_.find(uid);
  if (it == players_.end()) return;
  lua_->firePlayerEvent("playerRemoving", uid);

  // Release any seat owned by this player
  for (auto sIt = seatOwners_.begin(); sIt != seatOwners_.end();) {
    if (sIt->second == uid) {
      std::string seatId = sIt->first;
      sIt = seatOwners_.erase(sIt);
      sendNetworkToAll("SEAT_STATE", nlohmann::json::array({{{"seatId", seatId}, {"occupied", false}, {"occupiedUid", nullptr}}}));
      lua_->firePlayerInstanceEvent(uid, "seated");
    } else {
      ++sIt;
    }
  }

  zoneOverlaps_.erase(uid);
  physics_.removePlayer(uid);
  players_.erase(it);
  lastActivityMs_ = nowMs();

  broadcastFn_(makeMsg("PLAYER_LEAVE", {{"uid", uid}}, uid), uid);
}

void Room::rebuildScriptParentSet() {
  std::vector<BlockData> allVec;
  allVec.reserve(blockOrder_.size());
  for (const auto& id : blockOrder_) {
    auto it = blocksById_.find(id);
    if (it != blocksById_.end()) allVec.push_back(it->second);
  }
  std::unordered_set<std::string> scriptIds;
  serverScriptParentIds_.clear();
  classifyServerScripts(allVec, scriptIds, serverScriptParentIds_);
}

nlohmann::json Room::buildInitPayloadFor(const PlayerSessionData& joining) const {
  std::vector<BlockData> allVec;
  allVec.reserve(blockOrder_.size());
  for (const auto& id : blockOrder_) {
    auto it = blocksById_.find(id);
    if (it != blocksById_.end()) allVec.push_back(it->second);
  }

  std::unordered_set<std::string> srvScriptIds;
  std::unordered_set<std::string> srvParentIds;
  classifyServerScripts(allVec, srvScriptIds, srvParentIds);
  auto boundTouchIds = lua_->getTouchBoundBlockIds();
  srvParentIds.insert(boundTouchIds.begin(), boundTouchIds.end());

  nlohmann::json blocksJson = nlohmann::json::array();
  nlohmann::json revsJson = nlohmann::json::array();
  for (const auto& b : allVec) {
    blocksJson.push_back(blockToClientJson(b, srvScriptIds, srvParentIds));
    if (b.rev > 0) revsJson.push_back({b.id, b.rev});
  }

  nlohmann::json playersJson = nlohmann::json::array();
  nlohmann::json statesJson = nlohmann::json::object();
  for (const auto& [uid, pl] : players_) {
    playersJson.push_back({
        {"uid", pl.uid},
        {"displayName", pl.displayName},
        {"avatar", pl.avatar},
        {"role", pl.role},
        {"isAdmin", pl.isAdmin},
        {"x", pl.x},
        {"y", pl.y},
        {"z", pl.z},
        {"rotY", pl.rotY},
        {"anim", pl.anim},
        {"vx", pl.vx},
        {"vy", pl.vy},
        {"vz", pl.vz},
        {"health", pl.health},
        {"maxHealth", pl.maxHealth},
        {"walkSpeed", pl.walkSpeed},
        {"scale", pl.scale},
        {"forceField", pl.forceField},
        {"teamName", pl.teamName},
        {"teamColor", pl.teamColor},
        {"leaderstats", pl.leaderstats},
        {"equippedToolVisual", pl.equippedToolVisual}});
    statesJson[uid] = {
        {"uid", pl.uid},
        {"rev", pl.rev},
        {"health", pl.health},
        {"maxHealth", pl.maxHealth},
        {"walkSpeed", pl.walkSpeed},
        {"jumpPower", pl.jumpPower},
        {"scale", pl.scale},
        {"forceField", pl.forceField},
        {"teamName", pl.teamName},
        {"teamColor", pl.teamColor},
        {"leaderstats", pl.leaderstats}};
  }

  nlohmann::json htmlMounts = nlohmann::json::array();
  for (const auto& [sid, html] : serverHtmlMounts_) {
    htmlMounts.push_back({{"id", sid}, {"html", html}});
  }

  nlohmann::json teamsJson = nlohmann::json::array();
  for (const auto& t : teams_) {
    nlohmann::json tj = {{"id", t.id}, {"name", t.name}, {"color", t.color}, {"autoAssignable", t.autoAssignable}};
    if (t.hasExplicitScore) {
      tj["score"] = t.score;
      tj["hasExplicitScore"] = true;
    }
    teamsJson.push_back(std::move(tj));
  }

  nlohmann::json dynArr = nlohmann::json::array();
  for (const auto& d : physics_.getDynamicStates()) {
    dynArr.push_back({
        {"id", d.id}, {"x", d.x}, {"y", d.y}, {"z", d.z},
        {"qx", d.qx}, {"qy", d.qy}, {"qz", d.qz}, {"qw", d.qw},
        {"vx", d.vx}, {"vy", d.vy}, {"vz", d.vz},
        {"avx", d.avx}, {"avy", d.avy}, {"avz", d.avz}, {"sleeping", d.sleeping}});
  }

  nlohmann::json seatsArr = nlohmann::json::array();
  for (const auto& [sid, ownerUid] : seatOwners_) {
    seatsArr.push_back({{"seatId", sid}, {"occupied", true}, {"occupiedUid", ownerUid}});
  }

  return {
      {"hostUid", "__dedicated_server__"},
      {"serverId", serverId_},
      {"gameId", gameId_},
      {"maxPlayers", maxPlayers_},
      {"blocks", blocksJson},
      {"revs", revsJson},
      {"baseplate", baseplateToJson(baseplate_)},
      {"lighting", lightingToJson(lighting_)},
      {"teams", teamsJson},
      {"players", playersJson},
      {"playerStates", statesJson},
      {"dynamicStates", dynArr},
      {"seatStates", seatsArr},
      {"scriptStats", lua_->scriptStatsToJson()},
      {"guiState", {{"htmlMounts", htmlMounts}, {"ops", guiOpsLog_}}},
      {"mySpawn", {{"x", joining.x}, {"y", joining.y}, {"z", joining.z}}}};
}

bool Room::allowRate(const std::string& key, int64_t minIntervalMs) {
  int64_t t = nowMs();
  auto it = rateLimits_.find(key);
  if (it != rateLimits_.end() && (t - it->second) < minIntervalMs) return false;
  rateLimits_[key] = t;
  return true;
}

bool Room::isWithinDistance(const PlayerSessionData& pl, const BlockData& blk, double maxStuds) const {
  auto singleCheck = [&](const BlockData& b) {
    double bx = studsToUnits(b.x);
    double by = studsToUnits(b.y);
    double bz = studsToUnits(b.z);
    double halfDiag = 0.5 * std::sqrt(
        std::pow(studsToUnits(b.scale[0]), 2) +
        std::pow(studsToUnits(b.scale[1]), 2) +
        std::pow(studsToUnits(b.scale[2]), 2));
    double dist = std::sqrt(std::pow(pl.x - bx, 2) + std::pow(pl.y - by, 2) + std::pow(pl.z - bz, 2));
    return dist <= halfDiag + studsToUnits(maxStuds);
  };
  if (blk.type == "Model" || blk.type == "Folder" || blk.type == "Tool") {
    std::vector<std::string> queue{blk.id};
    std::unordered_set<std::string> visited{blk.id};
    bool hasChildMesh = false;
    for (size_t qi = 0; qi < queue.size() && qi < 256; ++qi) {
      const std::string curId = queue[qi];
      for (const auto& [cid, cb] : blocksById_) {
        if (cb.parentId != curId || !visited.insert(cid).second) continue;
        queue.push_back(cid);
        if (cb.type != "Script" && cb.type != "Folder" && cb.type != "Model") {
          hasChildMesh = true;
          if (singleCheck(cb)) return true;
        }
      }
    }
    if (hasChildMesh && blk.scale[0] <= 1.0 && blk.scale[1] <= 1.0 && blk.scale[2] <= 1.0) {
      return singleCheck(blk);
    }
  }
  return singleCheck(blk);
}

void Room::handleIncomingMessage(const std::string& senderUid, const nlohmann::json& msg) {
  lastActivityMs_ = nowMs();
  auto pIt = players_.find(senderUid);
  if (pIt == players_.end()) return;
  PlayerSessionData& pl = pIt->second;

  std::string type = msg.value("type", "");
  const nlohmann::json& payload = msg.contains("payload") ? msg["payload"] : nlohmann::json::object();

  if (type == "HEARTBEAT") {
    pl.lastHeartbeatMs = nowMs();
    int64_t tVal = (payload.is_object() && payload.contains("t") && payload["t"].is_number()) ? payload["t"].get<int64_t>() : 0LL;
    sendFn_(senderUid, makeMsg("HEARTBEAT", {{"t", tVal}}));
    return;
  }

  if (type == "PLAYER_INPUT" || type == "POS") {
    if (!payload.is_object()) return;
    pl.input.moveX = std::clamp(payload.value("moveX", 0.0), -1.0, 1.0);
    pl.input.moveZ = std::clamp(payload.value("moveZ", 0.0), -1.0, 1.0);
    if (payload.value("jump", false)) pl.input.jump = true;
    pl.input.rotY = payload.value("rotY", pl.rotY);
    pl.rotY = pl.input.rotY;
    pl.input.anim = payload.value("anim", pl.anim);
    pl.anim = pl.input.anim;
    pl.input.seq = msg.value("seq", pl.input.seq + 1);
    pl.input.updatedAtMs = nowMs();

    // Synchronize client-predicted position after plausibility anti-cheat validation
    if (payload.contains("x") && payload.contains("y") && payload.contains("z") &&
        payload["x"].is_number() && payload["y"].is_number() && payload["z"].is_number()) {
      double cx = payload["x"].get<double>();
      double cy = payload["y"].get<double>();
      double cz = payload["z"].get<double>();
      if (std::isfinite(cx) && std::isfinite(cy) && std::isfinite(cz)) {
        int64_t t = nowMs();
        if (pl.prevPosTimeMs <= 0) pl.prevPosTimeMs = t;
        double dtSec = std::max(0.016, (t - pl.prevPosTimeMs) / 1000.0);
        double dist = std::sqrt(std::pow(cx - pl.prevAuthX, 2) + std::pow(cy - pl.prevAuthY, 2) + std::pow(cz - pl.prevAuthZ, 2));
        double maxSpeedU = (std::max(16.0, pl.walkSpeed) / 16.0) * 5.0 * 2.0 + 8.0;
        bool grace = (t < pl.teleportGraceUntilMs) || (t < pl.blastGraceUntilMs) || (t < pl.respawnGraceUntilMs);

        if (!grace && dist > maxSpeedU * dtSec + 3.5) {
          pl.cheatStrikes++;
          if (pl.cheatStrikes >= 4) {
            pl.corrSeq++;
            sendFn_(senderUid, makeMsg("POS_CORRECTION", {{"corrSeq", pl.corrSeq}, {"x", pl.x}, {"y", pl.y}, {"z", pl.z}, {"vx", pl.vx}, {"vy", pl.vy}, {"vz", pl.vz}}));
            pl.cheatStrikes = 0;
          }
          return;
        }
        pl.cheatStrikes = std::max(0, pl.cheatStrikes - 1);
        pl.prevAuthX = cx;
        pl.prevAuthY = cy;
        pl.prevAuthZ = cz;
        pl.prevPosTimeMs = t;
        pl.input.hasClientPosHint = true;
        pl.input.hintX = cx;
        pl.input.hintY = cy;
        pl.input.hintZ = cz;

        double diff = std::sqrt(std::pow(cx - pl.x, 2) + std::pow(cy - pl.y, 2) + std::pow(cz - pl.z, 2));
        if (diff <= 4.5) {
          if (payload.contains("vx") && payload["vx"].is_number() && std::isfinite(payload["vx"].get<double>())) {
            pl.vx = payload["vx"].get<double>();
          }
          if (payload.contains("vy") && payload["vy"].is_number() && std::isfinite(payload["vy"].get<double>())) {
            pl.vy = payload["vy"].get<double>();
          }
          if (payload.contains("vz") && payload["vz"].is_number() && std::isfinite(payload["vz"].get<double>())) {
            pl.vz = payload["vz"].get<double>();
          }
          if (diff > 0.08) {
            pl.x = cx;
            pl.y = cy;
            pl.z = cz;
            physics_.teleportPlayer(pl.uid, cx, cy, cz);
            physics_.applyPlayerVelocity(pl.uid, pl.vx, pl.vy, pl.vz, true);
          }
        }
      }
    }
    if (payload.contains("lastToolSwing") && payload["lastToolSwing"].is_number()) {
      pl.lastToolSwing = payload["lastToolSwing"].get<int64_t>();
    }
    return;
  }

  if (type == "PHYSICS_IMPULSE") {
    if (!allowRate(senderUid + ":imp", 30)) return;
    std::string bid = payload.value("blockId", "");
    if (bid.empty() || !payload.contains("impulse") || !payload["impulse"].is_object()) return;
    const BlockData* blk = getBlock(bid);
    if (!blk || !isWithinDistance(pl, *blk, 22.0)) return;
    Vec3 imp{
        payload["impulse"].value("x", 0.0),
        payload["impulse"].value("y", 0.0),
        payload["impulse"].value("z", 0.0)};
    physics_.applyImpulse(bid, imp, nullptr, true);
    return;
  }

  if (type == "CHAT") {
    if (!allowRate(senderUid + ":chat", 400)) return;
    std::string rawText = payload.value("text", "");
    std::string cleanText = filterChatText(rawText);
    if (cleanText.empty()) return;

    nlohmann::json outChat = {
        {"sender", pl.displayName},
        {"text", cleanText},
        {"isSystem", false},
        {"senderUid", senderUid}};
    broadcastFn_(makeMsg("CHAT", outChat, senderUid), senderUid);
    lua_->fireChatEvent(pl.displayName, cleanText, senderUid);
    return;
  }

  if (type == "CLIENT_COMMAND") {
    std::string cmd = payload.value("cmd", "");
    const nlohmann::json& data = (payload.contains("data") && payload["data"].is_object()) ? payload["data"] : payload;
    handleClientCommand(pl, cmd, data);
    return;
  }

  if (type == "NET_MSG") {
    if (!allowRate(senderUid + ":net", 20)) return;
    std::string name = payload.value("name", "");
    if (name.empty() || isServerOnlyChannel(name)) return;
    nlohmann::json data = payload.contains("data") ? payload["data"] : nullptr;
    std::vector<nlohmann::json> args;
    if (data.is_object() && data.contains("args") && data["args"].is_array()) {
      for (const auto& a : data["args"]) args.push_back(a);
    } else if (!data.is_null()) {
      args.push_back(data);
    }
    lua_->fireNetworkEvent(name, senderUid, args);
    return;
  }

  if (type == "REQUEST_BLOCK") {
    if (payload.contains("ids") && payload["ids"].is_array()) {
      std::vector<BlockData> allVec;
      for (const auto& [_, b] : blocksById_) allVec.push_back(b);
      for (const auto& idv : payload["ids"]) {
        if (!idv.is_string()) continue;
        std::string id = idv.get<std::string>();
        auto it = blocksById_.find(id);
        if (it != blocksById_.end()) {
          sendFn_(senderUid, makeMsg("BLOCK_PATCH", {{"id", id}, {"rev", it->second.rev}, {"full", blockToClientJson(it->second, allVec)}}));
        } else {
          sendFn_(senderUid, makeMsg("BLOCK_PATCH", {{"id", id}, {"rev", 1}, {"deleted", true}}));
        }
      }
    }
    return;
  }

  if (type == "ADMIN_COMMAND") {
    if (!isRoomAdmin(pl)) {
      sendFn_(senderUid, makeMsg("DEV_CONSOLE_LOG", {
          {"message", "Sem permissão para executar comandos administrativos no servidor."},
          {"type", "warning"},
          {"source", "server"},
          {"scriptName", "CommandLine"}}));
      return;
    }
    if (!allowRate(senderUid + ":admin", 40)) return;

    std::string action = toLowerStr(payload.value("action", ""));
    std::string targetUid = payload.value("targetUid", "");
    std::string targetQuery = payload.value("targetName", payload.value("target", ""));

    auto resolveTarget = [&](bool fallbackToSender) -> const PlayerSessionData* {
      if (!targetUid.empty()) {
        if (const auto* exact = getPlayer(targetUid)) return exact;
      }
      std::string q = targetQuery;
      if (q.empty() && fallbackToSender) return &pl;
      if (toLowerStr(q) == "me") return &pl;
      if (!q.empty()) return findPlayerByQuery(q);
      return nullptr;
    };

    if (action == "exec_lua") {
      std::string code = payload.value("code", "");
      if (code.empty()) return;
      if (code.size() > 65536) {
        emitDevConsoleLog("Código Lua muito grande (máx 64KB).", "error", "CommandLine");
        return;
      }
      BlockData cmdBlk;
      cmdBlk.id = "devconsole_cmd";
      cmdBlk.name = "CommandBar";
      cmdBlk.type = "Script";
      cmdBlk.parentId = "Workspace";
      lua_->executeScript(cmdBlk, code);
      return;
    }

    if (action == "run_script") {
      std::string scriptId = payload.value("scriptId", "");
      const BlockData* scr = getBlock(scriptId);
      if (!scr || scr->source.empty()) {
        emitDevConsoleLog("Script não encontrado ou sem código no servidor.", "warning", "Scripts");
        return;
      }
      if (lua_->executeScript(*scr)) {
        emitDevConsoleLog("Ran \"" + scr->name + "\" on server.", "info", scr->name);
      }
      broadcastScriptStats(true);
      return;
    }

    if (action == "reload") {
      reloadWorld();
      return;
    }

    if (action == "kick") {
      const auto* target = resolveTarget(false);
      std::string kickUid = target ? target->uid : targetUid;
      std::string kickName = target ? target->displayName : (targetQuery.empty() ? kickUid : targetQuery);
      if (kickUid.empty()) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string reason = payload.value("reason", "Expulso por moderador.");
      kickPlayer(kickUid, reason);
      emitDevConsoleLog("Jogador " + kickName + " foi expulso do servidor.", "info", "CommandLine");
      return;
    }

    if (action == "kill") {
      if (toLowerStr(targetQuery) == "all") {
        std::vector<std::string> uids;
        for (const auto& [uid, _] : players_) uids.push_back(uid);
        for (const auto& uid : uids) setPlayerHealth(uid, 0.0);
        emitDevConsoleLog("Killed all players.", "info", "CommandLine");
        return;
      }
      const auto* target = resolveTarget(true);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string tName = target->displayName;
      setPlayerHealth(target->uid, 0.0);
      emitDevConsoleLog("Killed " + tName, "info", "CommandLine");
      return;
    }

    if (action == "heal") {
      if (toLowerStr(targetQuery) == "all") {
        std::vector<std::pair<std::string, double>> targets;
        for (const auto& [uid, p] : players_) targets.emplace_back(uid, p.maxHealth);
        for (const auto& [uid, mh] : targets) setPlayerHealth(uid, mh);
        emitDevConsoleLog("Healed all players.", "info", "CommandLine");
        return;
      }
      const auto* target = resolveTarget(true);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string tName = target->displayName;
      setPlayerHealth(target->uid, target->maxHealth);
      emitDevConsoleLog("Healed " + tName, "info", "CommandLine");
      return;
    }

    if (action == "respawn") {
      if (toLowerStr(targetQuery) == "all") {
        std::vector<std::string> uids;
        for (const auto& [uid, _] : players_) uids.push_back(uid);
        for (const auto& uid : uids) respawnPlayer(uid);
        emitDevConsoleLog("Respawned all players.", "info", "CommandLine");
        return;
      }
      const auto* target = resolveTarget(true);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string tName = target->displayName;
      respawnPlayer(target->uid);
      emitDevConsoleLog("Respawned " + tName, "info", "CommandLine");
      return;
    }

    if (action == "bring") {
      const auto* target = resolveTarget(false);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string tName = target->displayName;
      Vec3 dest{unitsToStuds(pl.x) + 2.0, unitsToStuds(pl.y), unitsToStuds(pl.z)};
      teleportPlayerStuds(target->uid, dest);
      emitDevConsoleLog("Puxou " + tName + " até " + pl.displayName + ".", "info", "CommandLine");
      return;
    }

    if (action == "goto") {
      const auto* target = resolveTarget(false);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      Vec3 dest{unitsToStuds(target->x) + 2.0, unitsToStuds(target->y), unitsToStuds(target->z)};
      std::string tName = target->displayName;
      teleportPlayerStuds(senderUid, dest);
      emitDevConsoleLog("Teleportado até " + tName + ".", "info", "CommandLine");
      return;
    }

    if (action == "tp") {
      double tx = (payload.contains("x") && payload["x"].is_number()) ? payload["x"].get<double>() : 0.0;
      double ty = (payload.contains("y") && payload["y"].is_number()) ? payload["y"].get<double>() : 5.0;
      double tz = (payload.contains("z") && payload["z"].is_number()) ? payload["z"].get<double>() : 0.0;
      if (!std::isfinite(tx) || !std::isfinite(ty) || !std::isfinite(tz)) return;
      const auto* target = resolveTarget(true);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      teleportPlayerStuds(target->uid, {tx, ty, tz});
      emitDevConsoleLog("Teleported " + target->displayName + " to (" + std::to_string(tx) + ", " + std::to_string(ty) + ", " + std::to_string(tz) + ")", "info", "CommandLine");
      return;
    }

    if (action == "speed") {
      double spd = (payload.contains("value") && payload["value"].is_number()) ? payload["value"].get<double>() : 16.0;
      spd = std::clamp(spd, 0.0, 200.0);
      if (toLowerStr(targetQuery) == "all") {
        std::vector<std::string> uids;
        for (const auto& [uid, _] : players_) uids.push_back(uid);
        for (const auto& uid : uids) setPlayerWalkSpeed(uid, spd);
        emitDevConsoleLog("WalkSpeed (all) = " + std::to_string(spd), "info", "CommandLine");
        return;
      }
      const auto* target = resolveTarget(true);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string tName = target->displayName;
      setPlayerWalkSpeed(target->uid, spd);
      emitDevConsoleLog("WalkSpeed de " + tName + " = " + std::to_string(spd), "info", "CommandLine");
      return;
    }

    if (action == "jumppower") {
      double jp = (payload.contains("value") && payload["value"].is_number()) ? payload["value"].get<double>() : 50.0;
      jp = std::clamp(jp, 0.0, 250.0);
      if (toLowerStr(targetQuery) == "all") {
        std::vector<std::string> uids;
        for (const auto& [uid, _] : players_) uids.push_back(uid);
        for (const auto& uid : uids) setPlayerJumpPower(uid, jp);
        emitDevConsoleLog("JumpPower (all) = " + std::to_string(jp), "info", "CommandLine");
        return;
      }
      const auto* target = resolveTarget(true);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string tName = target->displayName;
      setPlayerJumpPower(target->uid, jp);
      emitDevConsoleLog("JumpPower de " + tName + " = " + std::to_string(jp), "info", "CommandLine");
      return;
    }

    if (action == "scale") {
      double sc = (payload.contains("value") && payload["value"].is_number()) ? payload["value"].get<double>() : 1.0;
      sc = std::clamp(sc, 0.2, 5.0);
      if (toLowerStr(targetQuery) == "all") {
        std::vector<std::string> uids;
        for (const auto& [uid, _] : players_) uids.push_back(uid);
        for (const auto& uid : uids) setPlayerScale(uid, sc);
        emitDevConsoleLog("Scale (all) = " + std::to_string(sc), "info", "CommandLine");
        return;
      }
      const auto* target = resolveTarget(true);
      if (!target) {
        emitDevConsoleLog("Jogador \"" + targetQuery + "\" não encontrado.", "error", "CommandLine");
        return;
      }
      std::string tName = target->displayName;
      setPlayerScale(target->uid, sc);
      emitDevConsoleLog("Scale de " + tName + " = " + std::to_string(sc), "info", "CommandLine");
      return;
    }

    if (action == "time") {
      double hr = (payload.contains("value") && payload["value"].is_number()) ? payload["value"].get<double>() : 14.0;
      hr = std::clamp(hr, 0.0, 24.0);
      updateLighting({{"timeOfDay", hr}});
      emitDevConsoleLog("Lighting.Time = " + std::to_string(hr), "info", "CommandLine");
      return;
    }
  }
}

void Room::handleClientCommand(PlayerSessionData& pl, const std::string& cmd, const nlohmann::json& payload) {
  if (cmd == "ENTITY_CLICK" || cmd == "ENTITY_MOUSEDOWN" || cmd == "ENTITY_MOUSEUP") {
    std::string bid = payload.value("blockId", "");
    const BlockData* blk = getBlock(bid);
    if (!blk || !allowRate(pl.uid + ":" + cmd, 40)) return;
    double reach = std::max(64.0, blk->interactRadius) + 16.0;
    if (!isWithinDistance(pl, *blk, reach)) return;
    Vec3 hitPt{0, 0, 0};
    bool hasHit = false;
    if (payload.contains("hitPoint") && payload["hitPoint"].is_object()) {
      hitPt = {payload["hitPoint"].value("x", 0.0), payload["hitPoint"].value("y", 0.0), payload["hitPoint"].value("z", 0.0)};
      hasHit = true;
    }
    std::string evName = (cmd == "ENTITY_CLICK") ? "click" : (cmd == "ENTITY_MOUSEDOWN" ? "mousedown" : "mouseup");
    lua_->fireEntityEvent(bid, evName, pl.uid, hasHit ? &hitPt : nullptr);
  } else if (cmd == "ENTITY_INTERACT") {
    std::string bid = payload.value("blockId", "");
    const BlockData* blk = getBlock(bid);
    if (!blk || !allowRate(pl.uid + ":interact:" + bid, 150)) return;
    if (!isWithinDistance(pl, *blk, std::max(8.0, blk->interactRadius) + 8.0)) return;
    lua_->fireEntityEvent(bid, "interact", pl.uid);
  } else if (cmd == "ENTITY_TOUCHED") {
    std::string bid = payload.value("blockId", "");
    const BlockData* blk = getBlock(bid);
    if (!blk || !allowRate(pl.uid + ":touch:" + bid, 60)) return;
    if (!isWithinDistance(pl, *blk, 64.0)) return;
    lua_->fireEntityEvent(bid, "touch", pl.uid);
  } else if (cmd == "BLOCK_ACTION") {
    std::string bid = payload.value("blockId", "");
    const BlockData* blk = getBlock(bid);
    if (!blk || !isWithinDistance(pl, *blk, 18.0)) return;
    applyBlockActionToPlayer(pl, *blk);
  } else if (cmd == "PLAYER_RESPAWNED") {
    if (!allowRate(pl.uid + ":respawn", pl.health <= 0 ? 100 : 400)) return;
    if (pl.health <= 0) {
      respawnPlayer(pl.uid);
    }
  } else if (cmd == "TOOL_EQUIPPED") {
    std::string tid = payload.value("toolId", "");
    const BlockData* tb = getBlock(tid);
    if (!tb) {
      for (const auto& vt : pl.virtualTools) {
        if (vt.id == tid) {
          tb = &vt;
          break;
        }
      }
    }
    if (!tb) return;
    if (pl.ownedToolIds.count(tid) == 0 && isWithinDistance(pl, *tb, 18.0)) {
      pl.ownedToolIds.insert(tid);
    }
    if (pl.ownedToolIds.count(tid) == 0) return;
    pl.equippedTool = blockToJson(*tb);
    pl.equippedToolVisual = pl.equippedTool;
    if (toLowerStr(tb->toolPreset) == "coil" || toLowerStr(tb->name).find("coil") != std::string::npos) {
      setPlayerWalkSpeed(pl.uid, 30.0);
    }
    lua_->fireEntityEvent(tid, "equipped", pl.uid);
    broadcastFn_(makeMsg("PLAYER_ROLE_SYNC", {{"uid", pl.uid}, {"equippedToolVisual", pl.equippedToolVisual}}, pl.uid), pl.uid);
  } else if (cmd == "TOOL_UNEQUIPPED") {
    std::string tid = payload.value("toolId", "");
    pl.equippedTool = nullptr;
    pl.equippedToolVisual = nullptr;
    if (pl.walkSpeed == 30.0) setPlayerWalkSpeed(pl.uid, 16.0);
    if (!tid.empty()) lua_->fireEntityEvent(tid, "unequipped", pl.uid);
    broadcastFn_(makeMsg("PLAYER_ROLE_SYNC", {{"uid", pl.uid}, {"equippedToolVisual", nullptr}}, pl.uid), pl.uid);
  } else if (cmd == "TOOL_ACTIVATED") {
    std::string tid = payload.value("toolId", "");
    if (pl.ownedToolIds.count(tid) == 0) return;
    Vec3 hitPt{0, 0, 0};
    bool hasHit = false;
    if (payload.contains("hitPoint") && payload["hitPoint"].is_object()) {
      hitPt = {payload["hitPoint"].value("x", 0.0), payload["hitPoint"].value("y", 0.0), payload["hitPoint"].value("z", 0.0)};
      hasHit = true;
    }
    lua_->fireEntityEvent(tid, "activated", pl.uid, hasHit ? &hitPt : nullptr);
  } else if (cmd == "TOOL_DEACTIVATED") {
    std::string tid = payload.value("toolId", "");
    if (!tid.empty() && pl.ownedToolIds.count(tid) > 0) {
      lua_->fireEntityEvent(tid, "deactivated", pl.uid);
    }
  } else if (cmd == "TOOL_DROP") {
    std::string tid = payload.value("toolId", "");
    if (tid.empty()) return;
    bool wasEquipped = pl.equippedTool.is_object() && pl.equippedTool.value("id", "") == tid;
    pl.ownedToolIds.erase(tid);
    pl.virtualTools.erase(
        std::remove_if(pl.virtualTools.begin(), pl.virtualTools.end(), [&](const BlockData& vt) { return vt.id == tid; }),
        pl.virtualTools.end());
    if (wasEquipped) {
      pl.equippedTool = nullptr;
      pl.equippedToolVisual = nullptr;
      if (pl.walkSpeed == 30.0) setPlayerWalkSpeed(pl.uid, 16.0);
      lua_->fireEntityEvent(tid, "unequipped", pl.uid);
      broadcastFn_(makeMsg("PLAYER_ROLE_SYNC", {{"uid", pl.uid}, {"equippedToolVisual", nullptr}}, pl.uid), pl.uid);
    }
    lua_->fireEntityEvent(tid, "dropped", pl.uid);
  } else if (cmd == "SEAT_SIT") {
    std::string sid = payload.value("seatId", "");
    const BlockData* blk = getBlock(sid);
    if (!blk || !isWithinDistance(pl, *blk, 18.0)) return;
    auto oIt = seatOwners_.find(sid);
    if (oIt != seatOwners_.end() && oIt->second != pl.uid) {
      sendNetworkToClient(pl.uid, "SEAT_STATE", nlohmann::json::array({{{"seatId", sid}, {"occupied", true}, {"occupiedUid", oIt->second}}}));
      return;
    }
    seatOwners_[sid] = pl.uid;
    pl.seatedBlockId = sid;
    sendNetworkToAll("SEAT_STATE", nlohmann::json::array({{{"seatId", sid}, {"occupied", true}, {"occupiedUid", pl.uid}}}));
    lua_->fireEntityEvent(sid, "seated", pl.uid);
    lua_->firePlayerInstanceEvent(pl.uid, "seated", nullptr, sid);
  } else if (cmd == "SEAT_LEAVE") {
    std::string sid = payload.value("seatId", "");
    auto oIt = seatOwners_.find(sid);
    if (oIt != seatOwners_.end() && oIt->second == pl.uid) {
      seatOwners_.erase(oIt);
      pl.seatedBlockId.clear();
      sendNetworkToAll("SEAT_STATE", nlohmann::json::array({{{"seatId", sid}, {"occupied", false}, {"occupiedUid", nullptr}}}));
      lua_->fireEntityEvent(sid, "dismounted", pl.uid);
      lua_->firePlayerInstanceEvent(pl.uid, "seated");
    }
  }
}

void Room::applyBlockActionToPlayer(PlayerSessionData& pl, const BlockData& blk) {
  int64_t t = nowMs();
  if (blk.action == "teleport" && blk.teleportTarget.has_value()) {
    if (!allowRate(pl.uid + ":tp:" + blk.id, 400)) return;
    const auto& tp = *blk.teleportTarget;
    teleportPlayerStuds(pl.uid, {tp[0], tp[1], tp[2]});
    return;
  }
  if (blk.action == "bounce") {
    if (!allowRate(pl.uid + ":bnc:" + blk.id, 300)) return;
    double bf = blk.speedAmount > 0 ? blk.speedAmount : 15.0;
    pl.blastGraceUntilMs = t + 500;
    physics_.applyPlayerVelocity(pl.uid, pl.vx, bf, pl.vz, true);
    sendFn_(pl.uid, makeMsg("POS_CORRECTION", {{"x", pl.x}, {"y", pl.y}, {"z", pl.z}, {"vx", pl.vx}, {"vy", bf}, {"vz", pl.vz}}));
    return;
  }

  if (!allowRate(pl.uid + ":act:" + blk.id, 650)) return;
  bool harmful = (blk.action == "kill" || blk.action == "lava" || blk.action == "damage");
  bool shielded = pl.forceField || (t < pl.forceFieldUntilMs) || (t < pl.respawnGraceUntilMs);
  if (harmful && (shielded || blk.shape == "spawn" || blk.shape == "checkpoint")) return;

  if (blk.action == "kill") setPlayerHealth(pl.uid, 0.0);
  else if (blk.action == "lava" || blk.action == "damage") damagePlayer(pl.uid, blk.damageAmount > 0 ? blk.damageAmount : 20.0);
  else if (blk.action == "heal") setPlayerHealth(pl.uid, std::min(pl.maxHealth, pl.health + blk.healAmount));
  else if (blk.action == "speed_boost") setPlayerWalkSpeed(pl.uid, std::clamp(blk.speedAmount, 1.0, 100.0));
}

void Room::step(double dt) {
  if (!worldInitialized_) return;
  int64_t tNow = nowMs();
  double simDt = dt * worldTimeScale_;

  // 0. Sweep stale/ghost connections whose heartbeat timed out (> 30s) & auto-respawn stuck-dead players
  std::vector<std::string> staleUids;
  std::vector<std::string> autoRespawnUids;
  for (auto& [uid, pl] : players_) {
    if (pl.lastHeartbeatMs > 0 && (tNow - pl.lastHeartbeatMs) > 30000) {
      staleUids.push_back(uid);
      continue;
    }
    if (pl.health <= 0.0 && pl.deadSinceMs > 0 && (tNow - pl.deadSinceMs) >= 3200) {
      autoRespawnUids.push_back(uid);
    }
  }
  for (const auto& suid : staleUids) {
    removePlayer(suid);
    disconnectFn_(suid, "heartbeat_timeout");
  }
  for (const auto& ruid : autoRespawnUids) {
    respawnPlayer(ruid);
  }

  // 1. Update timed ForceFields & player physics controls
  std::vector<std::string> jumpedUids;
  for (auto& [uid, pl] : players_) {
    if (pl.forceField && pl.forceFieldUntilMs > 0 && tNow >= pl.forceFieldUntilMs) {
      setPlayerForceField(uid, false, 0.0);
    }
    if (physics_.stepPlayerControl(pl, dt)) {
      jumpedUids.push_back(uid);
    }
  }

  // 2. Step Bullet Physics world & sync player transforms
  physics_.step(simDt, blocksById_);
  physics_.syncPlayerTransforms(players_);

  for (const auto& juid : jumpedUids) {
    lua_->firePlayerInstanceEvent(juid, "jumped");
  }

  // 3. Void fall respawn check
  for (auto& [uid, pl] : players_) {
    if (pl.y <= -15.0) {
      respawnPlayer(uid);
    }
  }

  // 4. Authoritative Touch Detection (manifold + trigger overlap + zones)
  auto touchableIds = lua_->getTouchBoundBlockIds();
  touchableIds.insert(serverScriptParentIds_.begin(), serverScriptParentIds_.end());
  auto touches = physics_.detectPlayerTouches(players_, blocksById_, touchableIds);

  std::unordered_map<std::string, std::unordered_set<std::string>> curZoneOverlaps;
  for (const auto& [uid, bid] : touches) {
    auto pIt = players_.find(uid);
    const BlockData* blk = getBlock(bid);
    if (pIt == players_.end() || !blk) continue;

    if (blk->isZoneBlock()) {
      curZoneOverlaps[uid].insert(bid);
    }

    // Checkpoint auto-save
    if (blk->shape == "checkpoint" || toLowerStr(blk->name).find("checkpoint") != std::string::npos) {
      pIt->second.hasCheckpoint = true;
      pIt->second.checkpointPosStuds = {blk->x, blk->y + (blk->scale[1] * 0.5) + 3.0, blk->z};
    }

    if (!blk->action.empty() && blk->action != "none") {
      applyBlockActionToPlayer(pIt->second, *blk);
    }
    if (allowRate(uid + ":srvtouch:" + bid, 120)) {
      lua_->fireEntityEvent(bid, "touch", uid);
    }
  }

  // Zone enter/leave events
  for (const auto& [uid, nowZones] : curZoneOverlaps) {
    const auto prevIt = zoneOverlaps_.find(uid);
    for (const auto& bid : nowZones) {
      if (prevIt == zoneOverlaps_.end() || prevIt->second.count(bid) == 0) {
        lua_->fireEntityEvent(bid, "enter", uid);
      }
    }
  }
  for (const auto& [uid, prevZones] : zoneOverlaps_) {
    const auto curIt = curZoneOverlaps.find(uid);
    for (const auto& bid : prevZones) {
      if (curIt == curZoneOverlaps.end() || curIt->second.count(bid) == 0) {
        lua_->fireEntityEvent(bid, "leave", uid);
      }
    }
  }
  zoneOverlaps_.swap(curZoneOverlaps);

  // 5. Step Lua runtime (timers, tweens, debris, coroutines, World/Entity updates)
  lua_->tick(simDt);

  // 6. Broadcast 20 Hz updates
  flushNetworkUpdates(tNow);
}

void Room::flushNetworkUpdates(int64_t tNow) {
  // Position broadcasts (20 Hz) + periodic anti-drift reconciliation
  if (tNow - lastPosBroadcastMs_ >= 50 && !players_.empty()) {
    lastPosBroadcastMs_ = tNow;
    for (auto& [uid, pl] : players_) {
      nlohmann::json posPayload = {
          {"displayName", pl.displayName},
          {"x", pl.x}, {"y", pl.y}, {"z", pl.z},
          {"rotY", pl.rotY}, {"anim", pl.anim},
          {"vx", pl.vx}, {"vy", pl.vy}, {"vz", pl.vz},
          {"lastToolSwing", pl.lastToolSwing}};
      broadcastFn_(makeMsg("POS", posPayload, uid, pl.input.seq), uid);

      bool inGrace = (tNow < pl.teleportGraceUntilMs) || (tNow < pl.blastGraceUntilMs) || (tNow < pl.respawnGraceUntilMs);
      if (!inGrace && pl.input.hasClientPosHint && (tNow - pl.lastReconcileMs) >= 500) {
        double drift = std::sqrt(
            std::pow(pl.input.hintX - pl.x, 2) +
            std::pow(pl.input.hintY - pl.y, 2) +
            std::pow(pl.input.hintZ - pl.z, 2));
        if (drift > 6.5) {
          pl.lastReconcileMs = tNow;
          pl.corrSeq++;
          pl.input.hasClientPosHint = false;
          sendFn_(uid, makeMsg("POS_CORRECTION", {
              {"corrSeq", pl.corrSeq},
              {"x", pl.x}, {"y", pl.y}, {"z", pl.z},
              {"vx", pl.vx}, {"vy", pl.vy}, {"vz", pl.vz}}));
        }
      }
    }
  }

  // Transform xforms queued by Lua / Tweens
  if (!pendingXforms_.empty()) {
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& [_, entry] : pendingXforms_) arr.push_back(entry);
    pendingXforms_.clear();
    broadcastFn_(makeMsg("BLOCK_XFORM", {{"entries", arr}}), "");
  }

  // Dynamic Bullet bodies (20 Hz delta + 0.5 Hz keyframe) using zero-allocation integer cache
  if (tNow - lastPhysicsBroadcastMs_ >= 50 && !players_.empty()) {
    lastPhysicsBroadcastMs_ = tNow;
    bool keyframe = (tNow - lastKeyframeMs_ >= 2000);
    if (keyframe) lastKeyframeMs_ = tNow;

    auto dyn = physics_.getDynamicStates();
    if (!dyn.empty()) {
      nlohmann::json toSend = nlohmann::json::array();
      auto r3 = [](double v) { return std::round(v * 1000.0) / 1000.0; };
      auto r2 = [](double v) { return std::round(v * 100.0) / 100.0; };
      auto q3 = [](double v) -> int64_t { return static_cast<int64_t>(std::llround(v * 1000.0)); };
      for (const auto& d : dyn) {
        DynBodyCache cur{q3(d.x), q3(d.y), q3(d.z), q3(d.qx), q3(d.qy), q3(d.qz), q3(d.qw), d.sleeping};
        auto it = prevDynStates_.find(d.id);
        bool changed = (it == prevDynStates_.end()) ||
                       it->second.x != cur.x || it->second.y != cur.y || it->second.z != cur.z ||
                       it->second.qx != cur.qx || it->second.qy != cur.qy || it->second.qz != cur.qz || it->second.qw != cur.qw ||
                       it->second.sleeping != cur.sleeping;
        if (keyframe || !d.sleeping || changed) {
          prevDynStates_[d.id] = cur;
          toSend.push_back({
              {"id", d.id},
              {"x", r3(d.x)}, {"y", r3(d.y)}, {"z", r3(d.z)},
              {"qx", r3(d.qx)}, {"qy", r3(d.qy)}, {"qz", r3(d.qz)}, {"qw", r3(d.qw)},
              {"vx", d.sleeping ? 0.0 : r2(d.vx)}, {"vy", d.sleeping ? 0.0 : r2(d.vy)}, {"vz", d.sleeping ? 0.0 : r2(d.vz)},
              {"avx", d.sleeping ? 0.0 : r2(d.avx)}, {"avy", d.sleeping ? 0.0 : r2(d.avy)}, {"avz", d.sleeping ? 0.0 : r2(d.avz)},
              {"sleeping", d.sleeping}});
        }
      }
      if (!toSend.empty()) {
        broadcastFn_(makeMsg("PHYSICS_SYNC", {{"states", toSend}}), "");
      }
    }
  }
}

const BlockData* Room::getBlock(const std::string& id) const {
  auto it = blocksById_.find(id);
  return it != blocksById_.end() ? &it->second : nullptr;
}

BlockData* Room::getBlockMut(const std::string& id) {
  auto it = blocksById_.find(id);
  return it != blocksById_.end() ? &it->second : nullptr;
}

const PlayerSessionData* Room::getPlayer(const std::string& uid) const {
  auto it = players_.find(uid);
  return it != players_.end() ? &it->second : nullptr;
}

PlayerSessionData* Room::getPlayerMut(const std::string& uid) {
  auto it = players_.find(uid);
  return it != players_.end() ? &it->second : nullptr;
}

bool Room::isRoomAdmin(const PlayerSessionData& pl) const {
  if (pl.isAdmin || pl.role == "co" || pl.role == "dev" || pl.role == "mod") return true;
  if (!creatorUid_.empty() && pl.uid == creatorUid_) return true;
  return false;
}

const PlayerSessionData* Room::findPlayerByQuery(const std::string& query) const {
  std::string q = query;
  while (!q.empty() && (q.front() == ' ' || q.front() == '@')) q.erase(q.begin());
  while (!q.empty() && q.back() == ' ') q.pop_back();
  if (q.empty()) return nullptr;
  std::string qLow = toLowerStr(q);

  for (const auto& [uid, p] : players_) {
    if (toLowerStr(uid) == qLow || toLowerStr(p.displayName) == qLow) return &p;
  }
  for (const auto& [_, p] : players_) {
    if (toLowerStr(p.displayName).rfind(qLow, 0) == 0) return &p;
  }
  for (const auto& [_, p] : players_) {
    if (toLowerStr(p.displayName).find(qLow) != std::string::npos) return &p;
  }
  return nullptr;
}

void Room::emitDevConsoleLog(const std::string& message, const std::string& logType, const std::string& scriptName) const {
  nlohmann::json entry = {
      {"message", message},
      {"type", logType.empty() ? "output" : logType},
      {"source", "server"},
      {"scriptName", scriptName}};
  devConsoleHistory_.push_back(entry);
  if (devConsoleHistory_.size() > 150) {
    devConsoleHistory_.erase(devConsoleHistory_.begin());
  }
  std::string packet = makeMsg("DEV_CONSOLE_LOG", entry);
  for (const auto& [uid, pl] : players_) {
    if (isRoomAdmin(pl)) {
      sendFn_(uid, packet);
    }
  }
}

std::string Room::spawnBlock(const BlockData& block) {
  if (blocksById_.size() >= 25000) {
    if (allowRate("__spawn_cap_warn", 5000)) {
      emitDevConsoleLog("Limite máximo de 25.000 instâncias atingido na sala.", "warning", "Server");
    }
    return "";
  }
  BlockData copy = block;
  if (copy.id.empty()) copy.id = generateShortId("blk");
  blocksById_[copy.id] = copy;
  blockOrder_.push_back(copy.id);
  physics_.upsertBlock(copy);

  std::unordered_set<std::string> srvIds;
  std::unordered_set<std::string> srvParents;
  if ((copy.type == "Script" || !copy.source.empty())) {
    std::vector<BlockData> allVec;
    allVec.reserve(blocksById_.size());
    for (const auto& [_, b] : blocksById_) allVec.push_back(b);
    if (classifyScriptScope(copy, allVec) == "server") {
      srvIds.insert(copy.id);
      if (!copy.parentId.empty()) {
        serverScriptParentIds_.insert(copy.parentId);
        markTouchBoundBlock(copy.parentId);
      }
    }
  }
  broadcastFn_(makeMsg("BLOCK", {{"action", "add"}, {"block", blockToClientJson(copy, srvIds, srvParents)}}), "");
  if (copy.type == "Script" && !copy.source.empty()) {
    lua_->executeScript(copy);
    if (worldInitialized_) broadcastScriptStats(true);
  }
  return copy.id;
}

void Room::broadcastScriptStats(bool force) {
  if (!worldInitialized_ || players_.empty()) return;
  int64_t tNow = nowMs();
  if (!force && (tNow - lastScriptStatsBroadcastMs_) < 250) return;
  lastScriptStatsBroadcastMs_ = tNow;
  broadcastFn_(makeMsg("SCRIPT_STATS", {{"stats", lua_->scriptStatsToJson()}}), "");
}

void Room::destroyBlock(const std::string& id) {
  auto it = blocksById_.find(id);
  if (it == blocksById_.end()) return;
  BlockData copy = it->second;
  physics_.removeBlock(id);
  blocksById_.erase(it);
  blockOrder_.erase(std::remove(blockOrder_.begin(), blockOrder_.end(), id), blockOrder_.end());
  broadcastFn_(makeMsg("BLOCK", {{"action", "delete"}, {"block", {{"id", copy.id}}}}), "");
}

void Room::syncEntityTransform(const std::string& id) {
  const auto* b = getBlock(id);
  if (!b) return;
  physics_.setBlockTransformStuds(id, b->x, b->y, b->z, b->rotation);
  pendingXforms_[id] = {{"id", id}, {"x", b->x}, {"y", b->y}, {"z", b->z}, {"rx", b->rotation[0]}, {"ry", b->rotation[1]}, {"rz", b->rotation[2]}};
}

void Room::broadcastBlockPatch(const std::string& id, const nlohmann::json& setFields) {
  auto* b = getBlockMut(id);
  if (!b) return;
  b->rev++;
  broadcastFn_(makeMsg("BLOCK_PATCH", {{"id", id}, {"rev", b->rev}, {"set", setFields}}), "");
}

void Room::markTouchBoundBlock(const std::string& blockId) {
  if (blockId.empty()) return;
  auto* b = getBlockMut(blockId);
  if (!b) return;
  if (b->extra.contains("hasServerScript") && b->extra["hasServerScript"].is_boolean() && b->extra["hasServerScript"].get<bool>()) {
    return;
  }
  b->extra["hasServerScript"] = true;
  broadcastBlockPatch(blockId, {{"hasServerScript", true}});
}

void Room::emitPlayerStatePatch(const PlayerSessionData& pl, const nlohmann::json& patch) {
  broadcastFn_(makeMsg("PLAYER_STATE_PATCH", {{"uid", pl.uid}, {"rev", pl.rev}, {"patch", patch}}), "");
}

void Room::setPlayerHealth(const std::string& uid, double health) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  double prevHealth = pl->health;
  pl->health = std::max(0.0, std::min(pl->maxHealth, health));
  if (pl->health <= 0.0) {
    if (pl->deadSinceMs == 0) pl->deadSinceMs = nowMs();
  } else {
    pl->deadSinceMs = 0;
  }
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"health", pl->health}});
  if (std::abs(pl->health - prevHealth) > 1e-6) {
    lua_->firePlayerInstanceEvent(uid, "healthchanged", pl->health);
  }
  if (prevHealth > 0.0 && pl->health <= 0.0) {
    lua_->firePlayerInstanceEvent(uid, "died");
  }
}

void Room::setPlayerMaxHealth(const std::string& uid, double maxHealth) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->maxHealth = std::max(1.0, std::min(100000.0, maxHealth));
  if (pl->health > pl->maxHealth) pl->health = pl->maxHealth;
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"maxHealth", pl->maxHealth}, {"health", pl->health}});
}

void Room::damagePlayer(const std::string& uid, double amount) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  if (pl->forceField || nowMs() < pl->forceFieldUntilMs) return;
  setPlayerHealth(uid, pl->health - std::max(0.0, amount));
}

void Room::setPlayerWalkSpeed(const std::string& uid, double speed) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->walkSpeed = std::max(0.0, std::min(200.0, speed));
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"walkSpeed", pl->walkSpeed}});
}

void Room::setPlayerJumpPower(const std::string& uid, double jumpPower) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->jumpPower = std::max(0.0, std::min(250.0, jumpPower));
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"jumpPower", pl->jumpPower}});
}

void Room::setPlayerScale(const std::string& uid, double scale) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->scale = std::max(0.25, std::min(5.0, scale));
  physics_.addOrUpdatePlayer(uid, pl->x, pl->y, pl->z, pl->scale);
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"scale", pl->scale}});
}

void Room::setPlayerForceField(const std::string& uid, bool active, double durationSec) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->forceField = active;
  pl->forceFieldUntilMs = (active && durationSec > 0.0) ? (nowMs() + static_cast<int64_t>(durationSec * 1000.0)) : 0;
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"forceField", active}});
}

void Room::setPlayerStat(const std::string& uid, const std::string& key, const nlohmann::json& value) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->leaderstats[key] = value;
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"leaderstats", pl->leaderstats}});
}

void Room::setPlayerTeam(const std::string& uid, const std::string& teamName) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  std::string tColor = teamName.empty() ? "" : "#3b82f6";
  for (const auto& t : teams_) {
    if (t.name == teamName) { tColor = t.color; break; }
  }
  pl->teamName = teamName;
  pl->teamColor = tColor;
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"teamName", pl->teamName}, {"teamColor", pl->teamColor}});
}

void Room::setPlayerCheckpoint(const std::string& uid, const Vec3& posStuds) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->hasCheckpoint = true;
  pl->checkpointPosStuds = posStuds;
}

void Room::sitPlayer(const std::string& uid) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  sendNetworkToClient(uid, "REMOTE_PLAYER_ACTION", nlohmann::json::array({{{"action", "sit"}, {"targetUid", uid}, {"sitting", true}}}));
  lua_->firePlayerInstanceEvent(uid, "seated");
}

void Room::travelPlayerTo(const std::string& uid, const std::string& mapId, const std::string& spawnName) {
  if (mapId.empty()) return;
  nlohmann::json payload = {{"action", "travelTo"}, {"targetUid", uid}, {"mapId", mapId}};
  if (!spawnName.empty()) payload["spawnName"] = spawnName;
  sendNetworkToClient(uid, "REMOTE_PLAYER_ACTION", nlohmann::json::array({payload}));
}

void Room::teleportPlayerStuds(const std::string& uid, const Vec3& posStuds) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->x = studsToUnits(posStuds.x);
  pl->y = studsToUnits(posStuds.y);
  pl->z = studsToUnits(posStuds.z);
  pl->prevAuthX = pl->x;
  pl->prevAuthY = pl->y;
  pl->prevAuthZ = pl->z;
  pl->teleportGraceUntilMs = nowMs() + 1200;
  physics_.teleportPlayer(uid, pl->x, pl->y, pl->z);
  pl->corrSeq++;
  sendFn_(uid, makeMsg("POS_CORRECTION", {{"corrSeq", pl->corrSeq}, {"x", pl->x}, {"y", pl->y}, {"z", pl->z}, {"vx", 0}, {"vy", 0}, {"vz", 0}}));
}

void Room::respawnPlayer(const std::string& uid) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  Vec3 sp = pl->hasCheckpoint ? pl->checkpointPosStuds : findBestSpawnStuds(pl->teamName);
  pl->health = pl->maxHealth;
  pl->deadSinceMs = 0;
  pl->respawnGraceUntilMs = nowMs() + 2000;
  pl->rev++;
  emitPlayerStatePatch(*pl, {{"health", pl->health}});
  teleportPlayerStuds(uid, sp);
}

void Room::knockbackPlayer(const std::string& uid, const Vec3& impulse) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->blastGraceUntilMs = nowMs() + 600;
  sendNetworkToClient(uid, "REMOTE_PLAYER_ACTION", nlohmann::json::array({{{"action", "knockback"}, {"targetUid", uid}, {"impulse", {{"x", impulse.x}, {"y", impulse.y}, {"z", impulse.z}}}}}));
}

std::string Room::givePlayerTool(const std::string& uid, const std::string& nameOrId) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return "";
  const BlockData* tmpl = getBlock(nameOrId);
  if (!tmpl) {
    for (const auto& [bid, b] : blocksById_) {
      if (b.type == "Tool" && toLowerStr(b.name) == toLowerStr(nameOrId)) {
        tmpl = &b;
        break;
      }
    }
  }
  BlockData granted = tmpl ? *tmpl : BlockData{};
  granted.id = generateShortId("vtool");
  if (!tmpl) {
    granted.name = nameOrId;
    granted.type = "Tool";
  }
  pl->ownedToolIds.insert(granted.id);
  pl->virtualTools.push_back(granted);
  sendNetworkToClient(uid, "REMOTE_PLAYER_ACTION", nlohmann::json::array({{{"action", "giveTool"}, {"targetUid", uid}, {"toolBlock", blockToJson(granted)}}}));
  return granted.id;
}

void Room::removePlayerTool(const std::string& uid, const std::string& toolIdOrName) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->ownedToolIds.erase(toolIdOrName);
  sendNetworkToClient(uid, "REMOTE_PLAYER_ACTION", nlohmann::json::array({{{"action", "removeTool"}, {"targetUid", uid}, {"toolId", toolIdOrName}}}));
}

void Room::clearPlayerTools(const std::string& uid) {
  auto* pl = getPlayerMut(uid);
  if (!pl) return;
  pl->ownedToolIds.clear();
  pl->virtualTools.clear();
  pl->equippedTool = nullptr;
  pl->equippedToolVisual = nullptr;
  sendNetworkToClient(uid, "REMOTE_PLAYER_ACTION", nlohmann::json::array({{{"action", "clearTools"}, {"targetUid", uid}}}));
}

void Room::kickPlayer(const std::string& uid, const std::string& reason) {
  sendFn_(uid, makeMsg("KICK", {{"targetUid", uid}, {"reason", reason}}));
  disconnectFn_(uid, reason);
}

void Room::explodeWorld(const Vec3& centerStuds, double radiusStuds, double power) {
  physics_.explode(centerStuds, radiusStuds, power, players_);
  sendNetworkToAll("EXPLOSION_FX", nlohmann::json::array({{{"x", centerStuds.x}, {"y", centerStuds.y}, {"z", centerStuds.z}, {"radius", radiusStuds}}}));
}

TeamData* Room::getTeamMut(const std::string& name) {
  for (auto& t : teams_) {
    if (t.name == name) return &t;
  }
  return nullptr;
}

void Room::broadcastTeamsList() {
  nlohmann::json arr = nlohmann::json::array();
  for (const auto& item : teams_) {
    nlohmann::json tj = {{"id", item.id}, {"name", item.name}, {"color", item.color}, {"autoAssignable", item.autoAssignable}};
    if (item.hasExplicitScore) {
      tj["score"] = item.score;
      tj["hasExplicitScore"] = true;
    }
    arr.push_back(std::move(tj));
  }
  sendNetworkToAll("SYNC_TEAMS_LIST", nlohmann::json::array({{{"teams", arr}}}));
}

void Room::createTeam(const std::string& name, const std::string& color) {
  for (auto& existing : teams_) {
    if (existing.name == name) {
      existing.color = color;
      broadcastTeamsList();
      return;
    }
  }
  TeamData t;
  t.id = generateShortId("team");
  t.name = name;
  t.color = color;
  teams_.push_back(t);
  broadcastTeamsList();
}

void Room::setTeamScore(const std::string& name, double score) {
  if (auto* t = getTeamMut(name)) {
    t->score = score;
    t->hasExplicitScore = true;
    broadcastTeamsList();
  }
}

void Room::addTeamScore(const std::string& name, double delta) {
  if (auto* t = getTeamMut(name)) {
    t->score += delta;
    t->hasExplicitScore = true;
    broadcastTeamsList();
  }
}

void Room::updateLighting(const nlohmann::json& patch) {
  if (!patch.is_object()) return;
  if (patch.contains("brightness") && patch["brightness"].is_number()) lighting_.brightness = patch["brightness"].get<double>();
  if (patch.contains("ambient") && !patch["ambient"].is_null()) {
    if (patch["ambient"].is_string()) {
      lighting_.ambient = patch["ambient"].get<std::string>();
    } else if (patch["ambient"].is_number()) {
      double v = std::max(0.0, std::min(1.0, patch["ambient"].get<double>()));
      lighting_.ambient = rgbToHex(v, v, v);
    }
  }
  if (patch.contains("timeOfDay") && patch["timeOfDay"].is_number()) lighting_.timeOfDay = patch["timeOfDay"].get<double>();
  else if (patch.contains("time") && patch["time"].is_number()) lighting_.timeOfDay = patch["time"].get<double>();
  if (patch.contains("skyColor") && patch["skyColor"].is_string()) lighting_.skyColor = patch["skyColor"].get<std::string>();
  if (patch.contains("fogColor") && patch["fogColor"].is_string()) lighting_.fogColor = patch["fogColor"].get<std::string>();
  if (patch.contains("fogStart") && patch["fogStart"].is_number()) lighting_.fogStart = patch["fogStart"].get<double>();
  if (patch.contains("fogEnd") && patch["fogEnd"].is_number()) lighting_.fogEnd = patch["fogEnd"].get<double>();
  if (patch.contains("fogEnabled") && patch["fogEnabled"].is_boolean()) lighting_.fogEnabled = patch["fogEnabled"].get<bool>();
  if (patch.contains("skybox") && patch["skybox"].is_object()) {
    for (const char* face : {"bk", "dn", "ft", "lf", "rt", "up"}) {
      if (patch["skybox"].contains(face) && patch["skybox"][face].is_string()) {
        lighting_.skybox[face] = patch["skybox"][face].get<std::string>();
      }
    }
  }
  sendNetworkToAll("SYNC_LIGHTING", nlohmann::json::array({lightingToJson(lighting_)}));
}

void Room::emitGuiSyncAll(const std::string& op, const nlohmann::json& args) {
  nlohmann::json entry = {{"op", op}, {"args", args}};
  guiOpsLog_.push_back(entry);
  if (guiOpsLog_.size() > 200) guiOpsLog_.erase(guiOpsLog_.begin());
  sendNetworkToAll("GUI_SYNC", nlohmann::json::array({entry}));
}

void Room::registerServerHtmlMount(const std::string& scriptId, const std::string& html) {
  serverHtmlMounts_[scriptId] = html;
  emitGuiSyncAll("mountHtml", {scriptId, html});
}

void Room::emitSoundSync(const std::string& url, const nlohmann::json& opts) {
  nlohmann::json data = opts.is_object() ? opts : nlohmann::json::object();
  data["soundId"] = url;
  if (!data.contains("soundKey")) data["soundKey"] = url;
  data["op"] = "play";
  sendNetworkToAll("SOUND_SYNC", nlohmann::json::array({data}));
}

void Room::stopSoundSync(const std::string& soundKey, bool stopAll) {
  nlohmann::json data = nlohmann::json::object();
  data["op"] = stopAll ? "stopAll" : "stop";
  if (!stopAll && !soundKey.empty()) {
    data["soundKey"] = soundKey;
  }
  sendNetworkToAll("SOUND_SYNC", nlohmann::json::array({data}));
}

void Room::emitCameraFx(const nlohmann::json& fx, const std::string& targetUid) {
  if (!fx.is_object()) return;
  if (!targetUid.empty()) {
    sendNetworkToClient(targetUid, "CAMERA_FX", nlohmann::json::array({fx}));
  } else {
    sendNetworkToAll("CAMERA_FX", nlohmann::json::array({fx}));
  }
}

void Room::broadcastSystemChat(const std::string& text, const std::string& color) {
  broadcastFn_(makeMsg("CHAT", {{"sender", "Sistema"}, {"text", text}, {"isSystem", true}, {"color", color}}), "");
}

void Room::sendNetworkToAll(const std::string& channel, const nlohmann::json& args) {
  nlohmann::json data = args.size() == 1 ? args[0] : args;
  if (channel == "GUI_SYNC" || channel == "SOUND_SYNC" || channel == "SYNC_LIGHTING" ||
      channel == "SYNC_TEAMS_LIST" || channel == "REMOTE_PLAYER_ACTION" || channel == "SEAT_STATE" ||
      channel == "EXPLOSION_FX" || channel == "CAMERA_FX") {
    broadcastFn_(makeMsg("NET_MSG", {{"senderName", "Server"}, {"name", channel}, {"data", data}}), "");
    return;
  }
  broadcastFn_(makeMsg("NET_MSG", {{"senderName", "Server"}, {"name", channel}, {"data", {{"__brkDir", "s2c"}, {"args", args}}}}), "");
}

void Room::sendNetworkToClient(const std::string& targetUid, const std::string& channel, const nlohmann::json& args) {
  nlohmann::json data = args.size() == 1 ? args[0] : args;
  if (channel == "GUI_SYNC" || channel == "SOUND_SYNC" || channel == "SYNC_LIGHTING" ||
      channel == "SYNC_TEAMS_LIST" || channel == "REMOTE_PLAYER_ACTION" || channel == "SEAT_STATE" ||
      channel == "EXPLOSION_FX" || channel == "CAMERA_FX") {
    sendFn_(targetUid, makeMsg("NET_MSG", {{"senderName", "Server"}, {"name", channel}, {"data", data}}));
    return;
  }
  sendFn_(targetUid, makeMsg("NET_MSG", {{"senderName", "Server"}, {"name", channel}, {"data", {{"__brkDir", "s2c"}, {"args", args}}}}));
}

nlohmann::json Room::toSummaryJson() const {
  nlohmann::json plist = nlohmann::json::array();
  for (const auto& [uid, pl] : players_) {
    plist.push_back({{"uid", uid}, {"displayName", pl.displayName}, {"avatar", pl.avatar}});
  }
  return {
      {"id", serverId_},
      {"gameId", gameId_},
      {"hostUid", "__dedicated_server__"},
      {"hostDisplayName", "Brickla Server"},
      {"maxPlayers", maxPlayers_},
      {"currentPlayers", static_cast<int>(players_.size())},
      {"players", plist},
      {"lastHeartbeat", lastActivityMs_},
      {"createdAt", createdAtMs_}};
}

} // namespace brickla
