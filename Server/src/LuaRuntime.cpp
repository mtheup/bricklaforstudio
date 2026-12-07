#include "LuaRuntime.hpp"
#include "Room.hpp"
#include "JsonUtils.hpp"
#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <iostream>
#include <random>
#include <regex>
#include <sstream>

namespace brickla {

namespace {

constexpr const char* MT_VEC3 = "Brickla.Vec3";
constexpr const char* MT_COLOR = "Brickla.Color";
constexpr const char* MT_ENTITY = "Brickla.Entity";
constexpr const char* MT_PLAYER = "Brickla.Player";
constexpr const char* MT_TEAM = "Brickla.Team";
constexpr const char* MT_TWEEN = "Brickla.Tween";

struct UdataVec3 {
  double x, y, z;
};

struct UdataColor {
  double r, g, b; // 0..1
};

struct UdataEntity {
  char id[128];
};

struct UdataPlayer {
  char uid[128];
};

struct UdataTeam {
  char name[128];
};

struct UdataTween {
  int id;
};

LuaRuntime* getRuntime(lua_State* L) {
  lua_getfield(L, LUA_REGISTRYINDEX, "__brickla_rt");
  auto* rt = static_cast<LuaRuntime*>(lua_touserdata(L, -1));
  lua_pop(L, 1);
  return rt;
}

void watchdogHook(lua_State* L, lua_Debug*) {
  auto* rt = getRuntime(L);
  if (!rt) return;
  int64_t deadline = rt->watchdogDeadlineMs();
  if (deadline > 0 && nowMs() > deadline) {
    rt->armWatchdog(2500);
    luaL_error(L, "Script execution timed out (possible infinite loop)");
  }
}

void* luaSandboxAlloc(void* ud, void* ptr, size_t osize, size_t nsize) {
  auto* st = static_cast<LuaAllocState*>(ud);
  if (nsize == 0) {
    if (ptr) {
      st->usedBytes = (st->usedBytes >= osize) ? (st->usedBytes - osize) : 0;
      std::free(ptr);
    }
    return nullptr;
  }
  size_t oldSz = ptr ? osize : 0;
  if (nsize > oldSz && st->usedBytes + (nsize - oldSz) > st->maxBytes) {
    return nullptr;
  }
  void* np = std::realloc(ptr, nsize);
  if (np) {
    st->usedBytes = st->usedBytes - oldSz + nsize;
  }
  return np;
}

bool isFiniteVec3(const Vec3& v) {
  return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}

int l_sandbox_string_rep(lua_State* L) {
  size_t slen = 0;
  const char* s = luaL_checklstring(L, 1, &slen);
  lua_Integer n = luaL_checkinteger(L, 2);
  size_t seplen = 0;
  const char* sep = luaL_optlstring(L, 3, "", &seplen);
  if (n <= 0) {
    lua_pushliteral(L, "");
    return 1;
  }
  constexpr size_t MAX_REP_BYTES = 262144;
  if (n > static_cast<lua_Integer>(MAX_REP_BYTES) || slen > MAX_REP_BYTES || seplen > MAX_REP_BYTES ||
      (slen + seplen) > MAX_REP_BYTES / static_cast<size_t>(n)) {
    return luaL_error(L, "string.rep output limit exceeded (max 262144 bytes)");
  }
  std::string out;
  out.reserve((slen + seplen) * static_cast<size_t>(n));
  for (lua_Integer i = 0; i < n; ++i) {
    if (i > 0 && seplen > 0) out.append(sep, seplen);
    out.append(s, slen);
  }
  lua_pushlstring(L, out.data(), out.size());
  return 1;
}

std::string toLower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return s;
}

std::string toStringArg(lua_State* L, int idx) {
  size_t len = 0;
  const char* s = luaL_tolstring(L, idx, &len);
  std::string out = s ? std::string(s, len) : "";
  lua_pop(L, 1);
  return out;
}

// Universal dispatcher allowing BOTH dot (obj.fn(a)) and colon (obj:fn(a)) method syntax
int l_bound_dispatch(lua_State* L) {
  lua_CFunction fn = lua_tocfunction(L, lua_upvalueindex(1));
  if (!fn) return 0;
  if (lua_gettop(L) == 0 || !lua_rawequal(L, 1, lua_upvalueindex(2))) {
    lua_pushvalue(L, lua_upvalueindex(2));
    if (lua_gettop(L) > 1) {
      lua_insert(L, 1);
    }
  }
  return fn(L);
}

int pushBoundMethod(lua_State* L, int udataIdx, lua_CFunction fn) {
  lua_pushcfunction(L, fn);
  lua_pushvalue(L, udataIdx);
  lua_pushcclosure(L, l_bound_dispatch, 2);
  return 1;
}

// ---------- Vec3 Userdata ----------
UdataVec3* checkVec3(lua_State* L, int idx) {
  return static_cast<UdataVec3*>(luaL_testudata(L, idx, MT_VEC3));
}

bool readVec3Like(lua_State* L, int idx, Vec3& out) {
  if (auto* v = checkVec3(L, idx)) {
    out = {v->x, v->y, v->z};
    return true;
  }
  if (lua_istable(L, idx)) {
    lua_getfield(L, idx, "x");
    if (!lua_isnumber(L, -1)) { lua_pop(L, 1); lua_rawgeti(L, idx, 1); }
    out.x = lua_tonumber(L, -1);
    lua_pop(L, 1);

    lua_getfield(L, idx, "y");
    if (!lua_isnumber(L, -1)) { lua_pop(L, 1); lua_rawgeti(L, idx, 2); }
    out.y = lua_tonumber(L, -1);
    lua_pop(L, 1);

    lua_getfield(L, idx, "z");
    if (!lua_isnumber(L, -1)) { lua_pop(L, 1); lua_rawgeti(L, idx, 3); }
    out.z = lua_tonumber(L, -1);
    lua_pop(L, 1);
    return true;
  }
  return false;
}

int l_vec3_new(lua_State* L) {
  auto* rt = getRuntime(L);
  double x = luaL_optnumber(L, 1, 0.0);
  double y = luaL_optnumber(L, 2, 0.0);
  double z = luaL_optnumber(L, 3, 0.0);
  rt->pushVec3(L, x, y, z);
  return 1;
}

int l_vec3_length(lua_State* L) {
  auto* v = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  lua_pushnumber(L, std::sqrt(v->x * v->x + v->y * v->y + v->z * v->z));
  return 1;
}

int l_vec3_unit(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* v = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  double m = std::sqrt(v->x * v->x + v->y * v->y + v->z * v->z);
  if (m < 1e-8) rt->pushVec3(L, 0, 0, 0);
  else rt->pushVec3(L, v->x / m, v->y / m, v->z / m);
  return 1;
}

int l_vec3_dot(lua_State* L) {
  auto* a = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  Vec3 b;
  if (!readVec3Like(L, 2, b)) return luaL_error(L, "Expected vec3");
  lua_pushnumber(L, a->x * b.x + a->y * b.y + a->z * b.z);
  return 1;
}

int l_vec3_cross(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* a = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  Vec3 b;
  if (!readVec3Like(L, 2, b)) return luaL_error(L, "Expected vec3");
  rt->pushVec3(L, a->y * b.z - a->z * b.y, a->z * b.x - a->x * b.z, a->x * b.y - a->y * b.x);
  return 1;
}

int l_vec3_lerp(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* a = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  Vec3 b;
  if (!readVec3Like(L, 2, b)) return luaL_error(L, "Expected vec3");
  double t = luaL_optnumber(L, 3, 0.5);
  rt->pushVec3(L, a->x + (b.x - a->x) * t, a->y + (b.y - a->y) * t, a->z + (b.z - a->z) * t);
  return 1;
}

int l_vec3_distance(lua_State* L) {
  auto* a = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  Vec3 b;
  if (!readVec3Like(L, 2, b)) return luaL_error(L, "Expected vec3");
  double dx = a->x - b.x, dy = a->y - b.y, dz = a->z - b.z;
  lua_pushnumber(L, std::sqrt(dx * dx + dy * dy + dz * dz));
  return 1;
}

int l_vec3_index(lua_State* L) {
  auto* v = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  std::string k = toLower(luaL_checkstring(L, 2));
  if (k == "x") { lua_pushnumber(L, v->x); return 1; }
  if (k == "y") { lua_pushnumber(L, v->y); return 1; }
  if (k == "z") { lua_pushnumber(L, v->z); return 1; }
  if (k == "_isvec3") { lua_pushboolean(L, 1); return 1; }
  if (k == "magnitude") { lua_pushnumber(L, std::sqrt(v->x * v->x + v->y * v->y + v->z * v->z)); return 1; }
  if (k == "unit" || k == "normalize" || k == "normalized") return pushBoundMethod(L, 1, l_vec3_unit);
  if (k == "length") return pushBoundMethod(L, 1, l_vec3_length);
  if (k == "dot") return pushBoundMethod(L, 1, l_vec3_dot);
  if (k == "cross") return pushBoundMethod(L, 1, l_vec3_cross);
  if (k == "lerp") return pushBoundMethod(L, 1, l_vec3_lerp);
  if (k == "distance") return pushBoundMethod(L, 1, l_vec3_distance);
  lua_pushnil(L);
  return 1;
}

int l_vec3_add(lua_State* L) {
  auto* rt = getRuntime(L);
  Vec3 a, b;
  if (!readVec3Like(L, 1, a)) { double s = luaL_checknumber(L, 1); a = {s, s, s}; }
  if (!readVec3Like(L, 2, b)) { double s = luaL_checknumber(L, 2); b = {s, s, s}; }
  rt->pushVec3(L, a.x + b.x, a.y + b.y, a.z + b.z);
  return 1;
}

int l_vec3_sub(lua_State* L) {
  auto* rt = getRuntime(L);
  Vec3 a, b;
  if (!readVec3Like(L, 1, a)) { double s = luaL_checknumber(L, 1); a = {s, s, s}; }
  if (!readVec3Like(L, 2, b)) { double s = luaL_checknumber(L, 2); b = {s, s, s}; }
  rt->pushVec3(L, a.x - b.x, a.y - b.y, a.z - b.z);
  return 1;
}

int l_vec3_mul(lua_State* L) {
  auto* rt = getRuntime(L);
  Vec3 a, b;
  if (lua_isnumber(L, 1)) {
    double s = lua_tonumber(L, 1);
    readVec3Like(L, 2, b);
    rt->pushVec3(L, s * b.x, s * b.y, s * b.z);
  } else if (lua_isnumber(L, 2)) {
    readVec3Like(L, 1, a);
    double s = lua_tonumber(L, 2);
    rt->pushVec3(L, a.x * s, a.y * s, a.z * s);
  } else {
    readVec3Like(L, 1, a);
    readVec3Like(L, 2, b);
    rt->pushVec3(L, a.x * b.x, a.y * b.y, a.z * b.z);
  }
  return 1;
}

int l_vec3_div(lua_State* L) {
  auto* rt = getRuntime(L);
  Vec3 a, b;
  readVec3Like(L, 1, a);
  if (lua_isnumber(L, 2)) {
    double s = lua_tonumber(L, 2);
    if (std::abs(s) < 1e-12) rt->pushVec3(L, 0, 0, 0);
    else rt->pushVec3(L, a.x / s, a.y / s, a.z / s);
  } else {
    readVec3Like(L, 2, b);
    rt->pushVec3(L, std::abs(b.x) < 1e-12 ? 0 : a.x / b.x,
                 std::abs(b.y) < 1e-12 ? 0 : a.y / b.y,
                 std::abs(b.z) < 1e-12 ? 0 : a.z / b.z);
  }
  return 1;
}

int l_vec3_unm(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* a = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  rt->pushVec3(L, -a->x, -a->y, -a->z);
  return 1;
}

int l_vec3_eq(lua_State* L) {
  auto* a = checkVec3(L, 1);
  auto* b = checkVec3(L, 2);
  lua_pushboolean(L, a && b && a->x == b->x && a->y == b->y && a->z == b->z);
  return 1;
}

int l_vec3_tostring(lua_State* L) {
  auto* a = static_cast<UdataVec3*>(luaL_checkudata(L, 1, MT_VEC3));
  char buf[128];
  std::snprintf(buf, sizeof(buf), "vec3(%.3g, %.3g, %.3g)", a->x, a->y, a->z);
  lua_pushstring(L, buf);
  return 1;
}

// ---------- Color Userdata ----------
UdataColor* checkColor(lua_State* L, int idx) {
  return static_cast<UdataColor*>(luaL_testudata(L, idx, MT_COLOR));
}

std::string readColorHex(lua_State* L, int idx) {
  if (auto* c = checkColor(L, idx)) {
    return rgbToHex(c->r, c->g, c->b);
  }
  if (lua_isstring(L, idx)) {
    return lua_tostring(L, idx);
  }
  if (lua_istable(L, idx)) {
    lua_getfield(L, idx, "hex");
    if (lua_isstring(L, -1)) {
      std::string h = lua_tostring(L, -1);
      lua_pop(L, 1);
      return h;
    }
    lua_pop(L, 1);
  }
  return "#888888";
}

int l_color_new(lua_State* L) {
  auto* rt = getRuntime(L);
  if (lua_isstring(L, 1)) {
    double r, g, b;
    hexToRgb(lua_tostring(L, 1), r, g, b);
    rt->pushColor(L, r, g, b);
    return 1;
  }
  double r = luaL_optnumber(L, 1, 1.0);
  double g = luaL_optnumber(L, 2, 1.0);
  double b = luaL_optnumber(L, 3, 1.0);
  if (r > 1.0 || g > 1.0 || b > 1.0) {
    r /= 255.0; g /= 255.0; b /= 255.0;
  }
  rt->pushColor(L, r, g, b);
  return 1;
}

int l_color_fromRGB(lua_State* L) {
  auto* rt = getRuntime(L);
  double r = luaL_optnumber(L, 1, 255.0) / 255.0;
  double g = luaL_optnumber(L, 2, 255.0) / 255.0;
  double b = luaL_optnumber(L, 3, 255.0) / 255.0;
  rt->pushColor(L, r, g, b);
  return 1;
}

int l_color_random(lua_State* L) {
  auto* rt = getRuntime(L);
  static thread_local std::mt19937 rng(static_cast<unsigned>(nowMs()));
  std::uniform_real_distribution<double> dist(0.0, 1.0);
  rt->pushColor(L, dist(rng), dist(rng), dist(rng));
  return 1;
}

int l_color_index(lua_State* L) {
  auto* c = static_cast<UdataColor*>(luaL_checkudata(L, 1, MT_COLOR));
  std::string k = toLower(luaL_checkstring(L, 2));
  if (k == "r") { lua_pushnumber(L, c->r); return 1; }
  if (k == "g") { lua_pushnumber(L, c->g); return 1; }
  if (k == "b") { lua_pushnumber(L, c->b); return 1; }
  if (k == "hex") { lua_pushstring(L, rgbToHex(c->r, c->g, c->b).c_str()); return 1; }
  if (k == "_iscolor") { lua_pushboolean(L, 1); return 1; }
  lua_pushnil(L);
  return 1;
}

int l_color_eq(lua_State* L) {
  auto* a = checkColor(L, 1);
  auto* b = checkColor(L, 2);
  lua_pushboolean(L, a && b && a->r == b->r && a->g == b->g && a->b == b->b);
  return 1;
}

int l_color_tostring(lua_State* L) {
  auto* c = static_cast<UdataColor*>(luaL_checkudata(L, 1, MT_COLOR));
  lua_pushstring(L, rgbToHex(c->r, c->g, c->b).c_str());
  return 1;
}

// ---------- Entity Userdata ----------
UdataEntity* checkEntity(lua_State* L, int idx) {
  return static_cast<UdataEntity*>(luaL_testudata(L, idx, MT_ENTITY));
}

int l_entity_on(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  std::string ev = toLower(luaL_checkstring(L, 2));
  luaL_checktype(L, 3, LUA_TFUNCTION);
  lua_pushvalue(L, 3);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->entityListeners_[e->id][ev].push_back(ref);
  if (ev == "touch" || ev == "touched" || ev == "enter" || ev == "leave") {
    rt->room()->markTouchBoundBlock(e->id);
  }
  lua_pushboolean(L, 1);
  return 1;
}

int l_entity_touchedConnect(lua_State* L) {
  auto* rt = getRuntime(L);
  // upvalue 1 = entity userdata
  auto* e = static_cast<UdataEntity*>(lua_touserdata(L, lua_upvalueindex(1)));
  if (!e) return 0;
  int fnIdx = lua_isfunction(L, 1) ? 1 : 2;
  luaL_checktype(L, fnIdx, LUA_TFUNCTION);
  lua_pushvalue(L, fnIdx);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->entityListeners_[e->id]["touch"].push_back(ref);
  rt->room()->markTouchBoundBlock(e->id);
  lua_pushboolean(L, 1);
  return 1;
}

int l_entity_setPosition(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 p;
  if (!readVec3Like(L, 2, p)) {
    p = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 0), luaL_optnumber(L, 4, 0)};
  }
  if (!isFiniteVec3(p)) return 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->x = p.x; b->y = p.y; b->z = p.z;
    rt->room()->syncEntityTransform(e->id);
  }
  return 0;
}

int l_entity_getPosition(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  if (!b) { rt->pushVec3(L, 0, 0, 0); return 1; }
  rt->pushVec3(L, b->x, b->y, b->z);
  return 1;
}

int l_entity_setRotation(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 r;
  if (!readVec3Like(L, 2, r)) {
    r = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 0), luaL_optnumber(L, 4, 0)};
  }
  if (!isFiniteVec3(r)) return 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->rotation = {r.x, r.y, r.z};
    rt->room()->syncEntityTransform(e->id);
  }
  return 0;
}

int l_entity_getRotation(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  if (!b) { rt->pushVec3(L, 0, 0, 0); return 1; }
  rt->pushVec3(L, b->rotation[0], b->rotation[1], b->rotation[2]);
  return 1;
}

int l_entity_setSize(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 s;
  if (!readVec3Like(L, 2, s)) {
    s = {luaL_optnumber(L, 2, 1), luaL_optnumber(L, 3, 1), luaL_optnumber(L, 4, 1)};
  }
  if (!isFiniteVec3(s)) return 0;
  s.x = std::clamp(s.x, 0.05, 4096.0);
  s.y = std::clamp(s.y, 0.05, 4096.0);
  s.z = std::clamp(s.z, 0.05, 4096.0);
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->scale = {s.x, s.y, s.z};
    rt->room()->physics().setBlockScale(e->id, b->scale);
    rt->room()->broadcastBlockPatch(e->id, {{"scale", b->scale}});
  }
  return 0;
}

