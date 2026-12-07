#include "PhysicsWorld.hpp"
#include "JsonUtils.hpp"
#include <algorithm>
#include <cmath>

namespace brickla {

namespace {

constexpr double kPi = 3.14159265358979323846;
inline double degToRad(double d) { return d * (kPi / 180.0); }
inline double radToDeg(double r) { return r * (180.0 / kPi); }

// Bitmasks matching Cannon-es physics layers
constexpr short COL_STATIC = 1;
constexpr short COL_DYNAMIC = 2;
constexpr short COL_PLAYER = 4;

bool isIgnoredTypeForPhysics(const BlockData& b) {
  if (b.type == "Script" || b.type == "Folder" || b.type == "Model" ||
      b.type == "Sound" || b.type == "Image" || b.type == "Sky" ||
      b.type == "TextLabel" || b.type == "Tool" || b.type == "LocalScript") {
    return true;
  }
  std::string pLower = b.parentId;
  std::transform(pLower.begin(), pLower.end(), pLower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  if (pLower == "initialitems" || pLower == "starterpack" || pLower == "guiscripts" || pLower == "initialscripts") {
    return true;
  }
  return false;
}

} // namespace

PhysicsWorld::PhysicsWorld() {
  collisionConfig_ = std::make_unique<btDefaultCollisionConfiguration>();
  dispatcher_ = std::make_unique<btCollisionDispatcher>(collisionConfig_.get());
  broadphase_ = std::make_unique<btDbvtBroadphase>();
  solver_ = std::make_unique<btSequentialImpulseConstraintSolver>();
  world_ = std::make_unique<btDiscreteDynamicsWorld>(
      dispatcher_.get(), broadphase_.get(), solver_.get(), collisionConfig_.get());
  world_->setGravity(btVector3(0, static_cast<btScalar>(gravityY_), 0));
}

PhysicsWorld::~PhysicsWorld() {
  cleanup();
}

void PhysicsWorld::cleanup() {
  if (!world_) return;

  for (auto& [id, entry] : blocks_) {
    if (entry && entry->body) {
      world_->removeRigidBody(entry->body);
      delete entry->body;
      delete entry->motionState;
      delete entry->shape;
    }
  }
  blocks_.clear();
  bodyToBlockId_.clear();

  for (auto& [uid, entry] : players_) {
    if (entry && entry->body) {
      world_->removeRigidBody(entry->body);
      delete entry->body;
      delete entry->motionState;
      delete entry->shape;
    }
  }
  players_.clear();
  bodyToPlayerUid_.clear();

  if (baseplateBody_) {
    world_->removeRigidBody(baseplateBody_);
    delete baseplateBody_;
    delete baseplateMotion_;
    delete baseplateShape_;
    baseplateBody_ = nullptr;
    baseplateMotion_ = nullptr;
    baseplateShape_ = nullptr;
  }
}

void PhysicsWorld::init(const std::vector<BlockData>& blocks, const BaseplateData& baseplate) {
  cleanup();
  setBaseplate(baseplate);
  for (const auto& b : blocks) {
    upsertBlock(b);
  }
}

void PhysicsWorld::setBaseplate(const BaseplateData& baseplate) {
  if (baseplateBody_) {
    world_->removeRigidBody(baseplateBody_);
    delete baseplateBody_;
    delete baseplateMotion_;
    delete baseplateShape_;
    baseplateBody_ = nullptr;
    baseplateMotion_ = nullptr;
    baseplateShape_ = nullptr;
  }
  if (!baseplate.visible) return;

  double sx = std::max(0.1, studsToUnits(baseplate.size[0]));
  double sy = std::max(0.1, studsToUnits(baseplate.size[1]));
  double sz = std::max(0.1, studsToUnits(baseplate.size[2]));

  baseplateShape_ = new btBoxShape(btVector3(static_cast<btScalar>(sx * 0.5),
                                             static_cast<btScalar>(sy * 0.5),
                                             static_cast<btScalar>(sz * 0.5)));
  btTransform tr;
  tr.setIdentity();
  tr.setOrigin(btVector3(0, static_cast<btScalar>(-sy * 0.5), 0));
  baseplateMotion_ = new btDefaultMotionState(tr);
  btRigidBody::btRigidBodyConstructionInfo info(0.0f, baseplateMotion_, baseplateShape_, btVector3(0, 0, 0));
  info.m_friction = 0.4f;
  info.m_restitution = 0.0f;
  baseplateBody_ = new btRigidBody(info);
  world_->addRigidBody(baseplateBody_, COL_STATIC, COL_DYNAMIC | COL_PLAYER);
}

void PhysicsWorld::setGravity(double g) {
  gravityY_ = g;
  if (world_) {
    world_->setGravity(btVector3(0, static_cast<btScalar>(gravityY_), 0));
  }
}

btTransform PhysicsWorld::blockToTransform(const BlockData& b) const {
  btTransform tr;
  tr.setIdentity();
  tr.setOrigin(btVector3(
      static_cast<btScalar>(studsToUnits(b.x)),
      static_cast<btScalar>(studsToUnits(b.y)),
      static_cast<btScalar>(studsToUnits(b.z))));

  // Match Three.js Euler XYZ
  btQuaternion qx(btVector3(1, 0, 0), static_cast<btScalar>(degToRad(b.rotation[0])));
  btQuaternion qy(btVector3(0, 1, 0), static_cast<btScalar>(degToRad(b.rotation[1])));
  btQuaternion qz(btVector3(0, 0, 1), static_cast<btScalar>(degToRad(b.rotation[2])));
  btQuaternion q = qx * qy * qz;
  q.normalize();
  tr.setRotation(q);
  return tr;
}

btCollisionShape* PhysicsWorld::createShapeForBlock(const BlockData& b, double& outMass) {
  double sx = std::max(0.08, studsToUnits(b.scale[0] > 0 ? b.scale[0] : 1.0));
  double sy = std::max(0.08, studsToUnits(b.scale[1] > 0 ? b.scale[1] : 1.0));
  double sz = std::max(0.08, studsToUnits(b.scale[2] > 0 ? b.scale[2] : 1.0));
  double hx = sx * 0.5;
  double hy = sy * 0.5;
  double hz = sz * 0.5;

  double vol = std::max(0.1, b.scale[0] * b.scale[1] * b.scale[2]);
  outMass = (b.mass > 0.0) ? b.mass : std::min(5.0, std::max(0.5, vol * 0.12));

  if (b.shape == "sphere") {
    double r = std::max({sx, sy, sz}) * 0.5;
    return new btSphereShape(static_cast<btScalar>(r));
  }
  if (b.shape == "cylinder") {
    return new btCylinderShape(btVector3(static_cast<btScalar>(hx), static_cast<btScalar>(hy), static_cast<btScalar>(hz)));
  }
  if (b.shape == "cone" || b.shape == "truncated_cone") {
    return new btConeShape(static_cast<btScalar>(hx), static_cast<btScalar>(sy));
  }
  if (b.shape == "ramp") {
    auto* hull = new btConvexHullShape();
    hull->addPoint(btVector3(static_cast<btScalar>(-hx), static_cast<btScalar>(-hy), static_cast<btScalar>(-hz)));
    hull->addPoint(btVector3(static_cast<btScalar>( hx), static_cast<btScalar>(-hy), static_cast<btScalar>(-hz)));
    hull->addPoint(btVector3(static_cast<btScalar>( hx), static_cast<btScalar>( hy), static_cast<btScalar>(-hz)));
    hull->addPoint(btVector3(static_cast<btScalar>(-hx), static_cast<btScalar>( hy), static_cast<btScalar>(-hz)));
    hull->addPoint(btVector3(static_cast<btScalar>(-hx), static_cast<btScalar>(-hy), static_cast<btScalar>( hz)));
    hull->addPoint(btVector3(static_cast<btScalar>( hx), static_cast<btScalar>(-hy), static_cast<btScalar>( hz)));
    return hull;
  }
  if (b.shape == "wedge_corner") {
    auto* hull = new btConvexHullShape();
    hull->addPoint(btVector3(static_cast<btScalar>(-hx), static_cast<btScalar>(-hy), static_cast<btScalar>(-hz)));
    hull->addPoint(btVector3(static_cast<btScalar>( hx), static_cast<btScalar>(-hy), static_cast<btScalar>(-hz)));
    hull->addPoint(btVector3(static_cast<btScalar>( hx), static_cast<btScalar>(-hy), static_cast<btScalar>( hz)));
    hull->addPoint(btVector3(static_cast<btScalar>(-hx), static_cast<btScalar>(-hy), static_cast<btScalar>( hz)));
    hull->addPoint(btVector3(static_cast<btScalar>( hx), static_cast<btScalar>( hy), static_cast<btScalar>(-hz)));
    return hull;
  }
  if (b.shape == "stair") {
    auto* comp = new btCompoundShape();
    btTransform t;
    t.setIdentity();
    t.setOrigin(btVector3(0, static_cast<btScalar>(-sy / 2.0 + sy / 6.0), static_cast<btScalar>(sz / 2.0 - sz / 6.0)));
    comp->addChildShape(t, new btBoxShape(btVector3(static_cast<btScalar>(hx), static_cast<btScalar>(std::max(0.02, sy / 6.0)), static_cast<btScalar>(std::max(0.02, sz / 6.0)))));
    t.setOrigin(btVector3(0, static_cast<btScalar>(-sy / 2.0 + 2.0 * sy / 6.0), 0));
    comp->addChildShape(t, new btBoxShape(btVector3(static_cast<btScalar>(hx), static_cast<btScalar>(std::max(0.02, 2.0 * sy / 6.0)), static_cast<btScalar>(std::max(0.02, sz / 6.0)))));
    t.setOrigin(btVector3(0, 0, static_cast<btScalar>(-sz / 2.0 + sz / 6.0)));
    comp->addChildShape(t, new btBoxShape(btVector3(static_cast<btScalar>(hx), static_cast<btScalar>(std::max(0.02, 3.0 * sy / 6.0)), static_cast<btScalar>(std::max(0.02, sz / 6.0)))));
    return comp;
  }
  return new btBoxShape(btVector3(static_cast<btScalar>(hx), static_cast<btScalar>(hy), static_cast<btScalar>(hz)));
}

void PhysicsWorld::upsertBlock(const BlockData& block) {
  if (isIgnoredTypeForPhysics(block)) {
    removeBlock(block.id);
    return;
  }

  bool pinned = block.isEffectivelyPinned();
  auto it = blocks_.find(block.id);
  if (it != blocks_.end()) {
    PhysicsBlockEntry* e = it->second.get();
    bool shapeChanged = (e->lastShape != block.shape ||
                         std::abs(e->lastScale[0] - block.scale[0]) > 1e-4 ||
                         std::abs(e->lastScale[1] - block.scale[1]) > 1e-4 ||
                         std::abs(e->lastScale[2] - block.scale[2]) > 1e-4 ||
                         e->isPinned != pinned);
    if (!shapeChanged) {
      e->block = block;
      e->isSolid = block.solid;
      if (block.solid) {
        e->body->setCollisionFlags(e->body->getCollisionFlags() & ~btCollisionObject::CF_NO_CONTACT_RESPONSE);
      } else {
        e->body->setCollisionFlags(e->body->getCollisionFlags() | btCollisionObject::CF_NO_CONTACT_RESPONSE);
      }
      if (e->isPinned) {
        btTransform tr = blockToTransform(block);
        e->body->setWorldTransform(tr);
        if (e->motionState) e->motionState->setWorldTransform(tr);
      }
      return;
    }
    // Rebuild body cleanly on shape/pin change
    removeBlock(block.id);
  }

  auto entry = std::make_unique<PhysicsBlockEntry>();
  entry->id = block.id;
  entry->block = block;
  entry->isPinned = pinned;
  entry->isSolid = block.solid;
  entry->isDynamic = !pinned;
  entry->lastScale = block.scale;
  entry->lastShape = block.shape;

  double dynMass = 1.0;
  entry->shape = createShapeForBlock(block, dynMass);
  double actualMass = pinned ? 0.0 : dynMass;
  btVector3 inertia(0, 0, 0);
  if (!pinned && actualMass > 0.0) {
    entry->shape->calculateLocalInertia(static_cast<btScalar>(actualMass), inertia);
  }

  btTransform tr = blockToTransform(block);
  entry->motionState = new btDefaultMotionState(tr);
  btRigidBody::btRigidBodyConstructionInfo info(
      static_cast<btScalar>(actualMass), entry->motionState, entry->shape, inertia);
  info.m_friction = static_cast<btScalar>(block.friction);
  info.m_restitution = static_cast<btScalar>(block.restitution);
  info.m_linearDamping = pinned ? 0.0f : 0.05f;
  info.m_angularDamping = pinned ? 0.0f : 0.08f;

  entry->body = new btRigidBody(info);
  if (!block.solid || block.isZoneBlock()) {
    entry->body->setCollisionFlags(entry->body->getCollisionFlags() | btCollisionObject::CF_NO_CONTACT_RESPONSE);
  }
  if (!pinned) {
    entry->body->setSleepingThresholds(0.15f, 0.2f);
    double minHalfU = std::min({
        studsToUnits(std::max(0.2, block.scale[0])) * 0.5,
        studsToUnits(std::max(0.2, block.scale[1])) * 0.5,
        studsToUnits(std::max(0.2, block.scale[2])) * 0.5});
    entry->body->setCcdMotionThreshold(static_cast<btScalar>(std::max(0.04, minHalfU * 0.45)));
    entry->body->setCcdSweptSphereRadius(static_cast<btScalar>(std::max(0.03, minHalfU * 0.4)));
  }

  short group = pinned ? COL_STATIC : COL_DYNAMIC;
  short mask = pinned ? (COL_DYNAMIC | COL_PLAYER) : (COL_STATIC | COL_DYNAMIC | COL_PLAYER);
  world_->addRigidBody(entry->body, group, mask);
  bodyToBlockId_[entry->body] = block.id;
  blocks_[block.id] = std::move(entry);
}

void PhysicsWorld::removeBlock(const std::string& blockId) {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end()) return;
  auto* e = it->second.get();
  if (e && e->body) {
    bodyToBlockId_.erase(e->body);
    world_->removeRigidBody(e->body);
    delete e->body;
    delete e->motionState;
    delete e->shape;
  }
  blocks_.erase(it);
}

void PhysicsWorld::setBlockTransformStuds(const std::string& blockId, double x, double y, double z, const std::array<double, 3>& rotDeg) {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end()) return;
  auto* e = it->second.get();
  e->block.x = x;
  e->block.y = y;
  e->block.z = z;
  e->block.rotation = rotDeg;
  btTransform tr = blockToTransform(e->block);
  e->body->setWorldTransform(tr);
  if (e->motionState) e->motionState->setWorldTransform(tr);
  e->body->activate(true);
}

