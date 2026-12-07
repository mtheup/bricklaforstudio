#pragma once

#include "Types.hpp"
#include <nlohmann/json.hpp>
#include <string>
#include <unordered_set>
#include <vector>

namespace brickla {

// Convert JSON <-> BlockData preserving extra fields cleanly
BlockData blockFromJson(const nlohmann::json& j);
nlohmann::json blockToJson(const BlockData& b);
nlohmann::json blockToClientJson(const BlockData& b, const std::vector<BlockData>& allBlocks);
nlohmann::json blockToClientJson(
    const BlockData& b,
    const std::unordered_set<std::string>& serverScriptIds,
    const std::unordered_set<std::string>& serverScriptParentIds);

// O(N) classification of server-side Scripts and their parent blocks
void classifyServerScripts(
    const std::vector<BlockData>& allBlocks,
    std::unordered_set<std::string>& outServerScriptIds,
    std::unordered_set<std::string>& outServerScriptParentIds);

// Baseplate & Lighting JSON conversions
BaseplateData baseplateFromJson(const nlohmann::json& j);
nlohmann::json baseplateToJson(const BaseplateData& bp);
LightingData lightingFromJson(const nlohmann::json& j);
nlohmann::json lightingToJson(const LightingData& l);

// Classify whether a Script block executes on server or client (GuiScripts)
std::string classifyScriptScope(const BlockData& blk, const std::vector<BlockData>& allBlocks);

// Convert Firestore REST Document JSON fields -> regular plain JSON object
nlohmann::json firestoreValueToJson(const nlohmann::json& val);
nlohmann::json firestoreDocumentToJson(const nlohmann::json& doc);

// Chat moderation (lightweight word + URL check synced with Brickla rules)
std::string filterChatText(const std::string& input);

// Color helper (#hex <-> normalized 0..1 RGB)
std::string rgbToHex(double r, double g, double b);
void hexToRgb(const std::string& hex, double& r, double& g, double& b);

// Generate random short ID
std::string generateShortId(const std::string& prefix = "id");

// Current epoch time in milliseconds
int64_t nowMs();

} // namespace brickla
