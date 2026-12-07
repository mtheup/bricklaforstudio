#pragma once

#include "Types.hpp"
#include "PhysicsWorld.hpp"
#include "LuaRuntime.hpp"
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>

namespace brickla {

class Room {
public:
  using SendFn = std::function<void(const std::string& uid, const std::string& jsonMsg)>;
  using BroadcastFn = std::function<void(const std::string& jsonMsg, const std::string& excludeUid)>;
  using DisconnectFn = std::function<void(const std::string& uid, const std::string& reason)>;

  Room(std::string serverId, std::string gameId, int maxPlayers, SendFn sendFn, BroadcastFn broadcastFn, DisconnectFn disconnectFn);
  ~Room();

  Room(const Room&) = delete;
  Room& operator=(const Room&) = delete;

  void initializeWorld(const std::vector<BlockData>& blocks, const BaseplateData& baseplate, const LightingData& lighting, const std::string& creatorUid = "");
  void reloadWorld();
  bool isWorldInitialized() const { return worldInitialized_; }

  // Connection lifecycle
  bool addPlayer(const PlayerSessionData& initialPlayer, std::string& rejectCode, std::string& rejectReason);
  void removePlayer(const std::string& uid);
  void handleIncomingMessage(const std::string& senderUid, const nlohmann::json& msg);

  // Simulation tick (60 Hz fixed step internally, 20 Hz network sync)
  void step(double dt);

  // Accessors for LuaRuntime & ServerApp
  const std::string& serverId() const { return serverId_; }
  const std::string& gameId() const { return gameId_; }
  int maxPlayers() const { return maxPlayers_; }
  int playerCount() const { return static_cast<int>(players_.size()); }
  int64_t createdAtMs() const { return createdAtMs_; }
  int64_t lastActivityMs() const { return lastActivityMs_; }
  bool isEmpty() const { return players_.empty(); }

  std::mutex& mutex() { return mutex_; }
  PhysicsWorld& physics() { return physics_; }
  const std::map<std::string, BlockData>& blocks() const { return blocksById_; }
  const std::map<std::string, PlayerSessionData>& players() const { return players_; }

  const BlockData* getBlock(const std::string& id) const;
  BlockData* getBlockMut(const std::string& id);
  const PlayerSessionData* getPlayer(const std::string& uid) const;
  PlayerSessionData* getPlayerMut(const std::string& uid);
  bool isRoomAdmin(const PlayerSessionData& pl) const;
  const PlayerSessionData* findPlayerByQuery(const std::string& query) const;

  // World & Entity mutations triggered by Lua or Physics
  std::string spawnBlock(const BlockData& block);
  void destroyBlock(const std::string& id);
  void syncEntityTransform(const std::string& id);
  void broadcastBlockPatch(const std::string& id, const nlohmann::json& setFields);

  // Player mutations triggered by Lua or triggers
  void setPlayerHealth(const std::string& uid, double health);
  void damagePlayer(const std::string& uid, double amount);
  void setPlayerWalkSpeed(const std::string& uid, double speed);
  void setPlayerJumpPower(const std::string& uid, double jumpPower);
  void setPlayerScale(const std::string& uid, double scale);
  void setPlayerForceField(const std::string& uid, bool active, double durationSec = 0.0);
  void setPlayerStat(const std::string& uid, const std::string& key, const nlohmann::json& value);
  void setPlayerTeam(const std::string& uid, const std::string& teamName);
  void teleportPlayerStuds(const std::string& uid, const Vec3& posStuds);
  void respawnPlayer(const std::string& uid);
  void knockbackPlayer(const std::string& uid, const Vec3& impulse);
  std::string givePlayerTool(const std::string& uid, const std::string& nameOrId);
  void removePlayerTool(const std::string& uid, const std::string& toolIdOrName);
  void clearPlayerTools(const std::string& uid);
  void kickPlayer(const std::string& uid, const std::string& reason);

  // Services
  void explodeWorld(const Vec3& centerStuds, double radiusStuds, double power);
  void createTeam(const std::string& name, const std::string& color);
  void updateLighting(const nlohmann::json& patch);
  void emitGuiSyncAll(const std::string& op, const nlohmann::json& args);
  void registerServerHtmlMount(const std::string& scriptId, const std::string& html);
  void emitSoundSync(const std::string& url, const nlohmann::json& opts);
  void broadcastSystemChat(const std::string& text, const std::string& color = "#ffcc00");
  void sendNetworkToAll(const std::string& channel, const nlohmann::json& args);
  void sendNetworkToClient(const std::string& targetUid, const std::string& channel, const nlohmann::json& args);
  void emitDevConsoleLog(const std::string& message, const std::string& logType = "output", const std::string& scriptName = "") const;