void PhysicsWorld::setBlockPinned(const std::string& blockId, bool pinned) {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end()) return;
  BlockData copy = it->second->block;
  copy.pinned = pinned;
  upsertBlock(copy);
}

void PhysicsWorld::setBlockSolid(const std::string& blockId, bool solid) {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end()) return;
  auto* e = it->second.get();
  e->isSolid = solid;
  e->block.solid = solid;
  if (solid) {
    e->body->setCollisionFlags(e->body->getCollisionFlags() & ~btCollisionObject::CF_NO_CONTACT_RESPONSE);
  } else {
    e->body->setCollisionFlags(e->body->getCollisionFlags() | btCollisionObject::CF_NO_CONTACT_RESPONSE);
  }
}

void PhysicsWorld::setBlockScale(const std::string& blockId, const std::array<double, 3>& scale) {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end()) return;
  BlockData copy = it->second->block;
  copy.scale = scale;
  upsertBlock(copy);
}

void PhysicsWorld::setBlockVelocityStuds(const std::string& blockId, const Vec3& velStuds) {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end() || !it->second->body) return;
  auto* e = it->second.get();
  if (e->isPinned) return;
  e->body->activate(true);
  e->body->setLinearVelocity(btVector3(
      static_cast<btScalar>(studsToUnits(velStuds.x)),
      static_cast<btScalar>(studsToUnits(velStuds.y)),
      static_cast<btScalar>(studsToUnits(velStuds.z))));
}

