#pragma once

#include "Types.hpp"
#include <lua.hpp>
#include <nlohmann/json.hpp>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace brickla {

class Room;

struct LuaTimer {
  int id = 0;
  int callbackRef = LUA_NOREF;
  int threadRef = LUA_NOREF;
  lua_State* co = nullptr;
  int64_t nextRunMs = 0;
  int64_t intervalMs = 0;
  bool repeat = false;
  bool cancelled = false;
  std::string scriptId;
  std::string scriptName;
};

struct ScriptRuntimeStat {
  std::string id;
  std::string name;
  std::string parentName;
  int runs = 0;
  int errors = 0;
  int64_t lastRunAt = 0;
  std::string lastError;
  bool isEmpty = true;
  int lineCount = 0;
  bool hasServerSource = false;
  std::string scope = "server";
};

struct ActiveTween {
  int id = 0;
  std::string blockId;
  int64_t startMs = 0;
  int64_t pausedAtMs = 0;
  int64_t durationMs = 1000;
  bool playing = true;
  bool cancelled = false;
  std::string easing = "linear";
  bool hasPos = false;
  Vec3 startPos;
  Vec3 targetPos;
  bool hasRot = false;
  Vec3 startRot;
  Vec3 targetRot;
  bool hasScale = false;
  Vec3 startScale;
  Vec3 targetScale;
  bool hasTransparency = false;
  double startTransparency = 0.0;
  double targetTransparency = 0.0;
};

struct DebrisItem {
  std::string blockId;
  int64_t expireAtMs = 0;
};

struct LuaAllocState {
  size_t usedBytes = 0;
  size_t maxBytes = 32 * 1024 * 1024; // 32 MB hard cap per room Lua VM
};

class LuaRuntime {
public:
  explicit LuaRuntime(Room* room);
  ~LuaRuntime();

  LuaRuntime(const LuaRuntime&) = delete;
  LuaRuntime& operator=(const LuaRuntime&) = delete;

  void reset();
  void startAllScripts(const std::vector<BlockData>& blocks);
  bool executeScript(const BlockData& scriptBlock, const std::string& overrideSource = "");

  // Frame/timer/event dispatchers
  void tick(double dt);
  void fireWorldEvent(const std::string& eventName, const nlohmann::json& arg = nullptr);
  void firePlayerEvent(const std::string& eventName, const std::string& uid);
  void firePlayerInstanceEvent(const std::string& uid, const std::string& eventName, const nlohmann::json& arg = nullptr, const std::string& blockArgId = "");
  void fireEntityEvent(const std::string& blockId, const std::string& eventName, const std::string& playerUid = "", const Vec3* hitPt = nullptr);
  void fireChatEvent(const std::string& senderName, const std::string& text, const std::string& senderUid);
  void fireNetworkEvent(const std::string& channel, const std::string& senderUid, const std::vector<nlohmann::json>& args);

  // Return all block IDs currently subscribed to touch/Touched/enter/leave listeners
  std::unordered_set<std::string> getTouchBoundBlockIds() const;

  // Script runtime tracking for F9 DevConsole
  void registerRefMeta(int ref);
  nlohmann::json scriptStatsToJson() const;

  // Extract @HTML header lines or @HTML.func blocks from script source
  static std::pair<std::string, std::string> extractHtmlAndLua(const std::string& src);
  static std::string preprocessLuaSource(const std::string& rawCode);

  Room* room() const { return room_; }
  const std::string& currentScriptName() const { return currentScriptName_; }
  const std::string& currentScriptId() const { return currentScriptId_; }
  const std::string& currentExecutingPlayerUid() const { return currentExecutingPlayerUid_; }
  int64_t watchdogDeadlineMs() const { return watchdogDeadlineMs_; }
  void armWatchdog(int64_t budgetMs = 2500);

  // Helpers to push JS/JSON or Brickla typed objects to Lua stack
  void pushJsonToLua(lua_State* L, const nlohmann::json& v, int depth = 0);
  nlohmann::json luaToJson(lua_State* L, int idx, int depth = 0);
  void pushVec3(lua_State* L, double x, double y, double z);
  void pushColor(lua_State* L, double r, double g, double b);
  void pushEntity(lua_State* L, const std::string& blockId);
  void pushPlayer(lua_State* L, const std::string& uid);
  void pushTeam(lua_State* L, const std::string& teamName);

  std::vector<ActiveTween> tweens_;
  std::vector<DebrisItem> debris_;
  std::map<int, LuaTimer> timers_;
  std::unordered_map<lua_State*, int> activeThreads_;
  int nextTimerId_ = 1;
  int nextTweenId_ = 1;

  std::unordered_map<std::string, std::vector<int>> worldListeners_;
  std::unordered_map<std::string, std::vector<int>> playerListeners_;
  std::unordered_map<std::string, std::unordered_map<std::string, std::vector<int>>> playerInstanceListeners_;
  std::unordered_map<std::string, std::unordered_map<std::string, std::vector<int>>> entityListeners_;
  std::unordered_map<std::string, std::vector<int>> networkListeners_;

private:
  void initVM();
  void registerGlobals();
  void runPrelude();
  void recordScriptRun(const BlockData& scriptBlock, const std::string& src);
  void recordScriptError(const std::string& scriptId, const std::string& scriptName, const std::string& errMsg);
  bool callRefSafe(int fnRef, int nargs, int nresults = 0);
  void resumeThread(lua_State* co, int threadRef, int nargs, const std::string& scriptName, const std::string& scriptId = "");

  Room* room_ = nullptr;
  lua_State* L_ = nullptr;
  LuaAllocState allocState_;
  int64_t watchdogDeadlineMs_ = 0;
  std::string currentExecutingPlayerUid_;
  std::string currentScriptName_;
  std::string currentScriptId_;
  std::map<std::string, ScriptRuntimeStat> scriptStats_;
  std::unordered_map<int, std::pair<std::string, std::string>> refScriptMeta_;
};

} // namespace brickla