  // Summary JSON for REST /servers endpoint
  nlohmann::json toSummaryJson() const;

  // Extended state & scripting helpers
  double worldTimeScale() const { return worldTimeScale_; }
  void setWorldTimeScale(double s) { worldTimeScale_ = std::max(0.0, std::min(10.0, s)); }
  const LightingData& lighting() const { return lighting_; }
  const std::vector<TeamData>& teams() const { return teams_; }
  TeamData* getTeamMut(const std::string& name);
  void broadcastTeamsList();
  void setTeamScore(const std::string& name, double score);
  void addTeamScore(const std::string& name, double delta);
  void setPlayerMaxHealth(const std::string& uid, double maxHealth);
  void setPlayerCheckpoint(const std::string& uid, const Vec3& posStuds);
  void sitPlayer(const std::string& uid);
  void travelPlayerTo(const std::string& uid, const std::string& mapId, const std::string& spawnName = "");
  void emitCameraFx(const nlohmann::json& fx, const std::string& targetUid = "");
  void stopSoundSync(const std::string& soundKey = "", bool stopAll = false);
  void markTouchBoundBlock(const std::string& blockId);
  void broadcastScriptStats(bool force = false);

private:
  struct DynBodyCache {
    int64_t x = 0;
    int64_t y = 0;
    int64_t z = 0;
    int64_t qx = 0;
    int64_t qy = 0;
    int64_t qz = 0;
    int64_t qw = 1000;
    bool sleeping = false;
  };

  Vec3 findBestSpawnStuds(const std::string& teamName = "") const;
  bool isWithinDistance(const PlayerSessionData& pl, const BlockData& blk, double maxStuds) const;
  bool allowRate(const std::string& key, int64_t minIntervalMs);
  void handleClientCommand(PlayerSessionData& pl, const std::string& cmd, const nlohmann::json& payload);
  void applyBlockActionToPlayer(PlayerSessionData& pl, const BlockData& blk);
  void emitPlayerStatePatch(const PlayerSessionData& pl, const nlohmann::json& patch);
  nlohmann::json buildInitPayloadFor(const PlayerSessionData& joining) const;
  void flushNetworkUpdates(int64_t tNow);
  void rebuildScriptParentSet();

  std::string serverId_;
  std::string gameId_;
  std::string creatorUid_;
  int maxPlayers_ = 6;
  bool worldInitialized_ = false;
  double worldTimeScale_ = 1.0;
  int64_t createdAtMs_ = 0;
  int64_t lastActivityMs_ = 0;
  int64_t lastPosBroadcastMs_ = 0;
  int64_t lastPhysicsBroadcastMs_ = 0;
  int64_t lastKeyframeMs_ = 0;
  int64_t lastScriptStatsBroadcastMs_ = 0;

  SendFn sendFn_;
  BroadcastFn broadcastFn_;
  DisconnectFn disconnectFn_;

  mutable std::mutex mutex_;
  PhysicsWorld physics_;
  std::unique_ptr<LuaRuntime> lua_;

  std::vector<BlockData> initialBlocks_;
  BaseplateData initialBaseplate_;
  LightingData initialLighting_;
  BaseplateData baseplate_;
  LightingData lighting_;
  std::vector<TeamData> teams_;
  std::map<std::string, BlockData> blocksById_;
  std::vector<std::string> blockOrder_;
  std::unordered_set<std::string> serverScriptParentIds_;
  std::map<std::string, PlayerSessionData> players_;

  std::map<std::string, std::string> serverHtmlMounts_;
  std::vector<nlohmann::json> guiOpsLog_;
  mutable std::vector<nlohmann::json> devConsoleHistory_;
  std::unordered_map<std::string, std::string> seatOwners_; // seatId -> uid
  std::unordered_map<std::string, std::unordered_set<std::string>> zoneOverlaps_; // uid -> zoneIds inside
  std::unordered_map<std::string, int64_t> rateLimits_;
  std::unordered_map<std::string, nlohmann::json> pendingXforms_;
  std::unordered_map<std::string, DynBodyCache> prevDynStates_;
};

} // namespace brickla