Vec3 PhysicsWorld::getBlockVelocityStuds(const std::string& blockId) const {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end() || !it->second->body) return {0.0, 0.0, 0.0};
  btVector3 v = it->second->body->getLinearVelocity();
  return {unitsToStuds(v.x()), unitsToStuds(v.y()), unitsToStuds(v.z())};
}

void PhysicsWorld::addOrUpdatePlayer(const std::string& uid, double xUnits, double yUnits, double zUnits, double scale) {
  double s = std::max(0.25, std::min(5.0, scale));
  auto it = players_.find(uid);
  if (it != players_.end()) {
    if (std::abs(it->second->scale - s) < 1e-3) return;
    removePlayer(uid);
  }

  auto p = std::make_unique<PhysicsPlayerEntry>();
  p->uid = uid;
  p->scale = s;
  // Brickla player total height = 0.92 world units (radius 0.22, cylinder height 0.48)
  double radius = 0.22 * s;
  double cylHeight = 0.48 * s;
  p->shape = new btCapsuleShape(static_cast<btScalar>(radius), static_cast<btScalar>(cylHeight));

  btVector3 inertia(0, 0, 0);
  double mass = 15.0;
  p->shape->calculateLocalInertia(static_cast<btScalar>(mass), inertia);

  btTransform tr;
  tr.setIdentity();
  tr.setOrigin(btVector3(static_cast<btScalar>(xUnits), static_cast<btScalar>(yUnits), static_cast<btScalar>(zUnits)));
  p->motionState = new btDefaultMotionState(tr);

  btRigidBody::btRigidBodyConstructionInfo info(static_cast<btScalar>(mass), p->motionState, p->shape, inertia);
  info.m_friction = 0.0f;
  info.m_restitution = 0.0f;
  p->body = new btRigidBody(info);
  p->body->setAngularFactor(btVector3(0, 0, 0));
  p->body->setActivationState(DISABLE_DEACTIVATION);
  p->body->setCcdMotionThreshold(static_cast<btScalar>(0.06 * s));
  p->body->setCcdSweptSphereRadius(static_cast<btScalar>(0.16 * s));

  world_->addRigidBody(p->body, COL_PLAYER, COL_STATIC | COL_DYNAMIC);
  bodyToPlayerUid_[p->body] = uid;
  players_[uid] = std::move(p);
}