int l_entity_getSize(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  if (!b) { rt->pushVec3(L, 1, 1, 1); return 1; }
  rt->pushVec3(L, b->scale[0], b->scale[1], b->scale[2]);
  return 1;
}

int l_entity_setColor(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->color = readColorHex(L, 2);
    rt->room()->broadcastBlockPatch(e->id, {{"color", b->color}});
  }
  return 0;
}

int l_entity_getColor(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  double r = 0.5, g = 0.5, bl = 0.5;
  if (b) hexToRgb(b->color, r, g, bl);
  rt->pushColor(L, r, g, bl);
  return 1;
}

int l_entity_setMaterial(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->material = luaL_optstring(L, 2, "plastic");
    rt->room()->broadcastBlockPatch(e->id, {{"material", b->material}});
  }
  return 0;
}

int l_entity_setPinned(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  bool val = lua_toboolean(L, 2) != 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->pinned = val;
    rt->room()->physics().setBlockPinned(e->id, b->pinned);
    rt->room()->broadcastBlockPatch(e->id, {{"pinned", b->pinned}, {"anchored", b->pinned}});
  }
  return 0;
}

int l_entity_setSolid(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  bool val = lua_toboolean(L, 2) != 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->solid = val;
    rt->room()->physics().setBlockSolid(e->id, b->solid);
    rt->room()->broadcastBlockPatch(e->id, {{"solid", b->solid}});
  }
  return 0;
}

int l_entity_setLight(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  auto* b = rt->room()->getBlockMut(e->id);
  if (!b) return 0;

  nlohmann::json patch = nlohmann::json::object();
  if (lua_istable(L, 2)) {
    nlohmann::json cfg = rt->luaToJson(L, 2);
    if (cfg.is_object()) {
      bool enabled = cfg.contains("enabled") && cfg["enabled"].is_boolean() ? cfg["enabled"].get<bool>() : true;
      patch["lightEnabled"] = enabled;
      if (cfg.contains("brightness") && cfg["brightness"].is_number()) patch["lightBrightness"] = cfg["brightness"];
      else if (cfg.contains("intensity") && cfg["intensity"].is_number()) patch["lightBrightness"] = cfg["intensity"];
      if (cfg.contains("range") && cfg["range"].is_number()) patch["lightRange"] = cfg["range"];
      else if (cfg.contains("distance") && cfg["distance"].is_number()) patch["lightRange"] = cfg["distance"];
      if (cfg.contains("color")) {
        lua_getfield(L, 2, "color");
        patch["lightColor"] = readColorHex(L, -1);
        lua_pop(L, 1);
      }
    }
  } else {
    bool enabled = lua_isnoneornil(L, 2) ? true : (lua_toboolean(L, 2) != 0);
    patch["lightEnabled"] = enabled;
    if (lua_isnumber(L, 3)) patch["lightBrightness"] = lua_tonumber(L, 3);
    if (lua_isnumber(L, 4)) patch["lightRange"] = lua_tonumber(L, 4);
    if (!lua_isnoneornil(L, 5)) patch["lightColor"] = readColorHex(L, 5);
  }
  for (auto it = patch.begin(); it != patch.end(); ++it) {
    b->extra[it.key()] = it.value();
  }
  rt->room()->broadcastBlockPatch(e->id, patch);
  return 0;
}

int l_entity_move(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 delta;
  if (!readVec3Like(L, 2, delta)) {
    delta = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 0), luaL_optnumber(L, 4, 0)};
  }
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->x += delta.x; b->y += delta.y; b->z += delta.z;
    rt->room()->syncEntityTransform(e->id);
  }
  return 0;
}

int l_entity_rotate(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 delta;
  if (!readVec3Like(L, 2, delta)) {
    delta = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 0), luaL_optnumber(L, 4, 0)};
  }
  if (!isFiniteVec3(delta)) return 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->rotation[0] += delta.x; b->rotation[1] += delta.y; b->rotation[2] += delta.z;
    rt->room()->syncEntityTransform(e->id);
  }
  return 0;
}

int l_entity_destroy(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  if (const auto* b = rt->room()->getBlock(e->id)) {
    if (toLower(b->type) == "forcefield" && !b->parentId.empty() && rt->room()->getPlayer(b->parentId)) {
      rt->room()->setPlayerForceField(b->parentId, false, 0.0);
    }
  }
  rt->room()->destroyBlock(e->id);
  return 0;
}

int l_entity_applyImpulse(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 imp;
  if (!readVec3Like(L, 2, imp)) {
    imp = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 0), luaL_optnumber(L, 4, 0)};
  }
  if (!isFiniteVec3(imp)) return 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    if (b->pinned) {
      b->pinned = false;
      rt->room()->physics().setBlockPinned(e->id, false);
      rt->room()->broadcastBlockPatch(e->id, {{"pinned", false}, {"anchored", false}});
    }
  }
  // Convert studs/s impulse to world units matching GameApiBridge.ts
  rt->room()->physics().applyImpulse(e->id, {studsToUnits(imp.x), studsToUnits(imp.y), studsToUnits(imp.z)});
  return 0;
}

int l_entity_setVelocity(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 vel;
  if (!readVec3Like(L, 2, vel)) {
    vel = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 0), luaL_optnumber(L, 4, 0)};
  }
  if (!isFiniteVec3(vel)) return 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    if (b->pinned) {
      b->pinned = false;
      rt->room()->physics().setBlockPinned(e->id, false);
      rt->room()->broadcastBlockPatch(e->id, {{"pinned", false}, {"anchored", false}});
    }
    rt->room()->physics().setBlockVelocityStuds(e->id, vel);
  }
  return 0;
}

int l_entity_setTransparency(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  double tr = luaL_optnumber(L, 2, 0.0);
  if (!std::isfinite(tr)) return 0;
  tr = std::clamp(tr, 0.0, 1.0);
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->transparency = tr;
    b->opacity = 1.0 - tr;
    rt->room()->broadcastBlockPatch(e->id, {{"transparency", b->transparency}, {"opacity", b->opacity}});
  }
  return 0;
}

int l_entity_setVisible(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  bool vis = lua_toboolean(L, 2) != 0;
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    b->visible = vis;
    rt->room()->broadcastBlockPatch(e->id, {{"visible", b->visible}});
  }
  return 0;
}

int l_entity_containsPoint(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  Vec3 pt;
  if (!readVec3Like(L, 2, pt)) {
    pt = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 0), luaL_optnumber(L, 4, 0)};
  }
  const auto* b = rt->room()->getBlock(e->id);
  if (!b || !isFiniteVec3(pt)) {
    lua_pushboolean(L, 0);
    return 1;
  }
  double hx = std::abs(b->scale[0]) * 0.5;
  double hy = std::abs(b->scale[1]) * 0.5;
  double hz = std::abs(b->scale[2]) * 0.5;
  bool inside = std::abs(pt.x - b->x) <= hx && std::abs(pt.y - b->y) <= hy && std::abs(pt.z - b->z) <= hz;
  lua_pushboolean(L, inside);
  return 1;
}

int l_entity_isInside(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  if (!b) {
    lua_pushboolean(L, 0);
    return 1;
  }
  Vec3 pt;
  bool hasPt = false;
  if (auto* plUd = static_cast<UdataPlayer*>(luaL_testudata(L, 2, MT_PLAYER))) {
    if (const auto* pl = rt->room()->getPlayer(plUd->uid)) {
      pt = {unitsToStuds(pl->x), unitsToStuds(pl->y), unitsToStuds(pl->z)};
      hasPt = true;
    }
  } else if (auto* otherEnt = checkEntity(L, 2)) {
    if (const auto* ob = rt->room()->getBlock(otherEnt->id)) {
      pt = {ob->x, ob->y, ob->z};
      hasPt = true;
    }
  } else if (readVec3Like(L, 2, pt)) {
    hasPt = isFiniteVec3(pt);
  }
  if (!hasPt) {
    lua_pushboolean(L, 0);
    return 1;
  }
  double hx = std::abs(b->scale[0]) * 0.5;
  double hy = std::abs(b->scale[1]) * 0.5;
  double hz = std::abs(b->scale[2]) * 0.5;
  bool inside = std::abs(pt.x - b->x) <= hx && std::abs(pt.y - b->y) <= hy && std::abs(pt.z - b->z) <= hz;
  lua_pushboolean(L, inside);
  return 1;
}

int l_entity_clone(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* orig = rt->room()->getBlock(e->id);
  if (!orig) { lua_pushnil(L); return 1; }
  BlockData copy = *orig;
  copy.id = generateShortId("clone");
  copy.rev = 0;
  if (auto* parentEnt = checkEntity(L, 2)) {
    copy.parentId = parentEnt->id;
  } else if (lua_isstring(L, 2)) {
    copy.parentId = lua_tostring(L, 2);
  }
  std::string newId = rt->room()->spawnBlock(copy);
  if (newId.empty()) { lua_pushnil(L); return 1; }
  rt->pushEntity(L, newId);
  return 1;
}

int l_entity_getChildren(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  lua_newtable(L);
  int idx = 1;
  for (const auto& [bid, b] : rt->room()->blocks()) {
    if (b.parentId == e->id) {
      rt->pushEntity(L, bid);
      lua_rawseti(L, -2, idx++);
    }
  }
  return 1;
}

int l_entity_getDescendants(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  lua_newtable(L);
  int idx = 1;
  std::vector<std::string> queue{e->id};
  std::unordered_set<std::string> visited{e->id};
  const auto& allBlocks = rt->room()->blocks();
  for (size_t qi = 0; qi < queue.size() && qi < 4096; ++qi) {
    const std::string& curId = queue[qi];
    for (const auto& [bid, b] : allBlocks) {
      if (b.parentId == curId && visited.insert(bid).second) {
        queue.push_back(bid);
        rt->pushEntity(L, bid);
        lua_rawseti(L, -2, idx++);
      }
    }
  }
  return 1;
}

int l_entity_findFirstChild(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  std::string target = luaL_checkstring(L, 2);
  bool recursive = lua_toboolean(L, 3) != 0;
  const auto& allBlocks = rt->room()->blocks();
  if (!recursive) {
    for (const auto& [bid, b] : allBlocks) {
      if (b.parentId == e->id && b.name == target) {
        rt->pushEntity(L, bid);
        return 1;
      }
    }
  } else {
    std::vector<std::string> queue{e->id};
    std::unordered_set<std::string> visited{e->id};
    for (size_t qi = 0; qi < queue.size() && qi < 4096; ++qi) {
      const std::string& curId = queue[qi];
      for (const auto& [bid, b] : allBlocks) {
        if (b.parentId == curId && visited.insert(bid).second) {
          if (b.name == target) {
            rt->pushEntity(L, bid);
            return 1;
          }
          queue.push_back(bid);
        }
      }
    }
  }
  lua_pushnil(L);
  return 1;
}

int l_entity_addTag(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  std::string tag = luaL_checkstring(L, 2);
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    if (std::find(b->tags.begin(), b->tags.end(), tag) == b->tags.end()) {
      b->tags.push_back(tag);
      rt->room()->broadcastBlockPatch(e->id, {{"tags", b->tags}});
    }
  }
  return 0;
}

int l_entity_removeTag(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  std::string tag = luaL_checkstring(L, 2);
  if (auto* b = rt->room()->getBlockMut(e->id)) {
    auto prevSz = b->tags.size();
    b->tags.erase(std::remove(b->tags.begin(), b->tags.end(), tag), b->tags.end());
    if (b->tags.size() != prevSz) {
      rt->room()->broadcastBlockPatch(e->id, {{"tags", b->tags}});
    }
  }
  return 0;
}

int l_entity_hasTag(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  std::string tag = luaL_checkstring(L, 2);
  const auto* b = rt->room()->getBlock(e->id);
  bool has = b && std::find(b->tags.begin(), b->tags.end(), tag) != b->tags.end();
  lua_pushboolean(L, has);
  return 1;
}

int l_entity_getTags(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  lua_newtable(L);
  if (b) {
    for (size_t i = 0; i < b->tags.size(); ++i) {
      lua_pushstring(L, b->tags[i].c_str());
      lua_rawseti(L, -2, static_cast<int>(i + 1));
    }
  }
  return 1;
}

int l_entity_playSound(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  if (!b) return 0;
  std::string sid = !b->soundUrl.empty() ? b->soundUrl : (b->extra.contains("soundId") && b->extra["soundId"].is_string() ? b->extra["soundId"].get<std::string>() : "");
  if (sid.empty()) return 0;
  nlohmann::json opts = nlohmann::json::object();
  opts["soundKey"] = b->id;
  if (b->extra.contains("volume") && b->extra["volume"].is_number()) opts["volume"] = b->extra["volume"];
  if (b->extra.contains("pitch") && b->extra["pitch"].is_number()) opts["pitch"] = b->extra["pitch"];
  if (b->extra.contains("looped") && b->extra["looped"].is_boolean()) opts["looped"] = b->extra["looped"];
  if (b->extra.contains("emitterSize") && b->extra["emitterSize"].is_number()) opts["emitterSize"] = b->extra["emitterSize"];
  if (!b->parentId.empty()) opts["parentId"] = b->parentId;
  rt->room()->emitSoundSync(sid, opts);
  return 0;
}

int l_entity_stopSound(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  rt->room()->stopSoundSync(e->id, false);
  return 0;
}

int l_entity_index(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  std::string k = luaL_checkstring(L, 2);
  std::string kl = toLower(k);
  const BlockData* b = rt->room()->getBlock(e->id);

  // Event & method bindings always work with BOTH . and :
  if (kl == "on" || kl == "connect") return pushBoundMethod(L, 1, l_entity_on);
  if (kl == "touched") {
    lua_newtable(L);
    lua_pushvalue(L, 1);
    lua_pushcclosure(L, l_entity_touchedConnect, 1);
    lua_pushvalue(L, -1);
    lua_setfield(L, -3, "Connect");
    lua_setfield(L, -2, "connect");
    return 1;
  }
  if (kl == "setposition" || kl == "setpos") return pushBoundMethod(L, 1, l_entity_setPosition);
  if (kl == "getposition" || kl == "getpos") return pushBoundMethod(L, 1, l_entity_getPosition);
  if (kl == "setrotation" || kl == "setrot") return pushBoundMethod(L, 1, l_entity_setRotation);
  if (kl == "getrotation" || kl == "getrot") return pushBoundMethod(L, 1, l_entity_getRotation);
  if (kl == "setsize" || kl == "setscale") return pushBoundMethod(L, 1, l_entity_setSize);
  if (kl == "getsize" || kl == "getscale") return pushBoundMethod(L, 1, l_entity_getSize);
  if (kl == "setcolor") return pushBoundMethod(L, 1, l_entity_setColor);
  if (kl == "getcolor") return pushBoundMethod(L, 1, l_entity_getColor);
  if (kl == "setmaterial") return pushBoundMethod(L, 1, l_entity_setMaterial);
  if (kl == "setanchored" || kl == "setpinned") return pushBoundMethod(L, 1, l_entity_setPinned);
  if (kl == "setsolid" || kl == "setcancollide") return pushBoundMethod(L, 1, l_entity_setSolid);
  if (kl == "setlight") return pushBoundMethod(L, 1, l_entity_setLight);
  if (kl == "move") return pushBoundMethod(L, 1, l_entity_move);
  if (kl == "rotate") return pushBoundMethod(L, 1, l_entity_rotate);
  if (kl == "destroy" || kl == "remove") return pushBoundMethod(L, 1, l_entity_destroy);
  if (kl == "applyimpulse") return pushBoundMethod(L, 1, l_entity_applyImpulse);
  if (kl == "setvelocity") return pushBoundMethod(L, 1, l_entity_setVelocity);
  if (kl == "settransparency") return pushBoundMethod(L, 1, l_entity_setTransparency);
  if (kl == "setvisible") return pushBoundMethod(L, 1, l_entity_setVisible);
  if (kl == "containspoint") return pushBoundMethod(L, 1, l_entity_containsPoint);
  if (kl == "isinside") return pushBoundMethod(L, 1, l_entity_isInside);
  if (kl == "clone") return pushBoundMethod(L, 1, l_entity_clone);
  if (kl == "getchildren") return pushBoundMethod(L, 1, l_entity_getChildren);
  if (kl == "getdescendants") return pushBoundMethod(L, 1, l_entity_getDescendants);
  if (kl == "find" || kl == "findfirstchild") return pushBoundMethod(L, 1, l_entity_findFirstChild);
  if (kl == "addtag") return pushBoundMethod(L, 1, l_entity_addTag);
  if (kl == "removetag") return pushBoundMethod(L, 1, l_entity_removeTag);
  if (kl == "hastag") return pushBoundMethod(L, 1, l_entity_hasTag);
  if (kl == "gettags") return pushBoundMethod(L, 1, l_entity_getTags);
  if (kl == "play") return pushBoundMethod(L, 1, l_entity_playSound);
  if (kl == "stop") return pushBoundMethod(L, 1, l_entity_stopSound);
  if (kl == "_isentity") { lua_pushboolean(L, 1); return 1; }

  if (!b) {
    lua_pushnil(L);
    return 1;
  }

  if (kl == "id" || kl == "_id") { lua_pushstring(L, b->id.c_str()); return 1; }
  if (kl == "name") { lua_pushstring(L, b->name.c_str()); return 1; }
  if (kl == "type" || kl == "classname") { lua_pushstring(L, b->className.empty() ? b->type.c_str() : b->className.c_str()); return 1; }
  if (kl == "shape") { lua_pushstring(L, b->shape.c_str()); return 1; }
  if (kl == "material") { lua_pushstring(L, b->material.c_str()); return 1; }
  if (kl == "position" || kl == "pos") { rt->pushVec3(L, b->x, b->y, b->z); return 1; }
  if (kl == "rotation" || kl == "rot") { rt->pushVec3(L, b->rotation[0], b->rotation[1], b->rotation[2]); return 1; }
  if (kl == "size" || kl == "scale") { rt->pushVec3(L, b->scale[0], b->scale[1], b->scale[2]); return 1; }
  if (kl == "velocity") {
    Vec3 v = rt->room()->physics().getBlockVelocityStuds(e->id);
    rt->pushVec3(L, v.x, v.y, v.z);
    return 1;
  }
  if (kl == "color") {
    double r, g, bl;
    hexToRgb(b->color, r, g, bl);
    rt->pushColor(L, r, g, bl);
    return 1;
  }
  if (kl == "pinned" || kl == "anchored" || kl == "pin") { lua_pushboolean(L, b->pinned); return 1; }
  if (kl == "solid" || kl == "cancollide") { lua_pushboolean(L, b->solid); return 1; }
  if (kl == "visible") { lua_pushboolean(L, b->visible); return 1; }
  if (kl == "transparency") { lua_pushnumber(L, b->transparency); return 1; }
  if (kl == "opacity") { lua_pushnumber(L, b->opacity); return 1; }
  if (kl == "source") { lua_pushstring(L, b->source.c_str()); return 1; }
  if (kl == "enabled") { lua_pushboolean(L, b->enabled); return 1; }
  if (kl == "action") { lua_pushstring(L, b->action.c_str()); return 1; }
  if (kl == "soundid" || kl == "soundurl") {
    std::string sid = !b->soundUrl.empty() ? b->soundUrl : (b->extra.contains("soundId") && b->extra["soundId"].is_string() ? b->extra["soundId"].get<std::string>() : "");
    lua_pushstring(L, sid.c_str());
    return 1;
  }
  if (kl == "parent") {
    if (!b->parentId.empty() && rt->room()->getBlock(b->parentId)) {
      rt->pushEntity(L, b->parentId);
    } else {
      lua_getglobal(L, "World");
    }
    return 1;
  }
  if (kl == "tags") {
    lua_newtable(L);
    for (size_t i = 0; i < b->tags.size(); ++i) {
      lua_pushstring(L, b->tags[i].c_str());
      lua_rawseti(L, -2, static_cast<int>(i + 1));
    }
    return 1;
  }

  // Dynamic lookup inside extra JSON
  if (b->extra.contains(k)) {
    rt->pushJsonToLua(L, b->extra[k]);
    return 1;
  }
  // Child shorthand access (Model.ChildPart)
  for (const auto& [cid, cb] : rt->room()->blocks()) {
    if (cb.parentId == b->id && cb.name == k) {
      rt->pushEntity(L, cid);
      return 1;
    }
  }
  lua_pushnil(L);
  return 1;
}

