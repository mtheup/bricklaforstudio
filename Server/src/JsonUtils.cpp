#include "JsonUtils.hpp"
#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <random>
#include <unordered_map>

namespace brickla {

int64_t nowMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::steady_clock::now().time_since_epoch())
      .count();
}

static int64_t wallClockMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

std::string generateShortId(const std::string& prefix) {
  static thread_local std::mt19937_64 rng(
      static_cast<uint64_t>(wallClockMs()) ^ 0x9e3779b97f4a7c15ULL);
  static const char chars[] = "abcdefghijklmnopqrstuvwxyz0123456789";
  std::string out = prefix + "_" + std::to_string(wallClockMs()) + "_";
  for (int i = 0; i < 6; ++i) {
    out.push_back(chars[rng() % (sizeof(chars) - 1)]);
  }
  return out;
}

static std::string toLowerCopy(const std::string& s) {
  std::string r = s;
  std::transform(r.begin(), r.end(), r.begin(),
                 [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return r;
}

static std::string jsonStr(const nlohmann::json& j, const char* key, const std::string& def = "") {
  if (!j.is_object() || !j.contains(key)) return def;
  const auto& v = j[key];
  if (v.is_string()) return v.get<std::string>();
  if (v.is_number_integer()) return std::to_string(v.get<int64_t>());
  if (v.is_number_float()) return std::to_string(v.get<double>());
  return def;
}

static double asNum(const nlohmann::json& v, double def = 0.0) {
  if (v.is_number()) return v.get<double>();
  if (v.is_boolean()) return v.get<bool>() ? 1.0 : 0.0;
  if (v.is_string()) {
    try { return std::stod(v.get<std::string>()); } catch (...) { return def; }
  }
  return def;
}

static double jsonNum(const nlohmann::json& j, const char* key, double def = 0.0) {
  if (!j.is_object() || !j.contains(key)) return def;
  return asNum(j[key], def);
}

static bool jsonBool(const nlohmann::json& j, const char* key, bool def = false) {
  if (!j.is_object() || !j.contains(key)) return def;
  const auto& v = j[key];
  if (v.is_boolean()) return v.get<bool>();
  if (v.is_number()) return v.get<double>() != 0.0;
  if (v.is_string()) {
    std::string s = toLowerCopy(v.get<std::string>());
    if (s == "true" || s == "1") return true;
    if (s == "false" || s == "0") return false;
  }
  return def;
}

BlockData blockFromJson(const nlohmann::json& j) {
  BlockData b;
  if (!j.is_object()) return b;

  b.id = jsonStr(j, "id", "");
  if (b.id.empty()) b.id = generateShortId("blk");
  b.name = jsonStr(j, "name", "Part");
  b.type = jsonStr(j, "type", "Block");
  b.className = jsonStr(j, "className", "");
  b.shape = jsonStr(j, "shape", "cube");
  b.x = jsonNum(j, "x", 0.0);
  b.y = jsonNum(j, "y", 1.0);
  b.z = jsonNum(j, "z", 0.0);

  if (j.contains("scale") && j["scale"].is_array() && j["scale"].size() >= 3) {
    b.scale = {asNum(j["scale"][0], 1.0), asNum(j["scale"][1], 1.0), asNum(j["scale"][2], 1.0)};
  }
  if (j.contains("rotation") && j["rotation"].is_array() && j["rotation"].size() >= 3) {
    b.rotation = {asNum(j["rotation"][0], 0.0), asNum(j["rotation"][1], 0.0), asNum(j["rotation"][2], 0.0)};
  }

  b.color = jsonStr(j, "color", "#888888");
  if (j.contains("pinned") && !j["pinned"].is_null()) b.pinned = jsonBool(j, "pinned", true);
  else if (j.contains("anchored") && !j["anchored"].is_null()) b.pinned = jsonBool(j, "anchored", true);
  else if (j.contains("pin") && !j["pin"].is_null()) b.pinned = jsonBool(j, "pin", true);

  if (j.contains("solid") && !j["solid"].is_null()) b.solid = jsonBool(j, "solid", true);
  else if (j.contains("canCollide") && !j["canCollide"].is_null()) b.solid = jsonBool(j, "canCollide", true);

  if (j.contains("visible") && !j["visible"].is_null()) b.visible = jsonBool(j, "visible", true);
  if (j.contains("locked") && !j["locked"].is_null()) b.locked = jsonBool(j, "locked", false);
  if (j.contains("transparency") && !j["transparency"].is_null()) b.transparency = jsonNum(j, "transparency", 0.0);
  if (j.contains("opacity") && !j["opacity"].is_null()) b.opacity = jsonNum(j, "opacity", 1.0);
  if (j.contains("friction") && !j["friction"].is_null()) b.friction = jsonNum(j, "friction", 0.3);
  if (j.contains("restitution") && !j["restitution"].is_null()) b.restitution = jsonNum(j, "restitution", 0.0);
  if (j.contains("mass") && !j["mass"].is_null()) b.mass = jsonNum(j, "mass", 0.0);
  if (j.contains("material") && j["material"].is_string()) b.material = j["material"].get<std::string>();
  if (j.contains("parentId") && j["parentId"].is_string()) b.parentId = j["parentId"].get<std::string>();
  if (j.contains("source") && j["source"].is_string()) b.source = j["source"].get<std::string>();
  if (j.contains("enabled") && !j["enabled"].is_null()) b.enabled = jsonBool(j, "enabled", true);
  if (j.contains("action") && j["action"].is_string()) b.action = j["action"].get<std::string>();
  if (j.contains("damageAmount") && !j["damageAmount"].is_null()) b.damageAmount = jsonNum(j, "damageAmount", 20.0);
  if (j.contains("healAmount") && !j["healAmount"].is_null()) b.healAmount = jsonNum(j, "healAmount", 20.0);
  if (j.contains("speedAmount") && !j["speedAmount"].is_null()) b.speedAmount = jsonNum(j, "speedAmount", 40.0);
  if (j.contains("interactRadius") && !j["interactRadius"].is_null()) b.interactRadius = jsonNum(j, "interactRadius", 12.0);
  if (j.contains("canBeDropped") && !j["canBeDropped"].is_null()) b.canBeDropped = jsonBool(j, "canBeDropped", true);
  if (j.contains("toolPreset") && j["toolPreset"].is_string()) b.toolPreset = j["toolPreset"].get<std::string>();
  else if (j.contains("preset") && j["preset"].is_string()) b.toolPreset = j["preset"].get<std::string>();
  if (j.contains("soundUrl") && j["soundUrl"].is_string()) b.soundUrl = j["soundUrl"].get<std::string>();

  if (j.contains("teleportTarget") && j["teleportTarget"].is_array() && j["teleportTarget"].size() >= 3) {
    b.teleportTarget = std::array<double, 3>{
        asNum(j["teleportTarget"][0], 0.0),
        asNum(j["teleportTarget"][1], 0.0),
        asNum(j["teleportTarget"][2], 0.0)};
  }
  if (j.contains("tags") && j["tags"].is_array()) {
    for (const auto& t : j["tags"]) {
      if (t.is_string()) b.tags.push_back(t.get<std::string>());
    }
  }

  // Keep any remaining fields so custom props replicate cleanly
  b.extra = j;
  return b;
}

nlohmann::json blockToJson(const BlockData& b) {
  nlohmann::json j = b.extra.is_object() ? b.extra : nlohmann::json::object();
  j["id"] = b.id;
  j["name"] = b.name;
  j["type"] = b.type;
  if (!b.className.empty()) j["className"] = b.className;
  j["shape"] = b.shape;
  j["x"] = b.x;
  j["y"] = b.y;
  j["z"] = b.z;
  j["scale"] = {b.scale[0], b.scale[1], b.scale[2]};
  j["rotation"] = {b.rotation[0], b.rotation[1], b.rotation[2]};
  j["color"] = b.color;
  j["pinned"] = b.pinned;
  j["anchored"] = b.pinned;
  j["solid"] = b.solid;
  j["visible"] = b.visible;
  j["locked"] = b.locked;
  j["transparency"] = b.transparency;
  j["opacity"] = b.opacity;
  j["material"] = b.material;
  if (!b.parentId.empty()) j["parentId"] = b.parentId;
  else j.erase("parentId");
  if (!b.source.empty()) j["source"] = b.source;
  j["enabled"] = b.enabled;
  if (!b.action.empty() && b.action != "none") j["action"] = b.action;
  if (!b.tags.empty()) j["tags"] = b.tags;
  if (b.teleportTarget.has_value()) {
    j["teleportTarget"] = {(*b.teleportTarget)[0], (*b.teleportTarget)[1], (*b.teleportTarget)[2]};
  }
  return j;
}

namespace {

std::string classifyScriptScopeWithMap(
    const BlockData& blk,
    const std::unordered_map<std::string, const BlockData*>& byId) {
  std::string pid = blk.parentId;
  for (int i = 0; i < 12 && !pid.empty(); ++i) {
    std::string pLower = toLowerCopy(pid);
    if (pLower == "guiscripts" || pLower == "startergui" || pLower == "localscripts") {
      return "client";
    }
    auto it = byId.find(pid);
    if (it == byId.end()) break;
    std::string nLower = toLowerCopy(it->second->name);
    if (nLower == "guiscripts" || nLower == "startergui" || nLower == "localscripts") {
      return "client";
    }
    pid = it->second->parentId;
  }

  std::string nameLower = toLowerCopy(blk.name);
  if (blk.type == "LocalScript" || nameLower.find("localscript") != std::string::npos) {
    return "client";
  }
  if (blk.extra.contains("runContext") && blk.extra["runContext"].is_string() && blk.extra["runContext"] == "client") {
    return "client";
  }
  return "server";
}

} // namespace

std::string classifyScriptScope(const BlockData& blk, const std::vector<BlockData>& allBlocks) {
  std::unordered_map<std::string, const BlockData*> byId;
  byId.reserve(allBlocks.size());
  for (const auto& item : allBlocks) byId[item.id] = &item;
  return classifyScriptScopeWithMap(blk, byId);
}

void classifyServerScripts(
    const std::vector<BlockData>& allBlocks,
    std::unordered_set<std::string>& outServerScriptIds,
    std::unordered_set<std::string>& outServerScriptParentIds) {
  outServerScriptIds.clear();
  outServerScriptParentIds.clear();
  std::unordered_map<std::string, const BlockData*> byId;
  byId.reserve(allBlocks.size());
  for (const auto& item : allBlocks) byId[item.id] = &item;

  for (const auto& item : allBlocks) {
    if ((item.type == "Script" || !item.source.empty()) &&
        classifyScriptScopeWithMap(item, byId) == "server") {
      outServerScriptIds.insert(item.id);
      if (!item.parentId.empty()) {
        outServerScriptParentIds.insert(item.parentId);
      }
    }
  }
}

nlohmann::json blockToClientJson(
    const BlockData& b,
    const std::unordered_set<std::string>& serverScriptIds,
    const std::unordered_set<std::string>& serverScriptParentIds) {
  nlohmann::json j = blockToJson(b);
  if (serverScriptIds.count(b.id) > 0) {
    j["source"] = "";
    j["hasServerScript"] = true;
  } else if (serverScriptParentIds.count(b.id) > 0) {
    j["hasServerScript"] = true;
  }
  return j;
}

nlohmann::json blockToClientJson(const BlockData& b, const std::vector<BlockData>& allBlocks) {
  nlohmann::json j = blockToJson(b);
  if ((b.type == "Script" || !b.source.empty()) && classifyScriptScope(b, allBlocks) == "server") {
    j["source"] = "";
    j["hasServerScript"] = true;
  } else {
    for (const auto& child : allBlocks) {
      if (child.parentId == b.id &&
          (child.type == "Script" || !child.source.empty()) &&
          classifyScriptScope(child, allBlocks) == "server") {
        j["hasServerScript"] = true;
        break;
      }
    }
  }
  return j;
}

BaseplateData baseplateFromJson(const nlohmann::json& j) {
  BaseplateData bp;
  if (!j.is_object()) return bp;
  bp.visible = jsonBool(j, "visible", true);
  bp.color = jsonStr(j, "color", "#22c55e");
  bp.transparency = jsonNum(j, "transparency", 0.0);
  if (j.contains("size") && j["size"].is_array() && j["size"].size() >= 3) {
    bp.size = {asNum(j["size"][0], 100.0), asNum(j["size"][1], 1.0), asNum(j["size"][2], 100.0)};
  }
  return bp;
}

nlohmann::json baseplateToJson(const BaseplateData& bp) {
  return {
      {"visible", bp.visible},
      {"color", bp.color},
      {"size", {bp.size[0], bp.size[1], bp.size[2]}},
      {"transparency", bp.transparency}};
}

LightingData lightingFromJson(const nlohmann::json& j) {
  LightingData l;
  if (!j.is_object()) return l;
  l.brightness = jsonNum(j, "brightness", 1.0);
  if (j.contains("ambient") && !j["ambient"].is_null()) {
    if (j["ambient"].is_string()) {
      l.ambient = j["ambient"].get<std::string>();
    } else if (j["ambient"].is_number()) {
      double v = std::max(0.0, std::min(1.0, j["ambient"].get<double>()));
      l.ambient = rgbToHex(v, v, v);
    }
  }
  if (j.contains("timeOfDay") && !j["timeOfDay"].is_null()) {
    l.timeOfDay = jsonNum(j, "timeOfDay", 14.0);
  } else if (j.contains("time") && !j["time"].is_null()) {
    l.timeOfDay = jsonNum(j, "time", 14.0);
  }
  l.skyColor = jsonStr(j, "skyColor", "#87CEEB");
  l.fogColor = jsonStr(j, "fogColor", "#cbd5e1");
  l.fogStart = jsonNum(j, "fogStart", 100.0);
  l.fogEnd = jsonNum(j, "fogEnd", 500.0);
  l.fogEnabled = jsonBool(j, "fogEnabled", false);
  if (j.contains("skybox") && j["skybox"].is_object()) {
    for (const char* face : {"bk", "dn", "ft", "lf", "rt", "up"}) {
      if (j["skybox"].contains(face) && j["skybox"][face].is_string()) {
        l.skybox[face] = j["skybox"][face].get<std::string>();
      }
    }
  }
  return l;
}

nlohmann::json lightingToJson(const LightingData& l) {
  nlohmann::json out = {
      {"brightness", l.brightness},
      {"ambient", l.ambient},
      {"time", l.timeOfDay},
      {"timeOfDay", l.timeOfDay},
      {"skyColor", l.skyColor},
      {"fogColor", l.fogColor},
      {"fogStart", l.fogStart},
      {"fogEnd", l.fogEnd},
      {"fogEnabled", l.fogEnabled}};
  if (!l.skybox.empty()) {
    nlohmann::json sb = nlohmann::json::object();
    for (const auto& [k, v] : l.skybox) {
      sb[k] = v;
    }
    out["skybox"] = sb;
  }
  return out;
}

nlohmann::json firestoreValueToJson(const nlohmann::json& val) {
  if (!val.is_object()) return nullptr;
  if (val.contains("nullValue")) return nullptr;
  if (val.contains("booleanValue")) return val["booleanValue"];
  if (val.contains("integerValue")) {
    const auto& v = val["integerValue"];
    if (v.is_string()) {
      try {
        return std::stoll(v.get<std::string>());
      } catch (...) {
        return 0;
      }
    }
    return v;
  }
  if (val.contains("doubleValue")) return val["doubleValue"];
  if (val.contains("stringValue")) return val["stringValue"];
  if (val.contains("timestampValue")) return val["timestampValue"];
  if (val.contains("arrayValue")) {
    nlohmann::json arr = nlohmann::json::array();
    if (val["arrayValue"].contains("values") && val["arrayValue"]["values"].is_array()) {
      for (const auto& item : val["arrayValue"]["values"]) {
        arr.push_back(firestoreValueToJson(item));
      }
    }
    return arr;
  }
  if (val.contains("mapValue")) {
    nlohmann::json obj = nlohmann::json::object();
    if (val["mapValue"].contains("fields") && val["mapValue"]["fields"].is_object()) {
      for (auto it = val["mapValue"]["fields"].begin(); it != val["mapValue"]["fields"].end(); ++it) {
        obj[it.key()] = firestoreValueToJson(it.value());
      }
    }
    return obj;
  }
  return nullptr;
}

nlohmann::json firestoreDocumentToJson(const nlohmann::json& doc) {
  nlohmann::json obj = nlohmann::json::object();
  if (!doc.is_object() || !doc.contains("fields") || !doc["fields"].is_object()) return obj;
  for (auto it = doc["fields"].begin(); it != doc["fields"].end(); ++it) {
    obj[it.key()] = firestoreValueToJson(it.value());
  }
  return obj;
}

std::string filterChatText(const std::string& input) {
  std::string out = input;
  if (out.size() > 300) out = out.substr(0, 300);

  static const std::vector<std::string> blockedWords = {
      "porra", "caralho", "puta", "fdp", "foda-se", "merda", "buceta", "viado",
      "bicha", "arrombado", "desgraçado", "kct", "cuzão", "fuck", "shit",
      "bitch", "asshole", "nigger", "faggot", "cunt", "dick", "pussy"};

  std::string lower = toLowerCopy(out);
  for (const auto& w : blockedWords) {
    size_t pos = 0;
    while ((pos = lower.find(w, pos)) != std::string::npos) {
      bool leftBoundary = (pos == 0) || !std::isalnum(static_cast<unsigned char>(lower[pos - 1]));
      size_t endPos = pos + w.size();
      bool rightBoundary = (endPos >= lower.size()) || !std::isalnum(static_cast<unsigned char>(lower[endPos]));
      if (leftBoundary && rightBoundary) {
        for (size_t k = pos; k < endPos; ++k) out[k] = '#';
      }
      pos = endPos;
    }
  }
  return out;
}

std::string rgbToHex(double r, double g, double b) {
  auto clamp255 = [](double v) -> int {
    if (v <= 1.0 && v >= 0.0) v *= 255.0;
    return std::max(0, std::min(255, static_cast<int>(std::round(v))));
  };
  char buf[16];
  std::snprintf(buf, sizeof(buf), "#%02x%02x%02x", clamp255(r), clamp255(g), clamp255(b));
  return std::string(buf);
}

void hexToRgb(const std::string& hex, double& r, double& g, double& b) {
  std::string h = hex;
  if (!h.empty() && h[0] == '#') h = h.substr(1);
  if (h.size() == 3) {
    h = {h[0], h[0], h[1], h[1], h[2], h[2]};
  }
  if (h.size() >= 6) {
    try {
      int ri = std::stoi(h.substr(0, 2), nullptr, 16);
      int gi = std::stoi(h.substr(2, 2), nullptr, 16);
      int bi = std::stoi(h.substr(4, 2), nullptr, 16);
      r = ri / 255.0;
      g = gi / 255.0;
      b = bi / 255.0;
      return;
    } catch (...) {
    }
  }
  r = 0.5;
  g = 0.5;
  b = 0.5;
}

} // namespace brickla