void PhysicsWorld::removePlayer(const std::string& uid) {
  auto it = players_.find(uid);
  if (it == players_.end()) return;
  if (it->second->body) {
    bodyToPlayerUid_.erase(it->second->body);
    world_->removeRigidBody(it->second->body);
    delete it->second->body;
    delete it->second->motionState;
    delete it->second->shape;
  }
  players_.erase(it);
}

void PhysicsWorld::teleportPlayer(const std::string& uid, double xUnits, double yUnits, double zUnits) {
  auto it = players_.find(uid);
  if (it == players_.end() || !it->second->body) return;
  btTransform tr;
  tr.setIdentity();
  tr.setOrigin(btVector3(static_cast<btScalar>(xUnits), static_cast<btScalar>(yUnits), static_cast<btScalar>(zUnits)));
  it->second->body->setWorldTransform(tr);
  if (it->second->motionState) it->second->motionState->setWorldTransform(tr);
  it->second->body->setLinearVelocity(btVector3(0, 0, 0));
  it->second->body->activate(true);
}

void PhysicsWorld::applyPlayerVelocity(const std::string& uid, double vx, double vy, double vz, bool setY) {
  auto it = players_.find(uid);
  if (it == players_.end() || !it->second->body) return;
  btVector3 cur = it->second->body->getLinearVelocity();
  it->second->body->setLinearVelocity(btVector3(
      static_cast<btScalar>(vx),
      static_cast<btScalar>(setY ? vy : cur.y()),
      static_cast<btScalar>(vz)));
  it->second->body->activate(true);
}