int l_entity_newindex(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  std::string k = luaL_checkstring(L, 2);
  std::string kl = toLower(k);
  BlockData* b = rt->room()->getBlockMut(e->id);
  if (!b) return 0;

  if (kl == "name") {
    b->name = luaL_checkstring(L, 3);
    rt->room()->broadcastBlockPatch(e->id, {{"name", b->name}});
  } else if (kl == "shape") {
    b->shape = luaL_checkstring(L, 3);
    rt->room()->physics().upsertBlock(*b);
    rt->room()->broadcastBlockPatch(e->id, {{"shape", b->shape}});
  } else if (kl == "material") {
    b->material = luaL_checkstring(L, 3);
    rt->room()->broadcastBlockPatch(e->id, {{"material", b->material}});
  } else if (kl == "position" || kl == "pos") {
    Vec3 p;
    if (readVec3Like(L, 3, p)) {
      b->x = p.x; b->y = p.y; b->z = p.z;
      rt->room()->syncEntityTransform(e->id);
    }
  } else if (kl == "rotation" || kl == "rot") {
    Vec3 r;
    if (readVec3Like(L, 3, r)) {
      b->rotation = {r.x, r.y, r.z};
      rt->room()->syncEntityTransform(e->id);
    }
  } else if (kl == "size" || kl == "scale") {
    Vec3 s;
    if (readVec3Like(L, 3, s)) {
      b->scale = {s.x, s.y, s.z};
      rt->room()->physics().setBlockScale(e->id, b->scale);
      rt->room()->broadcastBlockPatch(e->id, {{"scale", b->scale}});
    }
  } else if (kl == "velocity") {
    Vec3 v;
    if (readVec3Like(L, 3, v)) {
      if (b->pinned) {
        b->pinned = false;
        rt->room()->physics().setBlockPinned(e->id, false);
        rt->room()->broadcastBlockPatch(e->id, {{"pinned", false}, {"anchored", false}});
      }
      rt->room()->physics().setBlockVelocityStuds(e->id, v);
    }
  } else if (kl == "color") {
    b->color = readColorHex(L, 3);
    rt->room()->broadcastBlockPatch(e->id, {{"color", b->color}});
  } else if (kl == "pinned" || kl == "anchored" || kl == "pin") {
    b->pinned = lua_toboolean(L, 3) != 0;
    rt->room()->physics().setBlockPinned(e->id, b->pinned);
    rt->room()->broadcastBlockPatch(e->id, {{"pinned", b->pinned}, {"anchored", b->pinned}});
  } else if (kl == "solid" || kl == "cancollide") {
    b->solid = lua_toboolean(L, 3) != 0;
    rt->room()->physics().setBlockSolid(e->id, b->solid);
    rt->room()->broadcastBlockPatch(e->id, {{"solid", b->solid}});
  } else if (kl == "visible") {
    b->visible = lua_toboolean(L, 3) != 0;
    rt->room()->broadcastBlockPatch(e->id, {{"visible", b->visible}});
  } else if (kl == "transparency") {
    b->transparency = lua_tonumber(L, 3);
    b->opacity = 1.0 - std::clamp(b->transparency, 0.0, 1.0);
    rt->room()->broadcastBlockPatch(e->id, {{"transparency", b->transparency}, {"opacity", b->opacity}});
  } else if (kl == "opacity") {
    b->opacity = lua_tonumber(L, 3);
    b->transparency = 1.0 - std::clamp(b->opacity, 0.0, 1.0);
    rt->room()->broadcastBlockPatch(e->id, {{"opacity", b->opacity}, {"transparency", b->transparency}});
  } else if (kl == "action") {
    b->action = luaL_checkstring(L, 3);
    rt->room()->broadcastBlockPatch(e->id, {{"action", b->action}});
  } else if (kl == "damageamount" || kl == "damage") {
    b->damageAmount = lua_tonumber(L, 3);
    rt->room()->broadcastBlockPatch(e->id, {{"damageAmount", b->damageAmount}});
  } else if (kl == "healamount" || kl == "heal") {
    b->healAmount = lua_tonumber(L, 3);
    rt->room()->broadcastBlockPatch(e->id, {{"healAmount", b->healAmount}});
  } else if (kl == "speedamount" || kl == "speed") {
    b->speedAmount = lua_tonumber(L, 3);
    rt->room()->broadcastBlockPatch(e->id, {{"speedAmount", b->speedAmount}});
  } else if (kl == "enabled") {
    b->enabled = lua_toboolean(L, 3) != 0;
    rt->room()->broadcastBlockPatch(e->id, {{"enabled", b->enabled}});
  } else if (kl == "soundid" || kl == "soundurl") {
    std::string sid = luaL_optstring(L, 3, "");
    b->soundUrl = sid;
    b->extra["soundId"] = sid;
    rt->room()->broadcastBlockPatch(e->id, {{"soundId", sid}, {"soundUrl", sid}});
  } else if (kl == "parent") {
    if (auto* pe = checkEntity(L, 3)) {
      b->parentId = pe->id;
    } else if (auto* pp = checkPlayer(L, 3)) {
      b->parentId = pp->uid;
      if (toLower(b->type) == "forcefield") {
        rt->room()->setPlayerForceField(pp->uid, true, 0.0);
      }
    } else if (lua_isstring(L, 3)) {
      b->parentId = lua_tostring(L, 3);
    } else if (lua_isnil(L, 3)) {
      if (toLower(b->type) == "forcefield" && !b->parentId.empty() && rt->room()->getPlayer(b->parentId)) {
        rt->room()->setPlayerForceField(b->parentId, false, 0.0);
      }
      b->parentId.clear();
    }
    rt->room()->broadcastBlockPatch(e->id, {{"parentId", b->parentId}});
  } else {
    nlohmann::json v = rt->luaToJson(L, 3);
    b->extra[k] = v;
    rt->room()->broadcastBlockPatch(e->id, {{k, v}});
  }
  return 0;
}

int l_entity_eq(lua_State* L) {
  auto* a = checkEntity(L, 1);
  auto* b = checkEntity(L, 2);
  lua_pushboolean(L, a && b && std::string(a->id) == std::string(b->id));
  return 1;
}

int l_entity_tostring(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* e = static_cast<UdataEntity*>(luaL_checkudata(L, 1, MT_ENTITY));
  const auto* b = rt->room()->getBlock(e->id);
  lua_pushstring(L, b ? b->name.c_str() : e->id);
  return 1;
}

// ---------- Team Userdata ----------
UdataTeam* checkTeam(lua_State* L, int idx) {
  return static_cast<UdataTeam*>(luaL_testudata(L, idx, MT_TEAM));
}

// ---------- Player Userdata ----------
UdataPlayer* checkPlayer(lua_State* L, int idx) {
  return static_cast<UdataPlayer*>(luaL_testudata(L, idx, MT_PLAYER));
}

int l_player_setHealth(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->setPlayerHealth(p->uid, luaL_checknumber(L, 2));
  return 0;
}

int l_player_setMaxHealth(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->setPlayerMaxHealth(p->uid, luaL_checknumber(L, 2));
  return 0;
}

int l_player_takeDamage(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->damagePlayer(p->uid, luaL_checknumber(L, 2));
  return 0;
}

int l_player_heal(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  if (auto* pl = rt->room()->getPlayerMut(p->uid)) {
    rt->room()->setPlayerHealth(p->uid, std::min(pl->maxHealth, pl->health + luaL_checknumber(L, 2)));
  }
  return 0;
}

int l_player_kill(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->setPlayerHealth(p->uid, 0.0);
  return 0;
}

int l_player_setSpeed(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->setPlayerWalkSpeed(p->uid, luaL_checknumber(L, 2));
  return 0;
}

int l_player_setJumpPower(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->setPlayerJumpPower(p->uid, luaL_checknumber(L, 2));
  return 0;
}

int l_player_setScale(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->setPlayerScale(p->uid, luaL_checknumber(L, 2));
  return 0;
}

int l_player_teleport(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  Vec3 pos;
  if (!readVec3Like(L, 2, pos)) {
    pos = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 5), luaL_optnumber(L, 4, 0)};
  }
  rt->room()->teleportPlayerStuds(p->uid, pos);
  return 0;
}

int l_player_respawn(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->respawnPlayer(p->uid);
  return 0;
}

int l_player_sit(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->sitPlayer(p->uid);
  return 0;
}

int l_player_setCheckpoint(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  Vec3 pos{0.0, 3.5, 0.0};
  if (auto* ent = checkEntity(L, 2)) {
    if (const auto* b = rt->room()->getBlock(ent->id)) {
      pos = {b->x, b->y + (b->scale[1] * 0.5) + 3.0, b->z};
    }
  } else if (!readVec3Like(L, 2, pos)) {
    pos = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 3.5), luaL_optnumber(L, 4, 0)};
  }
  rt->room()->setPlayerCheckpoint(p->uid, pos);
  return 0;
}

int l_player_travelTo(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string mapId = toStringArg(L, 2);
  std::string spawnName = lua_isstring(L, 3) ? lua_tostring(L, 3) : "";
  rt->room()->travelPlayerTo(p->uid, mapId, spawnName);
  return 0;
}

int l_player_giveForceField(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  double durSec = luaL_optnumber(L, 2, 10.0);
  rt->room()->setPlayerForceField(p->uid, true, durSec);
  return 0;
}

int l_player_removeForceField(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->setPlayerForceField(p->uid, false, 0.0);
  return 0;
}

int l_player_setStat(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string stat = luaL_checkstring(L, 2);
  nlohmann::json val = rt->luaToJson(L, 3);
  rt->room()->setPlayerStat(p->uid, stat, val);
  return 0;
}

int l_player_addStat(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string stat = luaL_checkstring(L, 2);
  double delta = luaL_optnumber(L, 3, 1.0);
  if (auto* pl = rt->room()->getPlayerMut(p->uid)) {
    double cur = 0.0;
    auto it = pl->leaderstats.find(stat);
    if (it != pl->leaderstats.end() && it->second.is_number()) cur = it->second.get<double>();
    rt->room()->setPlayerStat(p->uid, stat, cur + delta);
  }
  return 0;
}

int l_player_getStat(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string stat = luaL_checkstring(L, 2);
  if (auto* pl = rt->room()->getPlayerMut(p->uid)) {
    auto it = pl->leaderstats.find(stat);
    if (it != pl->leaderstats.end()) {
      rt->pushJsonToLua(L, it->second);
      return 1;
    }
  }
  lua_pushnil(L);
  return 1;
}

int l_player_setTeam(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string tName;
  if (auto* tm = checkTeam(L, 2)) tName = tm->name;
  else if (lua_isstring(L, 2)) tName = lua_tostring(L, 2);
  else if (lua_istable(L, 2)) {
    lua_getfield(L, 2, "name");
    if (lua_isstring(L, -1)) tName = lua_tostring(L, -1);
    lua_pop(L, 1);
  }
  rt->room()->setPlayerTeam(p->uid, tName);
  return 0;
}

int l_player_giveTool(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string nameOrId = luaL_checkstring(L, 2);
  std::string grantedId = rt->room()->givePlayerTool(p->uid, nameOrId);
  if (!grantedId.empty()) rt->pushEntity(L, grantedId);
  else lua_pushnil(L);
  return 1;
}

int l_player_removeTool(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->removePlayerTool(p->uid, luaL_checkstring(L, 2));
  return 0;
}

int l_player_clearTools(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  rt->room()->clearPlayerTools(p->uid);
  return 0;
}

int l_player_kick(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string reason = luaL_optstring(L, 2, "Expulso pelo servidor.");
  rt->room()->kickPlayer(p->uid, reason);
  return 0;
}

int l_player_knockback(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  Vec3 imp;
  if (!readVec3Like(L, 2, imp)) {
    imp = {luaL_optnumber(L, 2, 0), luaL_optnumber(L, 3, 7), luaL_optnumber(L, 4, 0)};
  }
  rt->room()->knockbackPlayer(p->uid, imp);
  return 0;
}

int l_player_on(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string ev = toLower(luaL_checkstring(L, 2));
  luaL_checktype(L, 3, LUA_TFUNCTION);
  lua_pushvalue(L, 3);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->playerInstanceListeners_[p->uid][ev].push_back(ref);
  lua_pushboolean(L, 1);
  return 1;
}

int l_player_index(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string k = luaL_checkstring(L, 2);
  std::string kl = toLower(k);
  const auto* pl = rt->room()->getPlayer(p->uid);

  if (kl == "on" || kl == "connect") return pushBoundMethod(L, 1, l_player_on);
  if (kl == "sethealth") return pushBoundMethod(L, 1, l_player_setHealth);
  if (kl == "setmaxhealth") return pushBoundMethod(L, 1, l_player_setMaxHealth);
  if (kl == "takedamage") return pushBoundMethod(L, 1, l_player_takeDamage);
  if (kl == "heal") return pushBoundMethod(L, 1, l_player_heal);
  if (kl == "kill") return pushBoundMethod(L, 1, l_player_kill);
  if (kl == "setwalkspeed" || kl == "setspeed") return pushBoundMethod(L, 1, l_player_setSpeed);
  if (kl == "setjumppower") return pushBoundMethod(L, 1, l_player_setJumpPower);
  if (kl == "setscale") return pushBoundMethod(L, 1, l_player_setScale);
  if (kl == "teleport") return pushBoundMethod(L, 1, l_player_teleport);
  if (kl == "respawn") return pushBoundMethod(L, 1, l_player_respawn);
  if (kl == "sit") return pushBoundMethod(L, 1, l_player_sit);
  if (kl == "setcheckpoint") return pushBoundMethod(L, 1, l_player_setCheckpoint);
  if (kl == "travelto") return pushBoundMethod(L, 1, l_player_travelTo);
  if (kl == "giveforcefield" || kl == "addforcefield") return pushBoundMethod(L, 1, l_player_giveForceField);
  if (kl == "removeforcefield") return pushBoundMethod(L, 1, l_player_removeForceField);
  if (kl == "setstat") return pushBoundMethod(L, 1, l_player_setStat);
  if (kl == "addstat") return pushBoundMethod(L, 1, l_player_addStat);
  if (kl == "getstat") return pushBoundMethod(L, 1, l_player_getStat);
  if (kl == "setteam") return pushBoundMethod(L, 1, l_player_setTeam);
  if (kl == "givetool") return pushBoundMethod(L, 1, l_player_giveTool);
  if (kl == "removetool") return pushBoundMethod(L, 1, l_player_removeTool);
  if (kl == "cleartools") return pushBoundMethod(L, 1, l_player_clearTools);
  if (kl == "kick") return pushBoundMethod(L, 1, l_player_kick);
  if (kl == "knockback") return pushBoundMethod(L, 1, l_player_knockback);
  if (kl == "character" || kl == "humanoid") { lua_pushvalue(L, 1); return 1; }
  if (kl == "_isremoteplayer") { lua_pushboolean(L, 1); return 1; }

  if (!pl) { lua_pushnil(L); return 1; }

  if (kl == "uid" || kl == "userid" || kl == "id" || kl == "_id") { lua_pushstring(L, pl->uid.c_str()); return 1; }
  if (kl == "name" || kl == "displayname") { lua_pushstring(L, pl->displayName.c_str()); return 1; }
  if (kl == "position" || kl == "pos") { rt->pushVec3(L, unitsToStuds(pl->x), unitsToStuds(pl->y), unitsToStuds(pl->z)); return 1; }
  if (kl == "health") { lua_pushnumber(L, pl->health); return 1; }
  if (kl == "maxhealth") { lua_pushnumber(L, pl->maxHealth); return 1; }
  if (kl == "alive") { lua_pushboolean(L, pl->health > 0.0); return 1; }
  if (kl == "walkspeed" || kl == "speed") { lua_pushnumber(L, pl->walkSpeed); return 1; }
  if (kl == "jumppower") { lua_pushnumber(L, pl->jumpPower); return 1; }
  if (kl == "scale") { lua_pushnumber(L, pl->scale); return 1; }
  if (kl == "hasforcefield" || kl == "forcefield") { lua_pushboolean(L, pl->forceField || nowMs() < pl->forceFieldUntilMs); return 1; }
  if (kl == "neutral") { lua_pushboolean(L, pl->teamName.empty()); return 1; }
  if (kl == "team") {
    if (pl->teamName.empty()) { lua_pushnil(L); return 1; }
    rt->pushTeam(L, pl->teamName);
    return 1;
  }
  if (kl == "teamname") { lua_pushstring(L, pl->teamName.c_str()); return 1; }
  if (kl == "leaderstats") {
    lua_newtable(L);
    for (const auto& [sk, sv] : pl->leaderstats) {
      rt->pushJsonToLua(L, sv);
      lua_setfield(L, -2, sk.c_str());
    }
    return 1;
  }

  lua_pushnil(L);
  return 1;
}

