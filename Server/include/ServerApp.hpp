#pragma once

#include "Room.hpp"
#include <boost/asio.hpp>
#include <boost/beast.hpp>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>

namespace brickla {

namespace asio = boost::asio;
namespace beast = boost::beast;
using tcp = asio::ip::tcp;

class WsSession;

struct ServerConfig {
  std::string host = "0.0.0.0";
  uint16_t port = 8080;
  std::string firebaseProjectId = "blocka-3b9e2";
  std::string firestoreDatabaseId = "(default)";
  bool allowClientMapSeed = false;
};

class ServerApp {
public:
  explicit ServerApp(ServerConfig cfg);
  ~ServerApp();

  void run();
  void stop();

  // Session & Room API called from WsSession and HTTP routes
  void handleJoinRoom(std::shared_ptr<WsSession> session, const nlohmann::json& joinMsg);
  void handleMapSeed(std::shared_ptr<WsSession> session, const nlohmann::json& seedMsg);
  void handleWsMessage(const std::shared_ptr<WsSession>& session, const std::string& raw);
  void handleWsClosed(const std::shared_ptr<WsSession>& session);

  nlohmann::json handleHttpRequest(const std::string& method, const std::string& target, const std::string& body);

private:
  bool fetchGameFromFirestore(
      const std::string& gameId,
      std::vector<BlockData>& outBlocks,
      BaseplateData& outBaseplate,
      LightingData& outLighting,
      int& outMaxPlayers,
      std::string& outCreatorId);

  bool fetchUserPrivilegesFromFirestore(
      const std::string& uid,
      std::string& outRole,
      bool& outIsAdmin);

  std::shared_ptr<Room> getOrCreateRoom(const std::string& serverId, const std::string& gameId, int maxPlayers);
  void sendToSession(const std::string& serverId, const std::string& uid, const std::string& msg);
  void broadcastRoom(const std::string& serverId, const std::string& msg, const std::string& excludeUid);
  void disconnectSession(const std::string& serverId, const std::string& uid, const std::string& reason);

  void acceptNext();
  void scheduleTick();

  ServerConfig cfg_;
  asio::io_context ioc_{1};
  tcp::acceptor acceptor_;
  asio::steady_timer tickTimer_;
  bool running_ = false;
  int64_t lastTickMs_ = 0;

  std::mutex roomsMutex_;
  std::unordered_map<std::string, std::shared_ptr<Room>> rooms_;
  std::unordered_map<std::string, std::unordered_map<std::string, std::weak_ptr<WsSession>>> roomSessions_;
};

} // namespace brickla