bool PhysicsWorld::checkPlayerGrounded(const std::string& uid, double scale) const {
  auto it = players_.find(uid);
  if (it == players_.end() || !it->second->body || !world_) return false;
  btVector3 pos = it->second->body->getWorldTransform().getOrigin();
  double halfH = 0.46 * std::max(0.25, scale);
  btVector3 from(pos.x(), pos.y(), pos.z());
  btVector3 to(pos.x(), static_cast<btScalar>(pos.y() - halfH - 0.14), pos.z());

  // 5-ray footprint check (center + 4 corners) for reliable edge grounding
  const double off = 0.14 * scale;
  const std::array<std::pair<double, double>, 5> offsets = {{
      {0.0, 0.0}, {off, off}, {-off, off}, {off, -off}, {-off, -off}
  }};

  for (const auto& [ox, oz] : offsets) {
    btVector3 rFrom(static_cast<btScalar>(from.x() + ox), from.y(), static_cast<btScalar>(from.z() + oz));
    btVector3 rTo(static_cast<btScalar>(to.x() + ox), to.y(), static_cast<btScalar>(to.z() + oz));
    btCollisionWorld::AllHitsRayResultCallback cb(rFrom, rTo);
    cb.m_collisionFilterGroup = COL_PLAYER;
    cb.m_collisionFilterMask = COL_STATIC | COL_DYNAMIC;
    world_->rayTest(rFrom, rTo, cb);
    for (int i = 0; i < cb.m_collisionObjects.size(); ++i) {
      const btCollisionObject* obj = cb.m_collisionObjects[i];
      if (!obj || obj == it->second->body) continue;
      if (obj->getCollisionFlags() & btCollisionObject::CF_NO_CONTACT_RESPONSE) continue;
      if (cb.m_hitNormalWorld[i].y() > 0.35f) {
        return true;
      }
    }
  }
  return false;
}

bool PhysicsWorld::stepPlayerControl(PlayerSessionData& player, double dt) {
  addOrUpdatePlayer(player.uid, player.x, player.y, player.z, player.scale);
  auto it = players_.find(player.uid);
  if (it == players_.end() || !it->second->body) return false;

  btRigidBody* body = it->second->body;
  bool grounded = checkPlayerGrounded(player.uid, player.scale);
  player.grounded = grounded;

  double speedUnits = (std::max(0.0, player.walkSpeed) / 16.0) * 5.0;
  double mx = player.input.moveX;
  double mz = player.input.moveZ;
  double len = std::hypot(mx, mz);
  if (len > 1.0) {
    mx /= len;
    mz /= len;
  }

  btVector3 vel = body->getLinearVelocity();
  double targetVx = mx * speedUnits;
  double targetVz = mz * speedUnits;

  // Smooth acceleration / crisp stopping matching PlayerController.tsx
  int64_t now = nowMs();
  if (now < player.blastGraceUntilMs && len < 0.05) {
    // Allow knockback velocity decay cleanly
  } else {
    double blend = grounded ? std::min(1.0, dt * 22.0) : std::min(1.0, dt * 8.0);
    vel.setX(static_cast<btScalar>(vel.x() + (targetVx - vel.x()) * blend));
    vel.setZ(static_cast<btScalar>(vel.z() + (targetVz - vel.z()) * blend));
  }

  bool jumpedNow = false;
  if (player.input.jump && grounded) {
    double jumpVelY = (player.jumpPower / 50.0) * 8.5;
    vel.setY(static_cast<btScalar>(std::max<double>(vel.y(), jumpVelY)));
    player.input.jump = false;
    player.grounded = false;
    jumpedNow = true;
  }

  body->setLinearVelocity(vel);
  return jumpedNow;
}