int l_player_newindex(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  std::string kl = toLower(luaL_checkstring(L, 2));
  if (kl == "health") rt->room()->setPlayerHealth(p->uid, luaL_checknumber(L, 3));
  else if (kl == "maxhealth") rt->room()->setPlayerMaxHealth(p->uid, luaL_checknumber(L, 3));
  else if (kl == "walkspeed" || kl == "speed") rt->room()->setPlayerWalkSpeed(p->uid, luaL_checknumber(L, 3));
  else if (kl == "jumppower") rt->room()->setPlayerJumpPower(p->uid, luaL_checknumber(L, 3));
  else if (kl == "scale") rt->room()->setPlayerScale(p->uid, luaL_checknumber(L, 3));
  else if (kl == "neutral") {
    if (lua_toboolean(L, 3)) rt->room()->setPlayerTeam(p->uid, "");
  } else if (kl == "team") {
    if (auto* tm = checkTeam(L, 3)) rt->room()->setPlayerTeam(p->uid, tm->name);
    else if (lua_isstring(L, 3)) rt->room()->setPlayerTeam(p->uid, lua_tostring(L, 3));
    else if (lua_isnil(L, 3)) rt->room()->setPlayerTeam(p->uid, "");
  } else if (kl == "position" || kl == "pos") {
    Vec3 v;
    if (readVec3Like(L, 3, v)) rt->room()->teleportPlayerStuds(p->uid, v);
  }
  return 0;
}

int l_player_eq(lua_State* L) {
  auto* a = checkPlayer(L, 1);
  auto* b = checkPlayer(L, 2);
  lua_pushboolean(L, a && b && std::string(a->uid) == std::string(b->uid));
  return 1;
}

int l_player_tostring(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* p = static_cast<UdataPlayer*>(luaL_checkudata(L, 1, MT_PLAYER));
  const auto* pl = rt->room()->getPlayer(p->uid);
  lua_pushstring(L, pl ? pl->displayName.c_str() : p->uid);
  return 1;
}

// ---------- Team Userdata Methods ----------
int l_team_addPlayer(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  if (auto* p = checkPlayer(L, 2)) {
    rt->room()->setPlayerTeam(p->uid, t->name);
  }
  return 0;
}

int l_team_removePlayer(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  if (auto* p = checkPlayer(L, 2)) {
    const auto* pl = rt->room()->getPlayer(p->uid);
    if (pl && pl->teamName == t->name) {
      rt->room()->setPlayerTeam(p->uid, "");
    }
  }
  return 0;
}

int l_team_setScore(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  rt->room()->setTeamScore(t->name, luaL_optnumber(L, 2, 0.0));
  return 0;
}

int l_team_addScore(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  rt->room()->addTeamScore(t->name, luaL_optnumber(L, 2, 1.0));
  return 0;
}

int l_team_getScore(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  auto* tm = rt->room()->getTeamMut(t->name);
  lua_pushnumber(L, tm ? tm->score : 0.0);
  return 1;
}

int l_team_getPlayers(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  lua_newtable(L);
  int idx = 1;
  for (const auto& [uid, pl] : rt->room()->players()) {
    if (pl.teamName == t->name) {
      rt->pushPlayer(L, uid);
      lua_rawseti(L, -2, idx++);
    }
  }
  return 1;
}

int l_team_index(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  std::string kl = toLower(luaL_checkstring(L, 2));
  auto* tm = rt->room()->getTeamMut(t->name);
  if (kl == "name") { lua_pushstring(L, tm ? tm->name.c_str() : t->name); return 1; }
  if (kl == "color") { lua_pushstring(L, tm ? tm->color.c_str() : "#3b82f6"); return 1; }
  if (kl == "score") { lua_pushnumber(L, tm ? tm->score : 0.0); return 1; }
  if (kl == "addplayer") return pushBoundMethod(L, 1, l_team_addPlayer);
  if (kl == "removeplayer") return pushBoundMethod(L, 1, l_team_removePlayer);
  if (kl == "setscore") return pushBoundMethod(L, 1, l_team_setScore);
  if (kl == "addscore") return pushBoundMethod(L, 1, l_team_addScore);
  if (kl == "getscore") return pushBoundMethod(L, 1, l_team_getScore);
  if (kl == "getplayers") return pushBoundMethod(L, 1, l_team_getPlayers);
  lua_pushnil(L);
  return 1;
}

int l_team_newindex(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  std::string kl = toLower(luaL_checkstring(L, 2));
  if (kl == "score") {
    rt->room()->setTeamScore(t->name, luaL_optnumber(L, 3, 0.0));
  } else if (kl == "color") {
    if (auto* tm = rt->room()->getTeamMut(t->name)) {
      tm->color = readColorHex(L, 3);
      rt->room()->broadcastTeamsList();
    }
  }
  return 0;
}

int l_team_tostring(lua_State* L) {
  auto* t = static_cast<UdataTeam*>(luaL_checkudata(L, 1, MT_TEAM));
  lua_pushstring(L, t->name);
  return 1;
}

// ---------- Tween Handle Userdata ----------
int l_tween_play(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* tw = static_cast<UdataTween*>(luaL_checkudata(L, 1, MT_TWEEN));
  for (auto& item : rt->tweens_) {
    if (item.id == tw->id) {
      int64_t now = nowMs();
      if (!item.playing && item.pausedAtMs > 0) {
        item.startMs += (now - item.pausedAtMs);
      } else {
        item.startMs = now;
      }
      item.pausedAtMs = 0;
      item.playing = true;
      break;
    }
  }
  return 0;
}

int l_tween_pause(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* tw = static_cast<UdataTween*>(luaL_checkudata(L, 1, MT_TWEEN));
  for (auto& item : rt->tweens_) {
    if (item.id == tw->id && item.playing) {
      item.playing = false;
      item.pausedAtMs = nowMs();
      break;
    }
  }
  return 0;
}

int l_tween_cancel(lua_State* L) {
  auto* rt = getRuntime(L);
  auto* tw = static_cast<UdataTween*>(luaL_checkudata(L, 1, MT_TWEEN));
  for (auto& item : rt->tweens_) {
    if (item.id == tw->id) {
      item.cancelled = true;
      item.playing = false;
      break;
    }
  }
  return 0;
}

int l_tween_index(lua_State* L) {
  std::string kl = toLower(luaL_checkstring(L, 2));
  if (kl == "play" || kl == "start") return pushBoundMethod(L, 1, l_tween_play);
  if (kl == "pause") return pushBoundMethod(L, 1, l_tween_pause);
  if (kl == "cancel" || kl == "stop") return pushBoundMethod(L, 1, l_tween_cancel);
  lua_pushnil(L);
  return 1;
}

// ---------- Global APIs ----------
int l_printImpl(lua_State* L, const char* logType, const char* stdPrefix) {
  auto* rt = getRuntime(L);
  int n = lua_gettop(L);
  std::ostringstream oss;
  for (int i = 1; i <= n; ++i) {
    if (i > 1) oss << "\t";
    oss << toStringArg(L, i);
  }
  std::string text = oss.str();
  std::cout << stdPrefix << text << "\n";
  if (rt && rt->room()) {
    const std::string& sn = rt->currentScriptName();
    rt->room()->emitDevConsoleLog(text, logType, sn.empty() ? "ServerScript" : sn);
  }
  return 0;
}

int l_print(lua_State* L) { return l_printImpl(L, "output", "[Lua] "); }
int l_warn(lua_State* L) { return l_printImpl(L, "warning", "[Lua WARN] "); }

int l_world_find(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string name = luaL_checkstring(L, base);
  for (const auto& [bid, b] : rt->room()->blocks()) {
    if (b.name == name || b.id == name) {
      rt->pushEntity(L, bid);
      return 1;
    }
  }
  lua_pushnil(L);
  return 1;
}

int l_world_findAll(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string name = lua_isstring(L, base) ? lua_tostring(L, base) : "";
  lua_newtable(L);
  int idx = 1;
  for (const auto& [bid, b] : rt->room()->blocks()) {
    if (name.empty() || b.name == name) {
      rt->pushEntity(L, bid);
      lua_rawseti(L, -2, idx++);
    }
  }
  return 1;
}

int l_world_findByTag(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string tag = luaL_checkstring(L, base);
  lua_newtable(L);
  int idx = 1;
  for (const auto& [bid, b] : rt->room()->blocks()) {
    if (std::find(b.tags.begin(), b.tags.end(), tag) != b.tags.end()) {
      rt->pushEntity(L, bid);
      lua_rawseti(L, -2, idx++);
    }
  }
  return 1;
}

int l_world_findByType(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string tLow = toLower(luaL_checkstring(L, base));
  lua_newtable(L);
  int idx = 1;
  for (const auto& [bid, b] : rt->room()->blocks()) {
    if (toLower(b.type) == tLow || toLower(b.shape) == tLow || toLower(b.className) == tLow) {
      rt->pushEntity(L, bid);
      lua_rawseti(L, -2, idx++);
    }
  }
  return 1;
}

int l_world_spawn(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = (lua_istable(L, 1) && (lua_isstring(L, 2) || lua_istable(L, 2))) ? 2 : 1;
  BlockData b;
  b.id = generateShortId("spawned");
  std::string lowKind = "cube";

  if (lua_isstring(L, base)) {
    std::string shapeOrType = lua_tostring(L, base);
    lowKind = toLower(shapeOrType);
    if (lowKind == "script") { b.type = "Script"; }
    else if (lowKind == "folder") { b.type = "Folder"; }
    else if (lowKind == "model") { b.type = "Model"; }
    else if (lowKind == "tool") { b.type = "Tool"; }
    else if (lowKind == "sound") { b.type = "Sound"; }
    else if (lowKind == "light") { b.type = "Block"; b.shape = "cube"; b.scale = {0.5, 0.5, 0.5}; b.solid = false; b.transparency = 1.0; b.opacity = 0.0; b.extra["lightEnabled"] = true; b.extra["lightBrightness"] = 2.5; b.extra["lightRange"] = 20.0; }
    else if (lowKind == "zone") { b.type = "Block"; b.shape = "zone"; b.solid = false; b.pinned = true; b.transparency = 0.85; b.opacity = 0.15; b.extra["isZone"] = true; }
    else if (lowKind == "forcefield") { b.type = "ForceField"; b.solid = false; b.pinned = true; b.visible = true; }
    else if (lowKind == "seat" || lowKind == "chair") { b.type = "Block"; b.shape = lowKind; b.extra["isSeat"] = true; }
    else { b.type = "Block"; b.shape = lowKind; }
    base++;
  }

  nlohmann::json props = nlohmann::json::object();
  if (lua_istable(L, base)) {
    props = rt->luaToJson(L, base);
    if (props.is_object()) {
      if (props.contains("name") && props["name"].is_string()) b.name = props["name"].get<std::string>();
      if (props.contains("color") && props["color"].is_string()) b.color = props["color"].get<std::string>();
      else if (props.contains("color") && props["color"].is_object() && props["color"].contains("hex")) {
        b.color = props["color"]["hex"].get<std::string>();
      }
      if (props.contains("pinned") && props["pinned"].is_boolean()) b.pinned = props["pinned"].get<bool>();
      if (props.contains("anchored") && props["anchored"].is_boolean()) b.pinned = props["anchored"].get<bool>();
      if (props.contains("solid") && props["solid"].is_boolean()) b.solid = props["solid"].get<bool>();
      if (props.contains("canCollide") && props["canCollide"].is_boolean()) b.solid = props["canCollide"].get<bool>();
      if (props.contains("visible") && props["visible"].is_boolean()) b.visible = props["visible"].get<bool>();
      if (props.contains("material") && props["material"].is_string()) b.material = props["material"].get<std::string>();
      if (props.contains("transparency") && props["transparency"].is_number()) {
        b.transparency = props["transparency"].get<double>();
        b.opacity = 1.0 - std::clamp(b.transparency, 0.0, 1.0);
      }
      if (props.contains("source") && props["source"].is_string()) b.source = props["source"].get<std::string>();
      if (props.contains("shape") && props["shape"].is_string()) b.shape = props["shape"].get<std::string>();
      if (props.contains("parentId") && props["parentId"].is_string()) b.parentId = props["parentId"].get<std::string>();
      if (props.contains("parent") && props["parent"].is_object()) {
        if (props["parent"].contains("id") && props["parent"]["id"].is_string()) {
          b.parentId = props["parent"]["id"].get<std::string>();
        } else if (props["parent"].contains("uid") && props["parent"]["uid"].is_string()) {
          b.parentId = props["parent"]["uid"].get<std::string>();
        }
      }
      if (props.contains("action") && props["action"].is_string()) b.action = props["action"].get<std::string>();
      if (props.contains("damageAmount") && props["damageAmount"].is_number()) b.damageAmount = props["damageAmount"].get<double>();
      else if (props.contains("damage") && props["damage"].is_number()) b.damageAmount = props["damage"].get<double>();
      if (props.contains("healAmount") && props["healAmount"].is_number()) b.healAmount = props["healAmount"].get<double>();
      else if (props.contains("heal") && props["heal"].is_number()) b.healAmount = props["heal"].get<double>();
      if (props.contains("speedAmount") && props["speedAmount"].is_number()) b.speedAmount = props["speedAmount"].get<double>();
      else if (props.contains("speed") && props["speed"].is_number()) b.speedAmount = props["speed"].get<double>();

      if (props.contains("soundId") && props["soundId"].is_string()) b.soundUrl = props["soundId"].get<std::string>();
      else if (props.contains("url") && props["url"].is_string()) b.soundUrl = props["url"].get<std::string>();

      if (props.contains("position") && props["position"].is_object()) {
        b.x = props["position"].value("x", b.x);
        b.y = props["position"].value("y", b.y);
        b.z = props["position"].value("z", b.z);
      } else {
        b.x = props.value("x", b.x);
        b.y = props.value("y", b.y);
        b.z = props.value("z", b.z);
      }
      if (props.contains("rotation") && props["rotation"].is_object()) {
        b.rotation = {props["rotation"].value("x", 0.0), props["rotation"].value("y", 0.0), props["rotation"].value("z", 0.0)};
      } else if (props.contains("rotation") && props["rotation"].is_array() && props["rotation"].size() >= 3) {
        b.rotation = {props["rotation"][0].get<double>(), props["rotation"][1].get<double>(), props["rotation"][2].get<double>()};
      }
      if (props.contains("size") && props["size"].is_object()) {
        b.scale = {props["size"].value("x", 1.0), props["size"].value("y", 1.0), props["size"].value("z", 1.0)};
      } else if (props.contains("scale") && props["scale"].is_array() && props["scale"].size() >= 3) {
        b.scale = {props["scale"][0].get<double>(), props["scale"][1].get<double>(), props["scale"][2].get<double>()};
      }
      if (props.contains("tags") && props["tags"].is_array()) {
        for (const auto& t : props["tags"]) {
          if (t.is_string()) b.tags.push_back(t.get<std::string>());
        }
      }
      // Preserve light and extra fields
      for (auto it = props.begin(); it != props.end(); ++it) {
        b.extra[it.key()] = it.value();
      }
      if (props.contains("light") && props["light"].is_boolean()) {
        b.extra["lightEnabled"] = props["light"].get<bool>();
      }
      if (props.contains("lightColor") && props["lightColor"].is_object() && props["lightColor"].contains("hex")) {
        b.extra["lightColor"] = props["lightColor"]["hex"];
      }
    }
  }

  if (lowKind == "explosion") {
    double r = props.value("radius", 10.0);
    double pw = props.value("force", props.value("power", 50.0));
    rt->room()->explodeWorld({b.x, b.y, b.z}, r, pw);
    lua_pushnil(L);
    return 1;
  }

  if (lowKind == "forcefield" && !b.parentId.empty() && rt->room()->getPlayer(b.parentId)) {
    double dur = props.value("duration", 0.0);
    rt->room()->setPlayerForceField(b.parentId, true, dur);
  }

  std::string id = rt->room()->spawnBlock(b);
  if (id.empty()) {
    lua_pushnil(L);
    return 1;
  }
  if (lowKind == "sound" && !b.soundUrl.empty() && props.value("playing", false)) {
    nlohmann::json sopts = nlohmann::json::object();
    sopts["soundKey"] = id;
    if (props.contains("volume")) sopts["volume"] = props["volume"];
    if (props.contains("pitch")) sopts["pitch"] = props["pitch"];
    if (props.contains("looped")) sopts["looped"] = props["looped"];
    if (!b.parentId.empty()) sopts["parentId"] = b.parentId;
    rt->room()->emitSoundSync(b.soundUrl, sopts);
  }
  rt->pushEntity(L, id);
  return 1;
}

int l_world_explode(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  Vec3 pos;
  readVec3Like(L, base, pos);
  double radius = luaL_optnumber(L, base + 1, 10.0);
  double power = luaL_optnumber(L, base + 2, 50.0);
  rt->room()->explodeWorld(pos, radius, power);
  return 0;
}

int l_world_raycast(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  Vec3 orig, dir;
  readVec3Like(L, base, orig);
  readVec3Like(L, base + 1, dir);
  double dist = luaL_optnumber(L, base + 2, 500.0);
  std::vector<std::string> ignoreIds;
  if (lua_istable(L, base + 3)) {
    lua_getfield(L, base + 3, "ignore");
    if (lua_istable(L, -1)) {
      lua_Integer n = static_cast<lua_Integer>(lua_rawlen(L, -1));
      for (lua_Integer i = 1; i <= n; ++i) {
        lua_rawgeti(L, -1, i);
        if (auto* e = checkEntity(L, -1)) ignoreIds.emplace_back(e->id);
        else if (lua_isstring(L, -1)) ignoreIds.emplace_back(lua_tostring(L, -1));
        lua_pop(L, 1);
      }
    }
    lua_pop(L, 1);
  }
  RaycastHit hit = rt->room()->physics().raycast(orig, dir, dist, ignoreIds);
  if (!hit.hit) {
    lua_pushnil(L);
    return 1;
  }
  lua_newtable(L);
  rt->pushEntity(L, hit.blockId);
  lua_setfield(L, -2, "entity");
  rt->pushEntity(L, hit.blockId);
  lua_setfield(L, -2, "instance");
  rt->pushEntity(L, hit.blockId);
  lua_setfield(L, -2, "part");
  rt->pushVec3(L, hit.position.x, hit.position.y, hit.position.z);
  lua_setfield(L, -2, "position");
  rt->pushVec3(L, hit.normal.x, hit.normal.y, hit.normal.z);
  lua_setfield(L, -2, "normal");
  lua_pushnumber(L, hit.distance);
  lua_setfield(L, -2, "distance");
  return 1;
}

int l_world_boundsBox(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  Vec3 c, s;
  readVec3Like(L, base, c);
  readVec3Like(L, base + 1, s);
  auto ids = rt->room()->physics().getPartBoundsInBox(c, s);
  lua_newtable(L);
  for (size_t i = 0; i < ids.size(); ++i) {
    rt->pushEntity(L, ids[i]);
    lua_rawseti(L, -2, static_cast<int>(i + 1));
  }
  return 1;
}

