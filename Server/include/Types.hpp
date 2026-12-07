#pragma once

#include <array>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

namespace brickla {

constexpr double STUD_TO_UNITS = 0.2;
constexpr double UNITS_TO_STUDS = 5.0;
constexpr double DEFAULT_GRAVITY = -22.0;

inline double studsToUnits(double s) { return s * STUD_TO_UNITS; }
inline double unitsToStuds(double u) { return u * UNITS_TO_STUDS; }

struct Vec3 {
  double x = 0.0;
  double y = 0.0;
  double z = 0.0;
};

struct Quat {
  double x = 0.0;
  double y = 0.0;
  double z = 0.0;
  double w = 1.0;
};

struct BlockData {
  std::string id;
  std::string name = "Part";
  std::string type = "Block";       // Block, Script, Model, Folder, Tool, Sound, Image, Sky, etc.
  std::string className;
  std::string shape = "cube";       // cube, sphere, cylinder, cone, ramp, wedge_corner, stair, spawn, checkpoint, chair, ...
  double x = 0.0;                   // studs
  double y = 1.0;                   // studs
  double z = 0.0;                   // studs
  std::array<double, 3> scale = {1.0, 1.0, 1.0};    // studs
  std::array<double, 3> rotation = {0.0, 0.0, 0.0}; // degrees XYZ
  std::string color = "#888888";
  bool pinned = true;
  bool solid = true;
  bool visible = true;
  bool locked = false;
  double transparency = 0.0;
  double opacity = 1.0;
  double friction = 0.3;
  double restitution = 0.0;
  double mass = 0.0;
  std::string material = "plastic";
  std::string parentId;
  std::string source;
  bool enabled = true;
  std::string action = "none";      // none, kill, lava, damage, heal, speed_boost, bounce, teleport
  double damageAmount = 20.0;
  double healAmount = 20.0;
  double speedAmount = 40.0;
  std::optional<std::array<double, 3>> teleportTarget;
  std::vector<std::string> tags;
  bool canBeDropped = true;
  std::string toolPreset;
  std::string soundUrl;
  double interactRadius = 12.0;
  nlohmann::json extra = nlohmann::json::object();

  // Replication tracking
  int rev = 0;

  bool isEffectivelyPinned() const {
    if (!pinned) return false;
    if (extra.contains("anchored") && extra["anchored"].is_boolean() && !extra["anchored"].get<bool>()) return false;
    if (extra.contains("pin") && extra["pin"].is_boolean() && !extra["pin"].get<bool>()) return false;
    return true;
  }

  bool isZoneBlock() const {
    if (shape == "zone" || type == "Zone") return true;
    if (extra.contains("isZone") && extra["isZone"].is_boolean() && extra["isZone"].get<bool>()) return true;
    return false;
  }
};

struct BaseplateData {
  bool visible = true;
  std::string color = "#22c55e";
  std::array<double, 3> size = {100.0, 1.0, 100.0};
  double transparency = 0.0;
};

struct LightingData {
  double brightness = 1.0;
  std::string ambient = "#666666";
  double timeOfDay = 14.0;
  std::string skyColor = "#87CEEB";
  std::string fogColor = "#cbd5e1";
  double fogStart = 100.0;
  double fogEnd = 500.0;
  bool fogEnabled = false;
  std::map<std::string, std::string> skybox;
};

struct TeamData {
  std::string id;
  std::string name;
  std::string color = "#3b82f6";
  bool autoAssignable = false;
  double spawnX = 0.0;
  double spawnY = 5.0;
  double spawnZ = 0.0;
  bool hasSpawn = false;
  double score = 0.0;
  bool hasExplicitScore = false;
};

struct DynamicBodyState {
  std::string id;
  double x = 0.0;  // world units
  double y = 0.0;
  double z = 0.0;
  double qx = 0.0;
  double qy = 0.0;
  double qz = 0.0;
  double qw = 1.0;
  double vx = 0.0;
  double vy = 0.0;
  double vz = 0.0;
  double avx = 0.0;
  double avy = 0.0;
  double avz = 0.0;
  bool sleeping = false;
};

struct PlayerInputState {
  double moveX = 0.0;      // -1..1 world-space desired X dir
  double moveZ = 0.0;      // -1..1 world-space desired Z dir
  bool jump = false;
  double rotY = 0.0;
  std::string anim = "idle";
  bool hasClientPosHint = false;
  double hintX = 0.0;      // world units
  double hintY = 0.0;
  double hintZ = 0.0;
  double hintVx = 0.0;
  double hintVy = 0.0;
  double hintVz = 0.0;
  uint64_t seq = 0;
  int64_t updatedAtMs = 0;
};

struct PlayerSessionData {
  std::string uid;
  std::string displayName = "Player";
  nlohmann::json avatar = nlohmann::json::object();
  std::string role = "user";
  bool isAdmin = false;
  bool isGuest = false;

  // Position in world units (studs * 0.2)
  double x = 0.0;
  double y = 0.7;
  double z = 0.0;
  double rotY = 0.0;
  double vx = 0.0;
  double vy = 0.0;
  double vz = 0.0;
  std::string anim = "idle";
  bool grounded = true;

  // Authoritative stats
  double health = 100.0;
  double maxHealth = 100.0;
  double walkSpeed = 16.0;
  double jumpPower = 50.0;
  double scale = 1.0;
  bool forceField = false;
  int64_t forceFieldUntilMs = 0;
  int64_t respawnGraceUntilMs = 0;
  int64_t teleportGraceUntilMs = 0;
  int64_t blastGraceUntilMs = 0;

  std::string teamName;
  std::string teamColor;
  std::map<std::string, nlohmann::json> leaderstats;

  // Tool state
  std::set<std::string> ownedToolIds;
  std::vector<BlockData> virtualTools;
  nlohmann::json equippedTool = nullptr;
  nlohmann::json equippedToolVisual = nullptr;
  int64_t lastToolSwing = 0;
  std::string seatedBlockId;

  // Checkpoints
  int checkpointNumber = 0;
  Vec3 checkpointPosStuds{0.0, 3.5, 0.0};
  bool hasCheckpoint = false;

  // Input + anti-cheat + lifecycle
  PlayerInputState input;
  double prevAuthX = 0.0;
  double prevAuthY = 0.7;
  double prevAuthZ = 0.0;
  int64_t prevPosTimeMs = 0;
  int cheatStrikes = 0;
  int rev = 0;
  int64_t lastHeartbeatMs = 0;
  int64_t deadSinceMs = 0;
  int64_t lastReconcileMs = 0;
  uint64_t corrSeq = 0;
};

struct RaycastHit {
  bool hit = false;
  std::string blockId;
  Vec3 position; // studs
  Vec3 normal;
  double distance = 0.0; // studs
};

} // namespace brickla