void PhysicsWorld::step(double dt, std::map<std::string, BlockData>& blocksById) {
  if (!world_ || dt <= 0.0) return;
  double safeDt = std::max(0.001, std::min(0.1, dt));
  world_->stepSimulation(static_cast<btScalar>(safeDt), 6, 1.0f / 60.0f);

  // Sync dynamic rigid bodies back into BlockData (studs & XYZ deg)
  for (auto& [id, entry] : blocks_) {
    if (!entry || !entry->body || entry->isPinned) continue;

    btTransform tr = entry->body->getWorldTransform();
    btVector3 pos = tr.getOrigin();

    if (pos.y() < -40.0f && entry->body->isActive()) {
      entry->body->setLinearVelocity(btVector3(0, 0, 0));
      entry->body->setAngularVelocity(btVector3(0, 0, 0));
      entry->body->setActivationState(ISLAND_SLEEPING);
    }

    btQuaternion q = tr.getRotation();
    q.normalize();
    // Convert quaternion to Euler XYZ degrees
    btMatrix3x3 m(q);
    btScalar rx, ry, rz;
    m.getEulerZYX(rz, ry, rx);

    double studsX = unitsToStuds(pos.x());
    double studsY = unitsToStuds(pos.y());
    double studsZ = unitsToStuds(pos.z());
    double degX = radToDeg(rx);
    double degY = radToDeg(ry);
    double degZ = radToDeg(rz);

    entry->block.x = studsX;
    entry->block.y = studsY;
    entry->block.z = studsZ;
    entry->block.rotation = {degX, degY, degZ};

    auto blkIt = blocksById.find(id);
    if (blkIt != blocksById.end()) {
      blkIt->second.x = studsX;
      blkIt->second.y = studsY;
      blkIt->second.z = studsZ;
      blkIt->second.rotation = {degX, degY, degZ};
    }
  }
}

void PhysicsWorld::syncPlayerTransforms(std::map<std::string, PlayerSessionData>& players) const {
  for (auto& [uid, pl] : players) {
    auto it = players_.find(uid);
    if (it == players_.end() || !it->second || !it->second->body) continue;
    btVector3 pos = it->second->body->getWorldTransform().getOrigin();
    btVector3 vel = it->second->body->getLinearVelocity();
    pl.x = pos.x();
    pl.y = pos.y();
    pl.z = pos.z();
    pl.vx = vel.x();
    pl.vy = vel.y();
    pl.vz = vel.z();
  }
}

bool PhysicsWorld::applyImpulse(const std::string& blockId, const Vec3& impulse, const Vec3* angularImpulse, bool fromClientHint) {
  auto it = blocks_.find(blockId);
  if (it == blocks_.end() || !it->second->body) return false;
  auto* entry = it->second.get();
  if (entry->isPinned) {
    if (fromClientHint) return false;
    setBlockPinned(blockId, false);
    it = blocks_.find(blockId);
    if (it == blocks_.end() || !it->second->body) return false;
    entry = it->second.get();
  }

  double ix = std::isfinite(impulse.x) ? impulse.x : 0.0;
  double iy = std::isfinite(impulse.y) ? impulse.y : 0.0;
  double iz = std::isfinite(impulse.z) ? impulse.z : 0.0;
  if (fromClientHint) {
    double mag = std::hypot(ix, std::hypot(iy, iz));
    if (mag < 1e-4) return false;
    constexpr double kMaxMag = 20.0;
    if (mag > kMaxMag) {
      double s = kMaxMag / mag;
      ix *= s;
      iy *= s;
      iz *= s;
    }
  }

  entry->body->activate(true);
  entry->body->applyCentralImpulse(btVector3(static_cast<btScalar>(ix), static_cast<btScalar>(iy), static_cast<btScalar>(iz)));
  if (angularImpulse) {
    btVector3 av = entry->body->getAngularVelocity();
    entry->body->setAngularVelocity(btVector3(
        av.x() + static_cast<btScalar>(angularImpulse->x),
        av.y() + static_cast<btScalar>(angularImpulse->y),
        av.z() + static_cast<btScalar>(angularImpulse->z)));
  }
  return true;
}

std::vector<std::string> PhysicsWorld::explode(
    const Vec3& centerStuds,
    double radiusStuds,
    double power,
    std::map<std::string, PlayerSessionData>& players) {
  std::vector<std::string> affectedBlockIds;
  double cx = studsToUnits(centerStuds.x);
  double cy = studsToUnits(centerStuds.y);
  double cz = studsToUnits(centerStuds.z);
  double rUnits = std::max(0.5, studsToUnits(radiusStuds));
  double blastPower = std::max(1.0, power);

  for (auto& [id, entry] : blocks_) {
    if (!entry || !entry->body || entry->isPinned) continue;
    btVector3 pos = entry->body->getWorldTransform().getOrigin();
    double dx = pos.x() - cx;
    double dy = pos.y() - cy;
    double dz = pos.z() - cz;
    double dist = std::sqrt(dx * dx + dy * dy + dz * dz);
    if (dist <= rUnits) {
      double falloff = 1.0 - (dist / rUnits);
      double invD = (dist > 1e-4) ? (1.0 / dist) : 0.0;
      double f = blastPower * 0.15 * falloff;
      entry->body->activate(true);
      entry->body->applyCentralImpulse(btVector3(
          static_cast<btScalar>(dx * invD * f),
          static_cast<btScalar>(std::max(0.35, dy * invD) * f),
          static_cast<btScalar>(dz * invD * f)));
      affectedBlockIds.push_back(id);
    }
  }

  int64_t now = nowMs();
  for (auto& [uid, pl] : players) {
    double dx = pl.x - cx;
    double dy = pl.y - cy;
    double dz = pl.z - cz;
    double dist = std::sqrt(dx * dx + dy * dy + dz * dz);
    if (dist <= rUnits) {
      double falloff = 1.0 - (dist / rUnits);
      double invD = (dist > 1e-4) ? (1.0 / dist) : 0.0;
      double push = blastPower * 0.35 * falloff;
      pl.blastGraceUntilMs = now + 700;
      applyPlayerVelocity(uid, dx * invD * push, std::max(4.0, push * 0.7), dz * invD * push, true);
    }
  }

  return affectedBlockIds;
}