int l_world_boundsRadius(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  Vec3 c;
  readVec3Like(L, base, c);
  double r = luaL_optnumber(L, base + 1, 10.0);
  auto ids = rt->room()->physics().getPartBoundsInRadius(c, r);
  lua_newtable(L);
  for (size_t i = 0; i < ids.size(); ++i) {
    rt->pushEntity(L, ids[i]);
    lua_rawseti(L, -2, static_cast<int>(i + 1));
  }
  return 1;
}

int l_world_on(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string ev = toLower(luaL_checkstring(L, base));
  luaL_checktype(L, base + 1, LUA_TFUNCTION);
  lua_pushvalue(L, base + 1);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->worldListeners_[ev].push_back(ref);
  lua_pushboolean(L, 1);
  return 1;
}

int l_world_emit(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string ev = luaL_checkstring(L, base);
  nlohmann::json arg = (!lua_isnoneornil(L, base + 1)) ? rt->luaToJson(L, base + 1) : nullptr;
  rt->fireWorldEvent(ev, arg);
  return 0;
}

int l_world_pause(lua_State* L) {
  getRuntime(L)->room()->setWorldTimeScale(0.0);
  return 0;
}

int l_world_resume(lua_State* L) {
  getRuntime(L)->room()->setWorldTimeScale(1.0);
  return 0;
}

int l_world_travelTo(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string mapId = toStringArg(L, base);
  std::string spawnName = lua_isstring(L, base + 1) ? lua_tostring(L, base + 1) : "";
  for (const auto& [uid, _] : rt->room()->players()) {
    rt->room()->travelPlayerTo(uid, mapId, spawnName);
  }
  return 0;
}

int l_world_index(lua_State* L) {
  auto* rt = getRuntime(L);
  std::string kl = toLower(luaL_checkstring(L, 2));
  if (kl == "timescale") {
    lua_pushnumber(L, rt->room()->worldTimeScale());
    return 1;
  }
  lua_rawget(L, 1);
  return 1;
}

int l_world_newindex(lua_State* L) {
  auto* rt = getRuntime(L);
  std::string kl = toLower(luaL_checkstring(L, 2));
  if (kl == "timescale") {
    rt->room()->setWorldTimeScale(luaL_optnumber(L, 3, 1.0));
    return 0;
  }
  lua_rawset(L, 1);
  return 0;
}

int l_players_getPlayers(lua_State* L) {
  auto* rt = getRuntime(L);
  lua_newtable(L);
  int idx = 1;
  for (const auto& [uid, _] : rt->room()->players()) {
    rt->pushPlayer(L, uid);
    lua_rawseti(L, -2, idx++);
  }
  return 1;
}

int l_players_find(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string target = luaL_checkstring(L, base);
  std::string tl = toLower(target);
  for (const auto& [uid, pl] : rt->room()->players()) {
    if (uid == target || toLower(pl.displayName) == tl) {
      rt->pushPlayer(L, uid);
      return 1;
    }
  }
  lua_pushnil(L);
  return 1;
}

int l_players_on(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string ev = toLower(luaL_checkstring(L, base));
  luaL_checktype(L, base + 1, LUA_TFUNCTION);
  lua_pushvalue(L, base + 1);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->playerListeners_[ev].push_back(ref);
  lua_pushboolean(L, 1);
  return 1;
}

int l_players_onAdded(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  luaL_checktype(L, base, LUA_TFUNCTION);
  lua_pushvalue(L, base);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->playerListeners_["playeradded"].push_back(ref);
  return 0;
}

int l_players_onRemoving(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  luaL_checktype(L, base, LUA_TFUNCTION);
  lua_pushvalue(L, base);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->playerListeners_["playerremoving"].push_back(ref);
  return 0;
}

int l_players_index(lua_State* L) {
  auto* rt = getRuntime(L);
  std::string kl = toLower(luaL_checkstring(L, 2));
  if (kl == "_local" || kl == "local") {
    std::string uid = rt->currentExecutingPlayerUid();
    if (!uid.empty() && rt->room()->getPlayer(uid)) {
      rt->pushPlayer(L, uid);
      return 1;
    }
    const auto& plist = rt->room()->players();
    if (!plist.empty()) {
      rt->pushPlayer(L, plist.begin()->first);
      return 1;
    }
    lua_pushnil(L);
    return 1;
  }
  lua_rawget(L, 1);
  return 1;
}

// ---------- Timers, wait & coroutines ----------
int l_wait(lua_State* L) {
  auto* rt = getRuntime(L);
  if (rt->timers_.size() >= 2048 || rt->activeThreads_.size() >= 1024) {
    return luaL_error(L, "Timer/coroutine limit exceeded (max 2048 timers)");
  }
  double sec = luaL_optnumber(L, 1, 0.03);
  if (!std::isfinite(sec)) sec = 0.03;
  if (lua_isfunction(L, 2)) {
    lua_pushvalue(L, 2);
    int ref = luaL_ref(L, LUA_REGISTRYINDEX);
    rt->registerRefMeta(ref);
    LuaTimer t;
    t.id = rt->nextTimerId_++;
    t.callbackRef = ref;
    t.intervalMs = static_cast<int64_t>(std::max(0.0, sec) * 1000.0);
    t.nextRunMs = nowMs() + t.intervalMs;
    t.repeat = false;
    t.scriptId = rt->currentScriptId();
    t.scriptName = rt->currentScriptName();
    rt->timers_[t.id] = t;
    lua_pushinteger(L, t.id);
    return 1;
  }

  int isMain = lua_pushthread(L);
  lua_pop(L, 1);
  if (!isMain) {
    int threadRef = LUA_NOREF;
    auto it = rt->activeThreads_.find(L);
    if (it != rt->activeThreads_.end()) {
      threadRef = it->second;
    } else {
      lua_pushthread(L);
      threadRef = luaL_ref(L, LUA_REGISTRYINDEX);
      rt->activeThreads_[L] = threadRef;
    }
    LuaTimer t;
    t.id = rt->nextTimerId_++;
    t.co = L;
    t.threadRef = threadRef;
    t.intervalMs = static_cast<int64_t>(std::max(0.016, sec) * 1000.0);
    t.nextRunMs = nowMs() + t.intervalMs;
    t.repeat = false;
    t.scriptId = rt->currentScriptId();
    t.scriptName = rt->currentScriptName();
    rt->timers_[t.id] = t;
    return lua_yield(L, 0);
  }
  return 0;
}

int l_delay(lua_State* L) {
  auto* rt = getRuntime(L);
  if (rt->timers_.size() >= 2048) {
    return luaL_error(L, "Timer limit exceeded (max 2048)");
  }
  double sec = luaL_optnumber(L, 1, 0.0);
  if (!std::isfinite(sec)) sec = 0.0;
  luaL_checktype(L, 2, LUA_TFUNCTION);
  lua_pushvalue(L, 2);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  LuaTimer t;
  t.id = rt->nextTimerId_++;
  t.callbackRef = ref;
  t.intervalMs = static_cast<int64_t>(std::max(0.0, sec) * 1000.0);
  t.nextRunMs = nowMs() + t.intervalMs;
  t.repeat = false;
  t.scriptId = rt->currentScriptId();
  t.scriptName = rt->currentScriptName();
  rt->timers_[t.id] = t;
  lua_pushinteger(L, t.id);
  return 1;
}

int l_setTimeout(lua_State* L) {
  auto* rt = getRuntime(L);
  if (rt->timers_.size() >= 2048) {
    return luaL_error(L, "Timer limit exceeded (max 2048)");
  }
  luaL_checktype(L, 1, LUA_TFUNCTION);
  double rawMs = luaL_optnumber(L, 2, 0.0);
  int64_t ms = static_cast<int64_t>(std::max(0.0, std::isfinite(rawMs) ? rawMs : 0.0));
  lua_pushvalue(L, 1);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  LuaTimer t;
  t.id = rt->nextTimerId_++;
  t.callbackRef = ref;
  t.intervalMs = ms;
  t.nextRunMs = nowMs() + ms;
  t.repeat = false;
  t.scriptId = rt->currentScriptId();
  t.scriptName = rt->currentScriptName();
  rt->timers_[t.id] = t;
  lua_pushinteger(L, t.id);
  return 1;
}

int l_setInterval(lua_State* L) {
  auto* rt = getRuntime(L);
  if (rt->timers_.size() >= 2048) {
    return luaL_error(L, "Timer limit exceeded (max 2048)");
  }
  luaL_checktype(L, 1, LUA_TFUNCTION);
  double rawMs = luaL_optnumber(L, 2, 100.0);
  int64_t ms = static_cast<int64_t>(std::max(16.0, std::isfinite(rawMs) ? rawMs : 100.0));
  lua_pushvalue(L, 1);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  LuaTimer t;
  t.id = rt->nextTimerId_++;
  t.callbackRef = ref;
  t.intervalMs = ms;
  t.nextRunMs = nowMs() + ms;
  t.repeat = true;
  t.scriptId = rt->currentScriptId();
  t.scriptName = rt->currentScriptName();
  rt->timers_[t.id] = t;
  lua_pushinteger(L, t.id);
  return 1;
}

int l_clearTimer(lua_State* L) {
  auto* rt = getRuntime(L);
  int id = static_cast<int>(luaL_checkinteger(L, 1));
  auto it = rt->timers_.find(id);
  if (it != rt->timers_.end()) it->second.cancelled = true;
  return 0;
}

int l_spawn(lua_State* L) {
  auto* rt = getRuntime(L);
  if (rt->timers_.size() >= 2048) {
    return luaL_error(L, "Timer limit exceeded (max 2048)");
  }
  luaL_checktype(L, 1, LUA_TFUNCTION);
  lua_pushvalue(L, 1);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  LuaTimer t;
  t.id = rt->nextTimerId_++;
  t.callbackRef = ref;
  t.intervalMs = 0;
  t.nextRunMs = nowMs();
  t.repeat = false;
  t.scriptId = rt->currentScriptId();
  t.scriptName = rt->currentScriptName();
  rt->timers_[t.id] = t;
  return 0;
}

// ---------- Network / Gui / Chat / Sound / Teams / Lighting / Sky / Camera ----------
int l_network_on(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string ch = luaL_checkstring(L, base);
  luaL_checktype(L, base + 1, LUA_TFUNCTION);
  lua_pushvalue(L, base + 1);
  int ref = luaL_ref(L, LUA_REGISTRYINDEX);
  rt->registerRefMeta(ref);
  rt->networkListeners_[ch].push_back(ref);
  return 0;
}

int l_network_toAll(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string ch = luaL_checkstring(L, base);
  nlohmann::json args = nlohmann::json::array();
  int top = lua_gettop(L);
  for (int i = base + 1; i <= top; ++i) args.push_back(rt->luaToJson(L, i));
  rt->room()->sendNetworkToAll(ch, args);
  return 0;
}

int l_network_toClient(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string targetUid;
  if (auto* p = checkPlayer(L, base)) targetUid = p->uid;
  else if (lua_isstring(L, base)) targetUid = lua_tostring(L, base);
  std::string ch = luaL_checkstring(L, base + 1);
  nlohmann::json args = nlohmann::json::array();
  int top = lua_gettop(L);
  for (int i = base + 2; i <= top; ++i) args.push_back(rt->luaToJson(L, i));
  if (!targetUid.empty()) rt->room()->sendNetworkToClient(targetUid, ch, args);
  return 0;
}

int l_gui_notify(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string a1 = luaL_optstring(L, base, "");
  if (lua_isstring(L, base + 1)) {
    std::string a2 = lua_tostring(L, base + 1);
    double dur = luaL_optnumber(L, base + 2, 4.0);
    rt->room()->emitGuiSyncAll("notify", {a1, a2, dur});
  } else {
    double dur = luaL_optnumber(L, base + 1, 4.0);
    rt->room()->emitGuiSyncAll("notify", {a1, dur});
  }
  return 0;
}

int l_gui_announce(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string txt = toStringArg(L, base);
  double dur = luaL_optnumber(L, base + 1, 4.0);
  rt->room()->emitGuiSyncAll("announce", {txt, dur});
  return 0;
}

int l_gui_hint(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string txt = toStringArg(L, base);
  double dur = luaL_optnumber(L, base + 1, 4.0);
  rt->room()->emitGuiSyncAll("hint", {txt, dur});
  return 0;
}

int l_gui_setText(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string sel = luaL_checkstring(L, base);
  std::string txt = toStringArg(L, base + 1);
  rt->room()->emitGuiSyncAll("setText", {sel, txt});
  return 0;
}

int l_gui_showHide(lua_State* L, const std::string& op) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string sel = luaL_checkstring(L, base);
  rt->room()->emitGuiSyncAll(op, {sel});
  return 0;
}

int l_gui_show(lua_State* L) { return l_gui_showHide(L, "show"); }
int l_gui_hide(lua_State* L) { return l_gui_showHide(L, "hide"); }
int l_gui_remove(lua_State* L) { return l_gui_showHide(L, "remove"); }

int l_gui_clearAll(lua_State* L) {
  getRuntime(L)->room()->emitGuiSyncAll("clearAll", nlohmann::json::array());
  return 0;
}

int l_gui_setImage(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string id = luaL_checkstring(L, base);
  std::string url = luaL_checkstring(L, base + 1);
  rt->room()->emitGuiSyncAll("setImage", {id, url});
  return 0;
}

int l_gui_setStyle(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string id = luaL_checkstring(L, base);
  std::string prop = luaL_checkstring(L, base + 1);
  nlohmann::json val = rt->luaToJson(L, base + 2);
  rt->room()->emitGuiSyncAll("setStyle", {id, prop, val});
  return 0;
}

int l_gui_setHtml(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string id = luaL_checkstring(L, base);
  std::string html = luaL_checkstring(L, base + 1);
  rt->room()->registerServerHtmlMount(id, html);
  return 0;
}

int l_gui_noop(lua_State*) { return 0; }

int l_gui_prompt(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string title = luaL_optstring(L, base, "Input");
  std::string placeholder = lua_isstring(L, base + 1) ? lua_tostring(L, base + 1) : "";
  rt->room()->emitGuiSyncAll("prompt", {title, placeholder});
  return 0;
}

int l_chat_send(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string msg = toStringArg(L, base);
  std::string col = lua_isstring(L, base + 1) ? lua_tostring(L, base + 1) : "#ffcc00";
  rt->room()->broadcastSystemChat(msg, col);
  return 0;
}

int l_sound_play(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string url = luaL_optstring(L, base, "");
  nlohmann::json opts = nlohmann::json::object();
  if (lua_istable(L, base + 1)) {
    opts = rt->luaToJson(L, base + 1);
  } else {
    if (lua_isnumber(L, base + 1)) opts["volume"] = lua_tonumber(L, base + 1);
    if (lua_isnumber(L, base + 2)) opts["pitch"] = lua_tonumber(L, base + 2);
    if (lua_isboolean(L, base + 3)) opts["looped"] = (lua_toboolean(L, base + 3) != 0);
  }
  rt->room()->emitSoundSync(url, opts);
  return 0;
}

int l_sound_stop(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string key = luaL_optstring(L, base, "");
  rt->room()->stopSoundSync(key, key.empty());
  return 0;
}

int l_sound_stopAll(lua_State* L) {
  getRuntime(L)->room()->stopSoundSync("", true);
  return 0;
}

int l_teams_create(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string name = luaL_checkstring(L, base);
  std::string col = lua_isnoneornil(L, base + 1) ? "#3b82f6" : readColorHex(L, base + 1);
  rt->room()->createTeam(name, col);
  rt->pushTeam(L, name);
  return 1;
}

int l_teams_find(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  std::string name = luaL_checkstring(L, base);
  if (rt->room()->getTeamMut(name)) {
    rt->pushTeam(L, name);
  } else {
    lua_pushnil(L);
  }
  return 1;
}

int l_teams_getTeams(lua_State* L) {
  auto* rt = getRuntime(L);
  lua_newtable(L);
  int idx = 1;
  for (const auto& tm : rt->room()->teams()) {
    rt->pushTeam(L, tm.name);
    lua_rawseti(L, -2, idx++);
  }
  return 1;
}

int l_debris_addItem(lua_State* L) {
  auto* rt = getRuntime(L);
  if (rt->debris_.size() >= 2048) {
    return luaL_error(L, "Debris queue limit exceeded (max 2048)");
  }
  int base = lua_istable(L, 1) ? 2 : 1;
  if (auto* e = checkEntity(L, base)) {
    double sec = luaL_optnumber(L, base + 1, 5.0);
    if (!std::isfinite(sec)) sec = 5.0;
    rt->debris_.push_back({e->id, nowMs() + static_cast<int64_t>(std::max(0.05, sec) * 1000.0)});
  }
  return 0;
}

int l_tween_create(lua_State* L) {
  auto* rt = getRuntime(L);
  if (rt->tweens_.size() >= 1024) {
    return luaL_error(L, "Active tween limit exceeded (max 1024)");
  }
  int base = lua_istable(L, 1) ? 2 : 1;
  auto* e = checkEntity(L, base);
  if (!e) { lua_pushnil(L); return 1; }
  double dur = luaL_optnumber(L, base + 1, 1.0);
  nlohmann::json props = rt->luaToJson(L, base + 2);
  std::string easing = lua_isstring(L, base + 3) ? toLower(lua_tostring(L, base + 3)) : "linear";
  const auto* blk = rt->room()->getBlock(e->id);
  if (!blk) { lua_pushnil(L); return 1; }

  ActiveTween tw;
  tw.id = rt->nextTweenId_++;
  tw.blockId = e->id;
  tw.startMs = nowMs();
  tw.durationMs = static_cast<int64_t>(std::max(0.05, dur) * 1000.0);
  tw.playing = true;
  tw.easing = easing;
  if (props.contains("position") && props["position"].is_object()) {
    tw.hasPos = true;
    tw.startPos = {blk->x, blk->y, blk->z};
    tw.targetPos = {props["position"].value("x", blk->x), props["position"].value("y", blk->y), props["position"].value("z", blk->z)};
  }
  if (props.contains("rotation") && props["rotation"].is_object()) {
    tw.hasRot = true;
    tw.startRot = {blk->rotation[0], blk->rotation[1], blk->rotation[2]};
    tw.targetRot = {props["rotation"].value("x", blk->rotation[0]), props["rotation"].value("y", blk->rotation[1]), props["rotation"].value("z", blk->rotation[2])};
  }
  if ((props.contains("size") && props["size"].is_object()) || (props.contains("scale") && props["scale"].is_object())) {
    const auto& sp = props.contains("size") ? props["size"] : props["scale"];
    tw.hasScale = true;
    tw.startScale = {blk->scale[0], blk->scale[1], blk->scale[2]};
    tw.targetScale = {sp.value("x", blk->scale[0]), sp.value("y", blk->scale[1]), sp.value("z", blk->scale[2])};
  }
  if (props.contains("transparency") && props["transparency"].is_number()) {
    tw.hasTransparency = true;
    tw.startTransparency = blk->transparency;
    tw.targetTransparency = props["transparency"].get<double>();
  }
  rt->tweens_.push_back(tw);

  auto* u = static_cast<UdataTween*>(lua_newuserdata(L, sizeof(UdataTween)));
  u->id = tw.id;
  luaL_getmetatable(L, MT_TWEEN);
  lua_setmetatable(L, -2);
  return 1;
}

