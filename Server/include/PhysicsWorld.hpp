#pragma once

#include "Types.hpp"
#include <btBulletDynamicsCommon.h>
#include <memory>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace brickla {

struct PhysicsBlockEntry {
  std::string id;
  BlockData block;
  btRigidBody* body = nullptr;
  btCollisionShape* shape = nullptr;
  btDefaultMotionState* motionState = nullptr;
  bool isPinned = true;
  bool isSolid = true;
  bool isDynamic = false;
  std::array<double, 3> lastScale = {1.0, 1.0, 1.0};
  std::string lastShape = "cube";
};

struct PhysicsPlayerEntry {
  std::string uid;
  btRigidBody* body = nullptr;
  btCollisionShape* shape = nullptr;
  btDefaultMotionState* motionState = nullptr;
  double scale = 1.0;
  bool grounded = true;
};

class PhysicsWorld {
public:
  PhysicsWorld();
  ~PhysicsWorld();

  PhysicsWorld(const PhysicsWorld&) = delete;
  PhysicsWorld& operator=(const PhysicsWorld&) = delete;

  void init(const std::vector<BlockData>& blocks, const BaseplateData& baseplate);
  void setBaseplate(const BaseplateData& baseplate);
  void setGravity(double g);
  double getGravity() const { return gravityY_; }

  void upsertBlock(const BlockData& block);
  void removeBlock(const std::string& blockId);
  void setBlockTransformStuds(const std::string& blockId, double x, double y, double z, const std::array<double, 3>& rotDeg);
  void setBlockPinned(const std::string& blockId, bool pinned);
  void setBlockSolid(const std::string& blockId, bool solid);
  void setBlockScale(const std::string& blockId, const std::array<double, 3>& scale);
  void setBlockVelocityStuds(const std::string& blockId, const Vec3& velStuds);
  Vec3 getBlockVelocityStuds(const std::string& blockId) const;

  // Player simulation
  void addOrUpdatePlayer(const std::string& uid, double xUnits, double yUnits, double zUnits, double scale);
  void removePlayer(const std::string& uid);
  void teleportPlayer(const std::string& uid, double xUnits, double yUnits, double zUnits);
  void applyPlayerVelocity(const std::string& uid, double vx, double vy, double vz, bool setY = true);
  bool stepPlayerControl(PlayerSessionData& player, double dt);

  // Step physics simulation & return updated transforms for dynamic blocks (id -> updated BlockData values)
  void step(double dt, std::map<std::string, BlockData>& blocksById);
  void syncPlayerTransforms(std::map<std::string, PlayerSessionData>& players) const;

  // Apply dynamic impulse
  bool applyImpulse(const std::string& blockId, const Vec3& impulse, const Vec3* angularImpulse = nullptr, bool fromClientHint = false);

  // Explosion blast
  std::vector<std::string> explode(const Vec3& centerStuds, double radiusStuds, double power, std::map<std::string, PlayerSessionData>& players);

  // Raycast & spatial queries (input/output in STUDS)
  RaycastHit raycast(const Vec3& originStuds, const Vec3& direction, double maxDistStuds, const std::vector<std::string>& ignoreIds = {});
  std::vector<std::string> getPartBoundsInBox(const Vec3& centerStuds, const Vec3& sizeStuds) const;
  std::vector<std::string> getPartBoundsInRadius(const Vec3& centerStuds, double radiusStuds) const;

  // Collision / touch detection for all players against touch-capable blocks & zones
  std::vector<std::pair<std::string, std::string>> detectPlayerTouches(
      const std::map<std::string, PlayerSessionData>& players,
      const std::map<std::string, BlockData>& blocksById,
      const std::unordered_set<std::string>& extraTouchableIds) const;

  // Dynamic body snapshot for 20 Hz PHYSICS_SYNC
  std::vector<DynamicBodyState> getDynamicStates() const;

  bool hasBlockBody(const std::string& id) const { return blocks_.find(id) != blocks_.end(); }

private:
  void cleanup();
  btCollisionShape* createShapeForBlock(const BlockData& b, double& outMass);
  btTransform blockToTransform(const BlockData& b) const;
  bool checkPlayerGrounded(const std::string& uid, double scale) const;

  std::unique_ptr<btDefaultCollisionConfiguration> collisionConfig_;
  std::unique_ptr<btCollisionDispatcher> dispatcher_;
  std::unique_ptr<btBroadphaseInterface> broadphase_;
  std::unique_ptr<btSequentialImpulseConstraintSolver> solver_;
  std::unique_ptr<btDiscreteDynamicsWorld> world_;

  btRigidBody* baseplateBody_ = nullptr;
  btCollisionShape* baseplateShape_ = nullptr;
  btDefaultMotionState* baseplateMotion_ = nullptr;

  std::unordered_map<std::string, std::unique_ptr<PhysicsBlockEntry>> blocks_;
  std::unordered_map<const btCollisionObject*, std::string> bodyToBlockId_;
  std::unordered_map<std::string, std::unique_ptr<PhysicsPlayerEntry>> players_;
  std::unordered_map<const btCollisionObject*, std::string> bodyToPlayerUid_;

  double gravityY_ = DEFAULT_GRAVITY;
};

} // namespace brickla