RaycastHit PhysicsWorld::raycast(
    const Vec3& originStuds,
    const Vec3& direction,
    double maxDistStuds,
    const std::vector<std::string>& ignoreIds) {
  RaycastHit result;
  if (!world_) return result;

  double len = std::sqrt(direction.x * direction.x + direction.y * direction.y + direction.z * direction.z);
  if (len < 1e-6) return result;
  double nx = direction.x / len;
  double ny = direction.y / len;
  double nz = direction.z / len;

  double ox = studsToUnits(originStuds.x);
  double oy = studsToUnits(originStuds.y);
  double oz = studsToUnits(originStuds.z);
  double distU = studsToUnits(std::max(0.01, maxDistStuds));

  btVector3 from(static_cast<btScalar>(ox), static_cast<btScalar>(oy), static_cast<btScalar>(oz));
  btVector3 to(static_cast<btScalar>(ox + nx * distU), static_cast<btScalar>(oy + ny * distU), static_cast<btScalar>(oz + nz * distU));

  btCollisionWorld::AllHitsRayResultCallback cb(from, to);
  world_->rayTest(from, to, cb);
  if (!cb.hasHit()) return result;

  double bestFraction = 2.0;
  for (int i = 0; i < cb.m_collisionObjects.size(); ++i) {
    const btCollisionObject* obj = cb.m_collisionObjects[i];
    if (!obj) continue;
    auto bIt = bodyToBlockId_.find(obj);
    if (bIt == bodyToBlockId_.end()) continue;
    if (std::find(ignoreIds.begin(), ignoreIds.end(), bIt->second) != ignoreIds.end()) continue;
    if (cb.m_hitFractions[i] < bestFraction) {
      bestFraction = cb.m_hitFractions[i];
      const btVector3& hp = cb.m_hitPointWorld[i];
      const btVector3& hn = cb.m_hitNormalWorld[i];
      result.hit = true;
      result.blockId = bIt->second;
      result.position = {unitsToStuds(hp.x()), unitsToStuds(hp.y()), unitsToStuds(hp.z())};
      result.normal = {hn.x(), hn.y(), hn.z()};
      result.distance = maxDistStuds * bestFraction;
    }
  }
  return result;
}

std::vector<std::string> PhysicsWorld::getPartBoundsInBox(const Vec3& centerStuds, const Vec3& sizeStuds) const {
  std::vector<std::string> out;
  double hx = std::abs(sizeStuds.x) * 0.5;
  double hy = std::abs(sizeStuds.y) * 0.5;
  double hz = std::abs(sizeStuds.z) * 0.5;

  for (const auto& [id, entry] : blocks_) {
    const auto& b = entry->block;
    double bhx = std::abs(b.scale[0]) * 0.5;
    double bhy = std::abs(b.scale[1]) * 0.5;
    double bhz = std::abs(b.scale[2]) * 0.5;
    if (std::abs(b.x - centerStuds.x) <= hx + bhx &&
        std::abs(b.y - centerStuds.y) <= hy + bhy &&
        std::abs(b.z - centerStuds.z) <= hz + bhz) {
      out.push_back(id);
    }
  }
  return out;
}

std::vector<std::string> PhysicsWorld::getPartBoundsInRadius(const Vec3& centerStuds, double radiusStuds) const {
  std::vector<std::string> out;
  double r = std::max(0.0, radiusStuds);
  for (const auto& [id, entry] : blocks_) {
    const auto& b = entry->block;
    double bhx = std::abs(b.scale[0]) * 0.5;
    double bhy = std::abs(b.scale[1]) * 0.5;
    double bhz = std::abs(b.scale[2]) * 0.5;
    double cx = std::max(b.x - bhx, std::min(b.x + bhx, centerStuds.x));
    double cy = std::max(b.y - bhy, std::min(b.y + bhy, centerStuds.y));
    double cz = std::max(b.z - bhz, std::min(b.z + bhz, centerStuds.z));
    double dx = centerStuds.x - cx;
    double dy = centerStuds.y - cy;
    double dz = centerStuds.z - cz;
    if (dx * dx + dy * dy + dz * dz <= r * r) {
      out.push_back(id);
    }
  }
  return out;
}