int l_json_encode(lua_State* L) {
  auto* rt = getRuntime(L);
  lua_pushstring(L, rt->luaToJson(L, 1).dump().c_str());
  return 1;
}

int l_json_decode(lua_State* L) {
  auto* rt = getRuntime(L);
  std::string s = luaL_checkstring(L, 1);
  try {
    rt->pushJsonToLua(L, nlohmann::json::parse(s));
  } catch (...) {
    lua_pushnil(L);
  }
  return 1;
}

int l_lighting_set(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  if (lua_istable(L, base)) {
    rt->room()->updateLighting(rt->luaToJson(L, base));
  }
  return 0;
}

int l_lighting_setFog(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  nlohmann::json patch = nlohmann::json::object();
  if (lua_isboolean(L, base)) {
    patch["fogEnabled"] = (lua_toboolean(L, base) != 0);
  } else {
    patch["fogEnabled"] = true;
    patch["fogStart"] = luaL_optnumber(L, base, 80.0);
    patch["fogEnd"] = luaL_optnumber(L, base + 1, 500.0);
    if (!lua_isnoneornil(L, base + 2)) patch["fogColor"] = readColorHex(L, base + 2);
  }
  rt->room()->updateLighting(patch);
  return 0;
}

int l_lighting_index(lua_State* L) {
  auto* rt = getRuntime(L);
  std::string kl = toLower(luaL_checkstring(L, 2));
  const auto& lt = rt->room()->lighting();
  if (kl == "time" || kl == "timeofday") { lua_pushnumber(L, lt.timeOfDay); return 1; }
  if (kl == "brightness") { lua_pushnumber(L, lt.brightness); return 1; }
  if (kl == "ambient") { lua_pushstring(L, lt.ambient.c_str()); return 1; }
  if (kl == "skycolor") { lua_pushstring(L, lt.skyColor.c_str()); return 1; }
  if (kl == "fogcolor") { lua_pushstring(L, lt.fogColor.c_str()); return 1; }
  if (kl == "fogstart") { lua_pushnumber(L, lt.fogStart); return 1; }
  if (kl == "fogend") { lua_pushnumber(L, lt.fogEnd); return 1; }
  if (kl == "fogenabled") { lua_pushboolean(L, lt.fogEnabled); return 1; }
  lua_rawget(L, 1);
  return 1;
}

int l_lighting_newindex(lua_State* L) {
  auto* rt = getRuntime(L);
  std::string kl = toLower(luaL_checkstring(L, 2));
  if (kl == "time" || kl == "timeofday") rt->room()->updateLighting({{"timeOfDay", luaL_optnumber(L, 3, 14.0)}});
  else if (kl == "brightness") rt->room()->updateLighting({{"brightness", luaL_optnumber(L, 3, 1.0)}});
  else if (kl == "ambient") rt->room()->updateLighting({{"ambient", readColorHex(L, 3)}});
  else if (kl == "skycolor") rt->room()->updateLighting({{"skyColor", readColorHex(L, 3)}});
  else if (kl == "fogcolor") rt->room()->updateLighting({{"fogColor", readColorHex(L, 3)}});
  else if (kl == "fogstart") rt->room()->updateLighting({{"fogStart", luaL_optnumber(L, 3, 80.0)}});
  else if (kl == "fogend") rt->room()->updateLighting({{"fogEnd", luaL_optnumber(L, 3, 500.0)}});
  else if (kl == "fogenabled") rt->room()->updateLighting({{"fogEnabled", lua_toboolean(L, 3) != 0}});
  else lua_rawset(L, 1);
  return 0;
}

int l_sky_setSkybox(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  if (lua_istable(L, base)) {
    nlohmann::json tbl = rt->luaToJson(L, base);
    rt->room()->updateLighting({{"skybox", tbl}});
  } else if (lua_isstring(L, base)) {
    std::string tex = lua_tostring(L, base);
    nlohmann::json sb = {{"bk", tex}, {"dn", tex}, {"ft", tex}, {"lf", tex}, {"rt", tex}, {"up", tex}};
    rt->room()->updateLighting({{"skybox", sb}});
  }
  return 0;
}

int l_camera_shake(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  double intensity = luaL_optnumber(L, base, 1.0);
  double dur = luaL_optnumber(L, base + 1, 0.5);
  rt->room()->emitCameraFx({{"op", "shake"}, {"intensity", intensity}, {"duration", dur}});
  return 0;
}

int l_camera_setFov(lua_State* L) {
  auto* rt = getRuntime(L);
  int base = lua_istable(L, 1) ? 2 : 1;
  double fov = luaL_optnumber(L, base, 50.0);
  rt->room()->emitCameraFx({{"op", "fov"}, {"fov", fov}});
  return 0;
}

int l_camera_reset(lua_State* L) {
  getRuntime(L)->room()->emitCameraFx({{"op", "reset"}});
  return 0;
}

int l_input_isDown(lua_State* L) {
  lua_pushboolean(L, 0);
  return 1;
}

int l_input_getMousePos(lua_State* L) {
  getRuntime(L)->pushVec3(L, 0, 0, 0);
  return 1;
}

int l_input_getMouseHit(lua_State* L) {
  lua_pushnil(L);
  return 1;
}

int l_os_clock(lua_State* L) {
  lua_pushnumber(L, static_cast<double>(nowMs()) / 1000.0);
  return 1;
}

int l_os_time(lua_State* L) {
  lua_pushinteger(L, static_cast<lua_Integer>(std::time(nullptr)));
  return 1;
}

int l_os_difftime(lua_State* L) {
  double t2 = luaL_checknumber(L, 1);
  double t1 = luaL_optnumber(L, 2, 0.0);
  lua_pushnumber(L, t2 - t1);
  return 1;
}

} // namespace

LuaRuntime::LuaRuntime(Room* room) : room_(room) {
  initVM();
}

LuaRuntime::~LuaRuntime() {
  if (L_) {
    lua_close(L_);
    L_ = nullptr;
  }
}

void LuaRuntime::reset() {
  tweens_.clear();
  debris_.clear();
  timers_.clear();
  activeThreads_.clear();
  worldListeners_.clear();
  playerListeners_.clear();
  playerInstanceListeners_.clear();
  entityListeners_.clear();
  networkListeners_.clear();
  scriptStats_.clear();
  refScriptMeta_.clear();
  currentScriptName_.clear();
  currentScriptId_.clear();
  if (L_) {
    lua_close(L_);
    L_ = nullptr;
  }
  initVM();
}

void LuaRuntime::armWatchdog(int64_t budgetMs) {
  watchdogDeadlineMs_ = nowMs() + budgetMs;
}

void LuaRuntime::initVM() {
  allocState_.usedBytes = 0;
  L_ = lua_newstate(luaSandboxAlloc, &allocState_);
  luaL_requiref(L_, "_G", luaopen_base, 1); lua_pop(L_, 1);
  luaL_requiref(L_, LUA_TABLIBNAME, luaopen_table, 1); lua_pop(L_, 1);
  luaL_requiref(L_, LUA_STRLIBNAME, luaopen_string, 1); lua_pop(L_, 1);
  luaL_requiref(L_, LUA_MATHLIBNAME, luaopen_math, 1); lua_pop(L_, 1);
  luaL_requiref(L_, LUA_UTF8LIBNAME, luaopen_utf8, 1); lua_pop(L_, 1);
  luaL_requiref(L_, LUA_COLIBNAME, luaopen_coroutine, 1); lua_pop(L_, 1);

  // Strip code-loading / GC / bytecode-dump primitives to harden against RCE & VM escape
  for (const char* g : {"dofile", "loadfile", "load", "loadstring", "collectgarbage"}) {
    lua_pushnil(L_);
    lua_setglobal(L_, g);
  }
  lua_getglobal(L_, "string");
  if (lua_istable(L_, -1)) {
    lua_pushnil(L_);
    lua_setfield(L_, -2, "dump");
    lua_pushcfunction(L_, l_sandbox_string_rep);
    lua_setfield(L_, -2, "rep");
  }
  lua_pop(L_, 1);

  // Lock shared string metatable
  lua_pushliteral(L_, "");
  if (lua_getmetatable(L_, -1)) {
    lua_pushliteral(L_, "protected");
    lua_setfield(L_, -2, "__metatable");
    lua_pop(L_, 1);
  }
  lua_pop(L_, 1);

  lua_pushlightuserdata(L_, this);
  lua_setfield(L_, LUA_REGISTRYINDEX, "__brickla_rt");

  // Metatable Vec3
  luaL_newmetatable(L_, MT_VEC3);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_vec3_index); lua_setfield(L_, -2, "__index");
  lua_pushcfunction(L_, l_vec3_add); lua_setfield(L_, -2, "__add");
  lua_pushcfunction(L_, l_vec3_sub); lua_setfield(L_, -2, "__sub");
  lua_pushcfunction(L_, l_vec3_mul); lua_setfield(L_, -2, "__mul");
  lua_pushcfunction(L_, l_vec3_div); lua_setfield(L_, -2, "__div");
  lua_pushcfunction(L_, l_vec3_unm); lua_setfield(L_, -2, "__unm");
  lua_pushcfunction(L_, l_vec3_eq); lua_setfield(L_, -2, "__eq");
  lua_pushcfunction(L_, l_vec3_tostring); lua_setfield(L_, -2, "__tostring");
  lua_pop(L_, 1);

  // Metatable Color
  luaL_newmetatable(L_, MT_COLOR);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_color_index); lua_setfield(L_, -2, "__index");
  lua_pushcfunction(L_, l_color_eq); lua_setfield(L_, -2, "__eq");
  lua_pushcfunction(L_, l_color_tostring); lua_setfield(L_, -2, "__tostring");
  lua_pop(L_, 1);

  // Metatable Entity
  luaL_newmetatable(L_, MT_ENTITY);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_entity_index); lua_setfield(L_, -2, "__index");
  lua_pushcfunction(L_, l_entity_newindex); lua_setfield(L_, -2, "__newindex");
  lua_pushcfunction(L_, l_entity_eq); lua_setfield(L_, -2, "__eq");
  lua_pushcfunction(L_, l_entity_tostring); lua_setfield(L_, -2, "__tostring");
  lua_pop(L_, 1);

  // Metatable Player
  luaL_newmetatable(L_, MT_PLAYER);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_player_index); lua_setfield(L_, -2, "__index");
  lua_pushcfunction(L_, l_player_newindex); lua_setfield(L_, -2, "__newindex");
  lua_pushcfunction(L_, l_player_eq); lua_setfield(L_, -2, "__eq");
  lua_pushcfunction(L_, l_player_tostring); lua_setfield(L_, -2, "__tostring");
  lua_pop(L_, 1);

  // Metatable Team
  luaL_newmetatable(L_, MT_TEAM);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_team_index); lua_setfield(L_, -2, "__index");
  lua_pushcfunction(L_, l_team_newindex); lua_setfield(L_, -2, "__newindex");
  lua_pushcfunction(L_, l_team_tostring); lua_setfield(L_, -2, "__tostring");
  lua_pop(L_, 1);

  // Metatable Tween
  luaL_newmetatable(L_, MT_TWEEN);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_tween_index); lua_setfield(L_, -2, "__index");
  lua_pop(L_, 1);

  lua_sethook(L_, watchdogHook, LUA_MASKCOUNT, 10000);
  registerGlobals();
  runPrelude();
}

void LuaRuntime::registerGlobals() {
  lua_pushcfunction(L_, l_print); lua_setglobal(L_, "print");
  lua_pushcfunction(L_, l_warn); lua_setglobal(L_, "warn");

  lua_pushcfunction(L_, l_delay); lua_setglobal(L_, "delay");
  lua_pushcfunction(L_, l_wait); lua_setglobal(L_, "wait");
  lua_pushcfunction(L_, l_spawn); lua_setglobal(L_, "spawn");
  lua_pushcfunction(L_, l_setTimeout); lua_setglobal(L_, "setTimeout");
  lua_pushcfunction(L_, l_setInterval); lua_setglobal(L_, "setInterval");
  lua_pushcfunction(L_, l_clearTimer); lua_setglobal(L_, "clearTimeout");
  lua_pushcfunction(L_, l_clearTimer); lua_setglobal(L_, "clearInterval");

  // task library
  lua_newtable(L_);
  lua_pushcfunction(L_, l_wait); lua_setfield(L_, -2, "wait");
  lua_pushcfunction(L_, l_spawn); lua_setfield(L_, -2, "spawn");
  lua_pushcfunction(L_, l_spawn); lua_setfield(L_, -2, "defer");
  lua_pushcfunction(L_, l_delay); lua_setfield(L_, -2, "delay");
  lua_setglobal(L_, "task");

  // os (safe subset)
  lua_newtable(L_);
  lua_pushcfunction(L_, l_os_clock); lua_setfield(L_, -2, "clock");
  lua_pushcfunction(L_, l_os_time); lua_setfield(L_, -2, "time");
  lua_pushcfunction(L_, l_os_difftime); lua_setfield(L_, -2, "difftime");
  lua_setglobal(L_, "os");

  // Debug
  lua_newtable(L_);
  lua_pushcfunction(L_, l_print); lua_setfield(L_, -2, "log");
  lua_pushcfunction(L_, l_warn); lua_setfield(L_, -2, "warn");
  lua_setglobal(L_, "Debug");

  // vec3 callable table
  lua_newtable(L_);
  lua_newtable(L_);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, [](lua_State* L) -> int { lua_remove(L, 1); return l_vec3_new(L); });
  lua_setfield(L_, -2, "__call");
  lua_setmetatable(L_, -2);
  lua_setglobal(L_, "vec3");

  // color / Color
  lua_newtable(L_);
  lua_pushcfunction(L_, l_color_fromRGB); lua_setfield(L_, -2, "fromRGB");
  lua_pushcfunction(L_, l_color_new); lua_setfield(L_, -2, "fromHex");
  lua_pushcfunction(L_, l_color_random); lua_setfield(L_, -2, "random");
  lua_newtable(L_);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, [](lua_State* L) -> int { lua_remove(L, 1); return l_color_new(L); });
  lua_setfield(L_, -2, "__call");
  lua_setmetatable(L_, -2);
  lua_pushvalue(L_, -1); lua_setglobal(L_, "Color");
  lua_setglobal(L_, "color");

  // World / workspace / Workspace
  lua_newtable(L_);
  lua_pushcfunction(L_, l_world_find); lua_setfield(L_, -2, "find");
  lua_pushcfunction(L_, l_world_find); lua_setfield(L_, -2, "FindFirstChild");
  lua_pushcfunction(L_, l_world_findAll); lua_setfield(L_, -2, "findAll");
  lua_pushcfunction(L_, l_world_findAll); lua_setfield(L_, -2, "getAll");
  lua_pushcfunction(L_, l_world_findAll); lua_setfield(L_, -2, "getChildren");
  lua_pushcfunction(L_, l_world_findByTag); lua_setfield(L_, -2, "findByTag");
  lua_pushcfunction(L_, l_world_findByType); lua_setfield(L_, -2, "findByType");
  lua_pushcfunction(L_, l_world_spawn); lua_setfield(L_, -2, "spawn");
  lua_pushcfunction(L_, l_world_spawn); lua_setfield(L_, -2, "create");
  lua_pushcfunction(L_, l_world_explode); lua_setfield(L_, -2, "explode");
  lua_pushcfunction(L_, l_world_raycast); lua_setfield(L_, -2, "raycast");
  lua_pushcfunction(L_, l_world_boundsBox); lua_setfield(L_, -2, "getPartBoundsInBox");
  lua_pushcfunction(L_, l_world_boundsRadius); lua_setfield(L_, -2, "getPartBoundsInRadius");
  lua_pushcfunction(L_, l_world_on); lua_setfield(L_, -2, "on");
  lua_pushcfunction(L_, l_world_emit); lua_setfield(L_, -2, "emit");
  lua_pushcfunction(L_, l_world_pause); lua_setfield(L_, -2, "pause");
  lua_pushcfunction(L_, l_world_resume); lua_setfield(L_, -2, "resume");
  lua_pushcfunction(L_, l_world_travelTo); lua_setfield(L_, -2, "travelTo");
  lua_pushnumber(L_, 0.016666); lua_setfield(L_, -2, "dt");
  lua_newtable(L_);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_world_index); lua_setfield(L_, -2, "__index");
  lua_pushcfunction(L_, l_world_newindex); lua_setfield(L_, -2, "__newindex");
  lua_setmetatable(L_, -2);
  lua_pushvalue(L_, -1); lua_setglobal(L_, "workspace");
  lua_pushvalue(L_, -1); lua_setglobal(L_, "Workspace");
  lua_setglobal(L_, "World");

  // Players / Player (with metatable resolving ._local)
  lua_newtable(L_);
  lua_pushcfunction(L_, l_players_getPlayers); lua_setfield(L_, -2, "getPlayers");
  lua_pushcfunction(L_, l_players_find); lua_setfield(L_, -2, "find");
  lua_pushcfunction(L_, l_players_find); lua_setfield(L_, -2, "getPlayerByUid");
  lua_pushcfunction(L_, l_players_on); lua_setfield(L_, -2, "on");
  lua_pushcfunction(L_, l_players_onAdded); lua_setfield(L_, -2, "onPlayerAdded");
  lua_pushcfunction(L_, l_players_onRemoving); lua_setfield(L_, -2, "onPlayerRemoving");
  lua_newtable(L_);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_players_index); lua_setfield(L_, -2, "__index");
  lua_setmetatable(L_, -2);
  lua_pushvalue(L_, -1); lua_setglobal(L_, "Player");
  lua_setglobal(L_, "Players");

  // Network
  lua_newtable(L_);
  lua_pushcfunction(L_, l_network_on); lua_setfield(L_, -2, "on");
  lua_pushcfunction(L_, l_network_on); lua_setfield(L_, -2, "onServer");
  lua_pushcfunction(L_, l_network_toAll); lua_setfield(L_, -2, "toAll");
  lua_pushcfunction(L_, l_network_toAll); lua_setfield(L_, -2, "send");
  lua_pushcfunction(L_, l_network_toClient); lua_setfield(L_, -2, "toClient");
  lua_setglobal(L_, "Network");

  // Gui
  lua_newtable(L_);
  lua_pushcfunction(L_, l_gui_notify); lua_setfield(L_, -2, "notify");
  lua_pushcfunction(L_, l_gui_announce); lua_setfield(L_, -2, "announce");
  lua_pushcfunction(L_, l_gui_hint); lua_setfield(L_, -2, "hint");
  lua_pushcfunction(L_, l_gui_prompt); lua_setfield(L_, -2, "prompt");
  lua_pushcfunction(L_, l_gui_setText); lua_setfield(L_, -2, "setText");
  lua_pushcfunction(L_, l_gui_show); lua_setfield(L_, -2, "show");
  lua_pushcfunction(L_, l_gui_hide); lua_setfield(L_, -2, "hide");
  lua_pushcfunction(L_, l_gui_setImage); lua_setfield(L_, -2, "setImage");
  lua_pushcfunction(L_, l_gui_setStyle); lua_setfield(L_, -2, "setStyle");
  lua_pushcfunction(L_, l_gui_setHtml); lua_setfield(L_, -2, "setHtml");
  lua_pushcfunction(L_, l_gui_remove); lua_setfield(L_, -2, "remove");
  lua_pushcfunction(L_, l_gui_clearAll); lua_setfield(L_, -2, "clearAll");
  lua_pushcfunction(L_, l_gui_noop); lua_setfield(L_, -2, "onClick");
  lua_pushcfunction(L_, l_gui_noop); lua_setfield(L_, -2, "on");
  lua_pushcfunction(L_, l_gui_noop); lua_setfield(L_, -2, "pin");
  lua_setglobal(L_, "Gui");

  // Chat & say
  lua_newtable(L_);
  lua_pushcfunction(L_, l_chat_send); lua_setfield(L_, -2, "send");
  lua_pushcfunction(L_, l_chat_send); lua_setfield(L_, -2, "broadcast");
  lua_setglobal(L_, "Chat");
  lua_pushcfunction(L_, l_chat_send); lua_setglobal(L_, "say");

  // Sound, Teams, Lighting, Sky, Camera, Input, Debris, Tween, JSON
  lua_newtable(L_);
  lua_pushcfunction(L_, l_sound_play); lua_setfield(L_, -2, "play");
  lua_pushcfunction(L_, l_sound_stop); lua_setfield(L_, -2, "stop");
  lua_pushcfunction(L_, l_sound_stopAll); lua_setfield(L_, -2, "stopAll");
  lua_setglobal(L_, "Sound");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_teams_create); lua_setfield(L_, -2, "create");
  lua_pushcfunction(L_, l_teams_create); lua_setfield(L_, -2, "add");
  lua_pushcfunction(L_, l_teams_find); lua_setfield(L_, -2, "find");
  lua_pushcfunction(L_, l_teams_getTeams); lua_setfield(L_, -2, "getTeams");
  lua_setglobal(L_, "Teams");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_lighting_set); lua_setfield(L_, -2, "set");
  lua_pushcfunction(L_, l_lighting_setFog); lua_setfield(L_, -2, "setFog");
  lua_newtable(L_);
  lua_pushliteral(L_, "protected"); lua_setfield(L_, -2, "__metatable");
  lua_pushcfunction(L_, l_lighting_index); lua_setfield(L_, -2, "__index");
  lua_pushcfunction(L_, l_lighting_newindex); lua_setfield(L_, -2, "__newindex");
  lua_setmetatable(L_, -2);
  lua_setglobal(L_, "Lighting");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_sky_setSkybox); lua_setfield(L_, -2, "setSkybox");
  lua_setglobal(L_, "Sky");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_camera_shake); lua_setfield(L_, -2, "shake");
  lua_pushcfunction(L_, l_camera_setFov); lua_setfield(L_, -2, "setFov");
  lua_pushcfunction(L_, l_camera_reset); lua_setfield(L_, -2, "reset");
  lua_pushcfunction(L_, l_gui_noop); lua_setfield(L_, -2, "setType");
  lua_pushcfunction(L_, l_gui_noop); lua_setfield(L_, -2, "setPosition");
  lua_pushcfunction(L_, l_gui_noop); lua_setfield(L_, -2, "lookAt");
  lua_setglobal(L_, "Camera");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_gui_noop); lua_setfield(L_, -2, "on");
  lua_pushcfunction(L_, l_input_isDown); lua_setfield(L_, -2, "isKeyDown");
  lua_pushcfunction(L_, l_input_isDown); lua_setfield(L_, -2, "isMouseDown");
  lua_pushcfunction(L_, l_input_getMousePos); lua_setfield(L_, -2, "getMousePos");
  lua_pushcfunction(L_, l_input_getMouseHit); lua_setfield(L_, -2, "getMouseHit");
  lua_setglobal(L_, "Input");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_debris_addItem); lua_setfield(L_, -2, "add");
  lua_pushcfunction(L_, l_debris_addItem); lua_setfield(L_, -2, "addItem");
  lua_pushcfunction(L_, l_debris_addItem); lua_setfield(L_, -2, "AddItem");
  lua_setglobal(L_, "Debris");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_tween_create); lua_setfield(L_, -2, "create");
  lua_pushcfunction(L_, l_tween_create); lua_setfield(L_, -2, "to");
  lua_setglobal(L_, "Tween");

  lua_newtable(L_);
  lua_pushcfunction(L_, l_json_encode); lua_setfield(L_, -2, "encode");
  lua_pushcfunction(L_, l_json_decode); lua_setfield(L_, -2, "decode");
  lua_setglobal(L_, "JSON");

  // Instance.new
  lua_newtable(L_);
  lua_pushcfunction(L_, l_world_spawn); lua_setfield(L_, -2, "new");
  lua_setglobal(L_, "Instance");
}

void LuaRuntime::runPrelude() {
  const char* prelude = R"LUA(
    _G.unpack = _G.unpack or table.unpack
    math.clamp = function(n, lo, hi)
      if n < lo then return lo end
      if n > hi then return hi end
      return n
    end
    math.round = function(n)
      if n >= 0 then return math.floor(n + 0.5) end
      return -math.floor(-n + 0.5)
    end
    math.lerp = function(a, b, t) return a + (b - a) * t end
    math.sign = function(n) if n > 0 then return 1 elseif n < 0 then return -1 else return 0 end end
    table.find = table.find or function(t, v)
      if type(t) ~= "table" then return nil end
      for i, x in ipairs(t) do if x == v then return i end end
      return nil
    end
    table.clear = table.clear or function(t)
      if type(t) == "table" then for k in pairs(t) do t[k] = nil end end
    end
    table.clone = table.clone or function(t)
      if type(t) ~= "table" then return t end
      local r = {} for k, v in pairs(t) do r[k] = v end return r
    end
    string.split = string.split or function(str, sep)
      sep = sep or ","
      local res = {}
      local s = 1
      while true do
        local i, j = string.find(str, sep, s, true)
        if not i then res[#res + 1] = string.sub(str, s); break end
        res[#res + 1] = string.sub(str, s, i - 1)
        s = j + 1
      end
      return res
    end
  )LUA";
  armWatchdog(2500);
  if (luaL_loadbufferx(L_, prelude, std::strlen(prelude), "prelude", "t") == LUA_OK) {
    if (lua_pcall(L_, 0, 0, 0) != LUA_OK) {
      lua_pop(L_, 1);
    }
  } else {
    lua_pop(L_, 1);
  }
}

void LuaRuntime::pushVec3(lua_State* L, double x, double y, double z) {
  auto* u = static_cast<UdataVec3*>(lua_newuserdata(L, sizeof(UdataVec3)));
  u->x = x; u->y = y; u->z = z;
  luaL_getmetatable(L, MT_VEC3);
  lua_setmetatable(L, -2);
}

void LuaRuntime::pushColor(lua_State* L, double r, double g, double b) {
  auto* u = static_cast<UdataColor*>(lua_newuserdata(L, sizeof(UdataColor)));
  u->r = r; u->g = g; u->b = b;
  luaL_getmetatable(L, MT_COLOR);
  lua_setmetatable(L, -2);
}

void LuaRuntime::pushEntity(lua_State* L, const std::string& blockId) {
  auto* u = static_cast<UdataEntity*>(lua_newuserdata(L, sizeof(UdataEntity)));
  std::snprintf(u->id, sizeof(u->id), "%s", blockId.c_str());
  luaL_getmetatable(L, MT_ENTITY);
  lua_setmetatable(L, -2);
}

void LuaRuntime::pushPlayer(lua_State* L, const std::string& uid) {
  auto* u = static_cast<UdataPlayer*>(lua_newuserdata(L, sizeof(UdataPlayer)));
  std::snprintf(u->uid, sizeof(u->uid), "%s", uid.c_str());
  luaL_getmetatable(L, MT_PLAYER);
  lua_setmetatable(L, -2);
}

void LuaRuntime::pushTeam(lua_State* L, const std::string& teamName) {
  auto* u = static_cast<UdataTeam*>(lua_newuserdata(L, sizeof(UdataTeam)));
  std::snprintf(u->name, sizeof(u->name), "%s", teamName.c_str());
  luaL_getmetatable(L, MT_TEAM);
  lua_setmetatable(L, -2);
}

void LuaRuntime::pushJsonToLua(lua_State* L, const nlohmann::json& v, int depth) {
  if (depth > 20 || v.is_null()) { lua_pushnil(L); return; }
  if (v.is_boolean()) { lua_pushboolean(L, v.get<bool>()); return; }
  if (v.is_number_integer()) { lua_pushinteger(L, v.get<lua_Integer>()); return; }
  if (v.is_number()) { lua_pushnumber(L, v.get<double>()); return; }
  if (v.is_string()) { lua_pushstring(L, v.get<std::string>().c_str()); return; }
  if (v.is_array()) {
    lua_newtable(L);
    for (size_t i = 0; i < v.size(); ++i) {
      pushJsonToLua(L, v[i], depth + 1);
      lua_rawseti(L, -2, static_cast<int>(i + 1));
    }
    return;
  }
  if (v.is_object()) {
    if (v.contains("__brkType") && v["__brkType"].is_string()) {
      std::string t = v["__brkType"].get<std::string>();
      if (t == "vec3") {
        pushVec3(L, v.value("x", 0.0), v.value("y", 0.0), v.value("z", 0.0));
        return;
      }
      if (t == "color") {
        pushColor(L, v.value("r", 1.0), v.value("g", 1.0), v.value("b", 1.0));
        return;
      }
      if (t == "entity" && v.contains("id") && v["id"].is_string()) {
        pushEntity(L, v["id"].get<std::string>());
        return;
      }
      if (t == "player" && v.contains("uid") && v["uid"].is_string()) {
        pushPlayer(L, v["uid"].get<std::string>());
        return;
      }
    }
    lua_newtable(L);
    for (auto it = v.begin(); it != v.end(); ++it) {
      pushJsonToLua(L, it.value(), depth + 1);
      lua_setfield(L, -2, it.key().c_str());
    }
    return;
  }
  lua_pushnil(L);
}

nlohmann::json LuaRuntime::luaToJson(lua_State* L, int idx, int depth) {
  if (depth > 16) return nullptr;
  int absIdx = lua_absindex(L, idx);
  int t = lua_type(L, absIdx);
  if (t == LUA_TNIL || t == LUA_TNONE) return nullptr;
  if (t == LUA_TBOOLEAN) return static_cast<bool>(lua_toboolean(L, absIdx));
  if (t == LUA_TNUMBER) {
    if (lua_isinteger(L, absIdx)) return static_cast<int64_t>(lua_tointeger(L, absIdx));
    return lua_tonumber(L, absIdx);
  }
  if (t == LUA_TSTRING) return std::string(lua_tostring(L, absIdx));
  if (t == LUA_TUSERDATA) {
    if (auto* v = checkVec3(L, absIdx)) {
      return {{"__brkType", "vec3"}, {"x", v->x}, {"y", v->y}, {"z", v->z}};
    }
    if (auto* c = checkColor(L, absIdx)) {
      return {{"__brkType", "color"}, {"r", c->r}, {"g", c->g}, {"b", c->b}, {"hex", rgbToHex(c->r, c->g, c->b)}};
    }
    if (auto* e = checkEntity(L, absIdx)) {
      return {{"__brkType", "entity"}, {"id", std::string(e->id)}};
    }
    if (auto* p = checkPlayer(L, absIdx)) {
      return {{"__brkType", "player"}, {"uid", std::string(p->uid)}};
    }
    return nullptr;
  }
  if (t == LUA_TTABLE) {
    bool isArray = true;
    lua_Integer maxIdx = 0;
    lua_pushnil(L);
    while (lua_next(L, absIdx) != 0) {
      if (lua_type(L, -2) != LUA_TNUMBER || !lua_isinteger(L, -2)) {
        isArray = false;
      } else {
        lua_Integer ki = lua_tointeger(L, -2);
        if (ki < 1) isArray = false;
        if (ki > maxIdx) maxIdx = ki;
      }
      lua_pop(L, 1);
    }
    if (isArray && maxIdx > 0 && maxIdx <= 10000) {
      nlohmann::json arr = nlohmann::json::array();
      for (lua_Integer i = 1; i <= maxIdx; ++i) {
        lua_rawgeti(L, absIdx, i);
        arr.push_back(luaToJson(L, -1, depth + 1));
        lua_pop(L, 1);
      }
      return arr;
    }
    nlohmann::json obj = nlohmann::json::object();
    lua_pushnil(L);
    while (lua_next(L, absIdx) != 0) {
      if (lua_type(L, -2) == LUA_TSTRING || lua_type(L, -2) == LUA_TNUMBER) {
        std::string key = toStringArg(L, -2);
        obj[key] = luaToJson(L, -1, depth + 1);
      }
      lua_pop(L, 1);
    }
    return obj;
  }
  return nullptr;
}

std::pair<std::string, std::string> LuaRuntime::extractHtmlAndLua(const std::string& src) {
  std::istringstream iss(src);
  std::ostringstream htmlOut;
  std::ostringstream luaOut;
  std::string line;
  bool inCommentHtml = false;
  bool inAtHtmlBlock = false;
  while (std::getline(iss, line)) {
    std::string trimmed = line;
    trimmed.erase(trimmed.begin(), std::find_if(trimmed.begin(), trimmed.end(), [](unsigned char ch) { return !std::isspace(ch); }));
    if (trimmed.rfind("@HTML.end", 0) == 0) {
      inAtHtmlBlock = false;
      continue;
    }
    if (trimmed.rfind("@HTML.", 0) == 0 || trimmed == "@HTML") {
      inAtHtmlBlock = true;
      continue;
    }
    if (inAtHtmlBlock) {
      htmlOut << line << "\n";
      continue;
    }
    if (trimmed.rfind("--@HTML", 0) == 0 || trimmed.rfind("-- @HTML", 0) == 0) {
      size_t pos = trimmed.find("@HTML");
      std::string rest = trimmed.substr(pos + 5);
      if (!rest.empty()) htmlOut << rest << "\n";
      inCommentHtml = true;
      continue;
    }
    if (inCommentHtml) {
      if (trimmed.rfind("--[[", 0) == 0) continue;
      if (trimmed.rfind("]]", 0) == 0 || trimmed.rfind("--]]", 0) == 0) { inCommentHtml = false; continue; }
      if (trimmed.rfind("--", 0) == 0) {
        htmlOut << trimmed.substr(2) << "\n";
        continue;
      }
      inCommentHtml = false;
    }
    luaOut << line << "\n";
  }
  return {htmlOut.str(), luaOut.str()};
}

std::string LuaRuntime::preprocessLuaSource(const std::string& rawCode) {
  // Replace `.local` with `._local` outside quoted identifiers
  std::string out = rawCode;
  size_t pos = 0;
  while ((pos = out.find(".local", pos)) != std::string::npos) {
    size_t after = pos + 6;
    if (after >= out.size() || (!std::isalnum(static_cast<unsigned char>(out[after])) && out[after] != '_')) {
      out.replace(pos, 6, "._local");
      pos += 7;
    } else {
      pos += 6;
    }
  }
  return out;
}

std::unordered_set<std::string> LuaRuntime::getTouchBoundBlockIds() const {
  std::unordered_set<std::string> ids;
  for (const auto& [bid, evMap] : entityListeners_) {
    if (evMap.count("touch") > 0 || evMap.count("touched") > 0 ||
        evMap.count("enter") > 0 || evMap.count("leave") > 0) {
      ids.insert(bid);
    }
  }
  return ids;
}

namespace {
bool isTrimmedEmptyStr(const std::string& s) {
  for (unsigned char ch : s) {
    if (!std::isspace(ch)) return false;
  }
  return true;
}

int countSourceLines(const std::string& s) {
  if (isTrimmedEmptyStr(s)) return 0;
  int lines = 1;
  for (char ch : s) {
    if (ch == '\n') lines++;
  }
  return lines;
}
} // namespace

void LuaRuntime::registerRefMeta(int ref) {
  if (ref != LUA_NOREF && (!currentScriptId_.empty() || !currentScriptName_.empty())) {
    refScriptMeta_[ref] = {currentScriptId_, currentScriptName_};
  }
}

void LuaRuntime::recordScriptRun(const BlockData& scriptBlock, const std::string& src) {
  if (scriptBlock.id.empty() || scriptBlock.id == "devconsole_cmd") return;
  auto& st = scriptStats_[scriptBlock.id];
  st.id = scriptBlock.id;
  st.name = scriptBlock.name.empty() ? "Script" : scriptBlock.name;
  if (st.parentName.empty()) {
    if (!scriptBlock.parentId.empty() && room_) {
      if (const BlockData* pb = room_->getBlock(scriptBlock.parentId)) {
        st.parentName = pb->name.empty() ? scriptBlock.parentId : pb->name;
      } else {
        st.parentName = scriptBlock.parentId;
      }
    } else {
      st.parentName = "Workspace";
    }
  }
  bool emptySrc = isTrimmedEmptyStr(src);
  st.isEmpty = emptySrc;
  st.lineCount = countSourceLines(src);
  st.hasServerSource = !emptySrc;
  st.scope = "server";
  st.runs += 1;
  st.lastRunAt = nowMs();
  st.lastError.clear();
}

void LuaRuntime::recordScriptError(const std::string& scriptId, const std::string& scriptName, const std::string& errMsg) {
  if (scriptId.empty() || scriptId == "devconsole_cmd") return;
  auto& st = scriptStats_[scriptId];
  if (st.id.empty()) st.id = scriptId;
  if (st.name.empty()) st.name = scriptName.empty() ? "Script" : scriptName;
  st.scope = "server";
  st.errors += 1;
  st.lastError = errMsg;
  st.lastRunAt = nowMs();
  if (room_ && room_->isWorldInitialized()) {
    room_->broadcastScriptStats(false);
  }
}

nlohmann::json LuaRuntime::scriptStatsToJson() const {
  nlohmann::json arr = nlohmann::json::array();
  for (const auto& [_, st] : scriptStats_) {
    arr.push_back({
        {"id", st.id},
        {"name", st.name},
        {"parentName", st.parentName},
        {"runs", st.runs},
        {"errors", st.errors},
        {"lastRunAt", st.lastRunAt},
        {"lastError", st.lastError},
        {"isEmpty", st.isEmpty},
        {"lineCount", st.lineCount},
        {"hasServerSource", st.hasServerSource},
        {"scope", st.scope}});
  }
  return arr;
}

void LuaRuntime::startAllScripts(const std::vector<BlockData>& blocks) {
  std::unordered_map<std::string, std::string> namesById;
  namesById.reserve(blocks.size());
  for (const auto& blk : blocks) {
    namesById[blk.id] = blk.name.empty() ? blk.id : blk.name;
  }

  for (const auto& b : blocks) {
    if ((b.type == "Script" || !b.source.empty()) && classifyScriptScope(b, blocks) == "server") {
      auto& st = scriptStats_[b.id];
      st.id = b.id;
      st.name = b.name.empty() ? "Script" : b.name;
      if (!b.parentId.empty()) {
        auto nit = namesById.find(b.parentId);
        st.parentName = (nit != namesById.end()) ? nit->second : b.parentId;
      } else {
        st.parentName = "Workspace";
      }
      bool emptySrc = isTrimmedEmptyStr(b.source);
      st.isEmpty = emptySrc;
      st.lineCount = countSourceLines(b.source);
      st.hasServerSource = !emptySrc;
      st.scope = "server";

      if (b.enabled && !emptySrc) {
        executeScript(b);
      }
    }
  }
}

void LuaRuntime::resumeThread(lua_State* co, int threadRef, int nargs, const std::string& scriptName, const std::string& scriptId) {
  std::string prevScriptName = currentScriptName_;
  std::string prevScriptId = currentScriptId_;
  currentScriptName_ = scriptName;
  currentScriptId_ = scriptId;
  armWatchdog(2500);
#if LUA_VERSION_NUM >= 504
  int nres = 0;
  int status = lua_resume(co, L_, nargs, &nres);
#else
  int status = lua_resume(co, L_, nargs);
#endif
  currentScriptName_ = prevScriptName;
  currentScriptId_ = prevScriptId;

  if (status == LUA_YIELD) {
    return;
  }
  if (status != LUA_OK) {
    const char* err = lua_tostring(co, -1);
    std::string errMsg = err ? err : "unknown";
    std::cerr << "[Lua Error in " << scriptName << "] " << errMsg << "\n";
    if (room_) room_->emitDevConsoleLog(errMsg, "error", scriptName);
    recordScriptError(scriptId, scriptName, errMsg);
  }
  activeThreads_.erase(co);
  if (threadRef != LUA_NOREF) {
    luaL_unref(L_, LUA_REGISTRYINDEX, threadRef);
  }
}

bool LuaRuntime::executeScript(const BlockData& scriptBlock, const std::string& overrideSource) {
  if (!L_) return false;
  std::string src = overrideSource.empty() ? scriptBlock.source : overrideSource;
  if (isTrimmedEmptyStr(src)) return true;

  recordScriptRun(scriptBlock, src);

  auto [html, luaBody] = extractHtmlAndLua(src);
  if (!html.empty()) {
    room_->registerServerHtmlMount(scriptBlock.id, html);
  }

  if (activeThreads_.size() >= 1024) {
    std::string errMsg = "Limite máximo de threads Lua atingido (1024).";
    if (room_) room_->emitDevConsoleLog(errMsg, "error", scriptBlock.name);
    recordScriptError(scriptBlock.id, scriptBlock.name, errMsg);
    return false;
  }

  std::string code = preprocessLuaSource(luaBody.empty() ? src : luaBody);
  if (!code.empty() && static_cast<unsigned char>(code[0]) == 0x1B) {
    std::string errMsg = "Bytecode binário Lua bloqueado pela sandbox.";
    if (room_) room_->emitDevConsoleLog(errMsg, "error", scriptBlock.name);
    recordScriptError(scriptBlock.id, scriptBlock.name, errMsg);
    return false;
  }

  // Expose `entity` (parent block or self), `tool`, and `script`
  std::string ownerId = (!scriptBlock.parentId.empty() && room_->getBlock(scriptBlock.parentId))
                            ? scriptBlock.parentId
                            : scriptBlock.id;

  lua_State* co = lua_newthread(L_);
  lua_sethook(co, watchdogHook, LUA_MASKCOUNT, 10000);
  int threadRef = luaL_ref(L_, LUA_REGISTRYINDEX); // pops co from L_ stack
  // Strictly enforce text-only chunk loading ("t") to prevent binary bytecode RCE
  int status = luaL_loadbufferx(co, code.c_str(), code.size(), scriptBlock.name.c_str(), "t");
  if (status != LUA_OK) {
    const char* err = lua_tostring(co, -1);
    std::string errMsg = err ? err : "syntax error";
    std::cerr << "[Lua Compile Error in " << scriptBlock.name << "] " << errMsg << "\n";
    if (room_) room_->emitDevConsoleLog(errMsg, "error", scriptBlock.name);
    recordScriptError(scriptBlock.id, scriptBlock.name, errMsg);
    luaL_unref(L_, LUA_REGISTRYINDEX, threadRef);
    return false;
  }

  // Isolate per-script _ENV (including CommandBar) inheriting from _G so scripts never overwrite each other's `entity`
  lua_newtable(co); // scriptEnv
  pushEntity(co, ownerId);
  lua_setfield(co, -2, "entity");
  pushEntity(co, ownerId);
  lua_setfield(co, -2, "tool");
  pushEntity(co, scriptBlock.id);
  lua_setfield(co, -2, "script");
  lua_newtable(co); // mt
  lua_pushliteral(co, "protected");
  lua_setfield(co, -2, "__metatable");
  lua_pushglobaltable(co);
  lua_setfield(co, -2, "__index");
  lua_setmetatable(co, -2);
  lua_setupvalue(co, -2, 1); // binds _ENV on loaded chunk (pops scriptEnv)

  activeThreads_[co] = threadRef;
  resumeThread(co, threadRef, 0, scriptBlock.name, scriptBlock.id);
  return true;
}

bool LuaRuntime::callRefSafe(int fnRef, int nargs, int nresults) {
  if (!L_ || fnRef == LUA_NOREF) {
    if (nargs > 0 && L_) lua_pop(L_, nargs);
    return false;
  }
  std::string effId = currentScriptId_;
  std::string effName = currentScriptName_;
  if (auto mIt = refScriptMeta_.find(fnRef); mIt != refScriptMeta_.end()) {
    if (!mIt->second.first.empty()) effId = mIt->second.first;
    if (!mIt->second.second.empty()) effName = mIt->second.second;
  }
  if (effName.empty()) effName = "ServerCallback";

  lua_rawgeti(L_, LUA_REGISTRYINDEX, fnRef);
  if (nargs > 0) lua_insert(L_, -(nargs + 1));

  if (nresults == 0) {
    lua_State* co = lua_newthread(L_);
    lua_sethook(co, watchdogHook, LUA_MASKCOUNT, 10000);
    int threadRef = luaL_ref(L_, LUA_REGISTRYINDEX);
    lua_xmove(L_, co, nargs + 1);
    activeThreads_[co] = threadRef;
    resumeThread(co, threadRef, nargs, effName, effId);
    return true;
  }

  std::string prevScriptId = currentScriptId_;
  std::string prevScriptName = currentScriptName_;
  currentScriptId_ = effId;
  currentScriptName_ = effName;
  armWatchdog(2500);
  int status = lua_pcall(L_, nargs, nresults, 0);
  currentScriptId_ = prevScriptId;
  currentScriptName_ = prevScriptName;
  if (status != LUA_OK) {
    const char* err = lua_tostring(L_, -1);
    std::string errMsg = err ? err : "unknown";
    std::cerr << "[Lua Callback Error] " << errMsg << "\n";
    if (room_) {
      room_->emitDevConsoleLog(errMsg, "error", effName);
    }
    recordScriptError(effId, effName, errMsg);
    lua_pop(L_, 1);
    return false;
  }
  return true;
}

void LuaRuntime::tick(double dt) {
  if (!L_) return;
  // Set World.dt cleanly via rawset
  lua_getglobal(L_, "World");
  lua_pushstring(L_, "dt");
  lua_pushnumber(L_, dt);
  lua_rawset(L_, -3);
  lua_pop(L_, 1);

  int64_t tNow = nowMs();

  // Process timers & yielding coroutines
  std::vector<int> dueIds;
  for (const auto& [id, tm] : timers_) {
    if (!tm.cancelled && tNow >= tm.nextRunMs) dueIds.push_back(id);
  }
  for (int id : dueIds) {
    auto it = timers_.find(id);
    if (it == timers_.end() || it->second.cancelled) continue;
    LuaTimer tm = it->second;
    if (tm.repeat) {
      it->second.nextRunMs = tNow + tm.intervalMs;
    } else {
      timers_.erase(it);
    }

    if (tm.co != nullptr) {
      std::string sName = !tm.scriptName.empty() ? tm.scriptName : (currentScriptName_.empty() ? "Coroutine" : currentScriptName_);
      resumeThread(tm.co, tm.threadRef, 0, sName, tm.scriptId);
    } else {
      callRefSafe(tm.callbackRef, 0, 0);
      if (!tm.repeat && tm.callbackRef != LUA_NOREF) {
        refScriptMeta_.erase(tm.callbackRef);
        luaL_unref(L_, LUA_REGISTRYINDEX, tm.callbackRef);
      }
    }
  }
  for (auto it = timers_.begin(); it != timers_.end();) {
    if (it->second.cancelled) {
      if (it->second.callbackRef != LUA_NOREF) {
        refScriptMeta_.erase(it->second.callbackRef);
        luaL_unref(L_, LUA_REGISTRYINDEX, it->second.callbackRef);
      }
      it = timers_.erase(it);
    } else {
      ++it;
    }
  }

  // Process Tweens
  for (auto it = tweens_.begin(); it != tweens_.end();) {
    if (it->cancelled) {
      it = tweens_.erase(it);
      continue;
    }
    if (!it->playing) {
      ++it;
      continue;
    }
    double alpha = std::clamp(static_cast<double>(tNow - it->startMs) / static_cast<double>(it->durationMs), 0.0, 1.0);
    if (auto* b = room_->getBlockMut(it->blockId)) {
      if (it->hasPos) {
        b->x = it->startPos.x + (it->targetPos.x - it->startPos.x) * alpha;
        b->y = it->startPos.y + (it->targetPos.y - it->startPos.y) * alpha;
        b->z = it->startPos.z + (it->targetPos.z - it->startPos.z) * alpha;
        room_->syncEntityTransform(it->blockId);
      }
      if (it->hasRot) {
        b->rotation = {
            it->startRot.x + (it->targetRot.x - it->startRot.x) * alpha,
            it->startRot.y + (it->targetRot.y - it->startRot.y) * alpha,
            it->startRot.z + (it->targetRot.z - it->startRot.z) * alpha};
        room_->syncEntityTransform(it->blockId);
      }
      if (it->hasScale) {
        b->scale = {
            it->startScale.x + (it->targetScale.x - it->startScale.x) * alpha,
            it->startScale.y + (it->targetScale.y - it->startScale.y) * alpha,
            it->startScale.z + (it->targetScale.z - it->startScale.z) * alpha};
        room_->physics().setBlockScale(it->blockId, b->scale);
        room_->broadcastBlockPatch(it->blockId, {{"scale", b->scale}});
      }
      if (it->hasTransparency) {
        b->transparency = it->startTransparency + (it->targetTransparency - it->startTransparency) * alpha;
        b->opacity = 1.0 - std::clamp(b->transparency, 0.0, 1.0);
        room_->broadcastBlockPatch(it->blockId, {{"transparency", b->transparency}, {"opacity", b->opacity}});
      }
    }
    if (alpha >= 1.0) it = tweens_.erase(it);
    else ++it;
  }

  // Process Debris
  for (auto it = debris_.begin(); it != debris_.end();) {
    if (tNow >= it->expireAtMs) {
      room_->destroyBlock(it->blockId);
      it = debris_.erase(it);
    } else {
      ++it;
    }
  }

  // World:on("update" / "heartbeat")
  if (dt > 0.0) {
    for (const auto& ev : {"update", "heartbeat"}) {
      auto it = worldListeners_.find(ev);
      if (it != worldListeners_.end()) {
        std::vector<int> refs = it->second;
        for (int ref : refs) {
          lua_pushnumber(L_, dt);
          callRefSafe(ref, 1, 0);
        }
      }
    }

    // Entity:on("update") - snapshot refs first so inserting new listeners cannot invalidate iterators
    std::vector<int> entityUpdateRefs;
    for (const auto& [bid, evMap] : entityListeners_) {
      auto uIt = evMap.find("update");
      if (uIt != evMap.end()) {
        entityUpdateRefs.insert(entityUpdateRefs.end(), uIt->second.begin(), uIt->second.end());
      }
    }
    for (int ref : entityUpdateRefs) {
      lua_pushnumber(L_, dt);
      callRefSafe(ref, 1, 0);
    }
  }
}

void LuaRuntime::fireWorldEvent(const std::string& eventName, const nlohmann::json& arg) {
  auto it = worldListeners_.find(toLower(eventName));
  if (it == worldListeners_.end()) return;
  std::vector<int> refs = it->second;
  for (int ref : refs) {
    if (!arg.is_null()) {
      pushJsonToLua(L_, arg);
      callRefSafe(ref, 1, 0);
    } else {
      callRefSafe(ref, 0, 0);
    }
  }
}

void LuaRuntime::firePlayerEvent(const std::string& eventName, const std::string& uid) {
  std::string low = toLower(eventName);
  std::string prevUid = currentExecutingPlayerUid_;
  currentExecutingPlayerUid_ = uid;
  auto fireMap = [&](std::unordered_map<std::string, std::vector<int>>& m) {
    auto it = m.find(low);
    if (it == m.end()) return;
    std::vector<int> refs = it->second;
    for (int ref : refs) {
      pushPlayer(L_, uid);
      callRefSafe(ref, 1, 0);
    }
  };
  fireMap(playerListeners_);
  fireMap(worldListeners_);
  currentExecutingPlayerUid_ = prevUid;
}

void LuaRuntime::firePlayerInstanceEvent(
    const std::string& uid,
    const std::string& eventName,
    const nlohmann::json& arg,
    const std::string& blockArgId) {
  auto pIt = playerInstanceListeners_.find(uid);
  if (pIt == playerInstanceListeners_.end()) return;
  auto eIt = pIt->second.find(toLower(eventName));
  if (eIt == pIt->second.end()) return;

  std::string prevUid = currentExecutingPlayerUid_;
  currentExecutingPlayerUid_ = uid;
  std::vector<int> refs = eIt->second;
  for (int ref : refs) {
    int nargs = 0;
    if (!blockArgId.empty()) {
      pushEntity(L_, blockArgId);
      nargs++;
    } else if (!arg.is_null()) {
      pushJsonToLua(L_, arg);
      nargs++;
    }
    callRefSafe(ref, nargs, 0);
  }
  currentExecutingPlayerUid_ = prevUid;
}

void LuaRuntime::fireEntityEvent(const std::string& blockId, const std::string& eventName, const std::string& playerUid, const Vec3* hitPt) {
  std::string low = toLower(eventName);
  std::vector<std::string> targetIds;
  std::unordered_set<std::string> visited;
  std::string curId = blockId;
  for (int depth = 0; depth < 8 && !curId.empty(); ++depth) {
    if (!visited.insert(curId).second) break;
    targetIds.push_back(curId);
    if (!room_) break;
    const BlockData* b = room_->getBlock(curId);
    if (!b || b->parentId.empty()) break;
    curId = b->parentId;
  }

  std::vector<int> refs;
  for (const auto& tid : targetIds) {
    auto eIt = entityListeners_.find(tid);
    if (eIt == entityListeners_.end()) continue;
    if (auto lIt = eIt->second.find(low); lIt != eIt->second.end()) {
      refs.insert(refs.end(), lIt->second.begin(), lIt->second.end());
    }
    if (low == "touch") {
      if (auto lIt2 = eIt->second.find("touched"); lIt2 != eIt->second.end()) {
        refs.insert(refs.end(), lIt2->second.begin(), lIt2->second.end());
      }
    }
  }
  if (refs.empty()) return;

  std::string prevUid = currentExecutingPlayerUid_;
  if (!playerUid.empty()) currentExecutingPlayerUid_ = playerUid;

  for (int ref : refs) {
    int nargs = 0;
    if (!playerUid.empty()) { pushPlayer(L_, playerUid); nargs++; }
    if (hitPt) { pushVec3(L_, hitPt->x, hitPt->y, hitPt->z); nargs++; }
    callRefSafe(ref, nargs, 0);
  }
  currentExecutingPlayerUid_ = prevUid;
}

void LuaRuntime::fireChatEvent(const std::string& senderName, const std::string& text, const std::string& senderUid) {
  auto it = worldListeners_.find("chat");
  if (it == worldListeners_.end()) return;
  std::string prevUid = currentExecutingPlayerUid_;
  if (!senderUid.empty()) currentExecutingPlayerUid_ = senderUid;
  std::vector<int> refs = it->second;
  for (int ref : refs) {
    lua_pushstring(L_, senderName.c_str());
    lua_pushstring(L_, text.c_str());
    if (!senderUid.empty()) pushPlayer(L_, senderUid);
    else lua_pushnil(L_);
    callRefSafe(ref, 3, 0);
  }
  currentExecutingPlayerUid_ = prevUid;
}

void LuaRuntime::fireNetworkEvent(const std::string& channel, const std::string& senderUid, const std::vector<nlohmann::json>& args) {
  auto it = networkListeners_.find(channel);
  if (it == networkListeners_.end()) return;
  std::string prevUid = currentExecutingPlayerUid_;
  if (!senderUid.empty()) currentExecutingPlayerUid_ = senderUid;
  std::vector<int> refs = it->second;
  for (int ref : refs) {
    pushPlayer(L_, senderUid);
    int nargs = 1;
    for (const auto& a : args) {
      pushJsonToLua(L_, a);
      nargs++;
    }
    callRefSafe(ref, nargs, 0);
  }
  currentExecutingPlayerUid_ = prevUid;
}

} // namespace brickla