std::vector<std::pair<std::string, std::string>> PhysicsWorld::detectPlayerTouches(
    const std::map<std::string, PlayerSessionData>& players,
    const std::map<std::string, BlockData>& blocksById,
    const std::unordered_set<std::string>& extraTouchableIds) const {
  std::vector<std::pair<std::string, std::string>> touches;
  std::unordered_set<std::string> seenPairs;

  auto pushTouch = [&](const std::string& uid, const std::string& bid) {
    std::string key = uid + "|" + bid;
    if (seenPairs.insert(key).second) {
      touches.emplace_back(uid, bid);
    }
  };

  // 1. Direct Bullet manifold contacts
  if (dispatcher_) {
    int numManifolds = dispatcher_->getNumManifolds();
    for (int i = 0; i < numManifolds; ++i) {
      btPersistentManifold* m = dispatcher_->getManifoldByIndexInternal(i);
      if (!m || m->getNumContacts() <= 0) continue;
      const btCollisionObject* obA = m->getBody0();
      const btCollisionObject* obB = m->getBody1();
      auto pIt = bodyToPlayerUid_.find(obA);
      auto bIt = bodyToBlockId_.find(obB);
      if (pIt == bodyToPlayerUid_.end() || bIt == bodyToBlockId_.end()) {
        pIt = bodyToPlayerUid_.find(obB);
        bIt = bodyToBlockId_.find(obA);
      }
      if (pIt != bodyToPlayerUid_.end() && bIt != bodyToBlockId_.end()) {
        pushTouch(pIt->second, bIt->second);
      }
    }
  }

  // 2. Overlap fallback (for non-solid blocks, trigger zones, child-script parts, or newly moved blocks)
  for (const auto& [uid, pl] : players) {
    if (pl.health <= 0.0) continue;
    double pRadius = 0.26 * std::max(0.25, pl.scale);
    double pHalfH = 0.48 * std::max(0.25, pl.scale);
    for (const auto& [bid, b] : blocksById) {
      if (isIgnoredTypeForPhysics(b)) continue;
      bool ancestorTouchable = false;
      std::string curParent = b.parentId;
      for (int depth = 0; depth < 8 && !curParent.empty(); ++depth) {
        if (extraTouchableIds.count(curParent) > 0) {
          ancestorTouchable = true;
          break;
        }
        auto pIt = blocksById.find(curParent);
        if (pIt == blocksById.end()) break;
        curParent = pIt->second.parentId;
      }
      bool interesting = (!b.action.empty() && b.action != "none") ||
                         b.shape == "checkpoint" || b.shape == "spawn" || b.shape == "lava" ||
                         b.isZoneBlock() || !b.source.empty() || !b.pinned ||
                         extraTouchableIds.count(bid) > 0 || ancestorTouchable;
      if (!interesting) continue;

      double bx = studsToUnits(b.x);
      double by = studsToUnits(b.y);
      double bz = studsToUnits(b.z);
      double hx = studsToUnits(std::abs(b.scale[0])) * 0.5;
      double hy = studsToUnits(std::abs(b.scale[1])) * 0.5;
      double hz = studsToUnits(std::abs(b.scale[2])) * 0.5;

      if (std::abs(pl.x - bx) <= hx + pRadius + 0.14 &&
          std::abs(pl.z - bz) <= hz + pRadius + 0.14 &&
          pl.y + pHalfH >= by - hy - 0.14 &&
          pl.y - pHalfH <= by + hy + 0.16) {
        pushTouch(uid, bid);
      }
    }
  }

  return touches;
}

std::vector<DynamicBodyState> PhysicsWorld::getDynamicStates() const {
  std::vector<DynamicBodyState> out;
  for (const auto& [id, entry] : blocks_) {
    if (!entry || !entry->body || entry->isPinned) continue;
    btTransform tr = entry->body->getWorldTransform();
    btVector3 pos = tr.getOrigin();
    btQuaternion q = tr.getRotation();
    q.normalize();
    btVector3 lv = entry->body->getLinearVelocity();
    btVector3 av = entry->body->getAngularVelocity();

    DynamicBodyState st;
    st.id = id;
    st.x = pos.x();
    st.y = pos.y();
    st.z = pos.z();
    st.qx = q.x();
    st.qy = q.y();
    st.qz = q.z();
    st.qw = q.w();
    st.vx = lv.x();
    st.vy = lv.y();
    st.vz = lv.z();
    st.avx = av.x();
    st.avy = av.y();
    st.avz = av.z();
    st.sleeping = !entry->body->isActive();
    out.push_back(std::move(st));
  }
  return out;
}

} // namespace brickla
