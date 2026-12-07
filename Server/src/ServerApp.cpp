#include "ServerApp.hpp"
#include "JsonUtils.hpp"
#include <curl/curl.h>
#include <cctype>
#include <deque>
#include <iostream>

namespace brickla {

namespace http = beast::http;
namespace websocket = beast::websocket;

namespace {

size_t curlWriteCb(void* contents, size_t size, size_t nmemb, void* userp) {
  auto* buf = static_cast<std::string*>(userp);
  buf->append(static_cast<char*>(contents), size * nmemb);
  return size * nmemb;
}

std::string httpGetHttps(const std::string& url) {
  CURL* curl = curl_easy_init();
  if (!curl) return "";
  std::string response;
  curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
  curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, curlWriteCb);
  curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response);
  curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 2L);
  curl_easy_setopt(curl, CURLOPT_TIMEOUT, 4L);
  curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 1L);
  CURLcode res = curl_easy_perform(curl);
  long status = 0;
  curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
  curl_easy_cleanup(curl);
  if (res != CURLE_OK || status < 200 || status >= 300) {
    std::cerr << "[HTTP GET Error] url=" << url
              << " curl=" << curl_easy_strerror(res)
              << " status=" << status << "\n";
    return "";
  }
  return response;
}

} // namespace

class WsSession : public std::enable_shared_from_this<WsSession> {
public:
  WsSession(tcp::socket&& socket, ServerApp* app)
      : ws_(std::move(socket)), app_(app) {}

  void startUpgrade(http::request<http::string_body> req) {
    beast::error_code ec;
    ws_.next_layer().socket().set_option(tcp::no_delay(true), ec);
    ws_.set_option(websocket::stream_base::timeout::suggested(beast::role_type::server));
    ws_.set_option(websocket::stream_base::decorator([](websocket::response_type& res) {
      res.set(http::field::server, "Brickla-Dedicated-Server/1.0");
    }));
    ws_.async_accept(req, beast::bind_front_handler(&WsSession::onAccept, shared_from_this()));
  }

  void sendText(const std::string& text) {
    auto self = shared_from_this();
    asio::post(ws_.get_executor(), [self, text]() {
      if (self->closed_) return;
      bool writing = !self->writeQueue_.empty();
      if (self->writeQueue_.size() > 512) {
        self->writeQueue_.pop_front(); // Drop oldest if client is stalled
      }
      self->writeQueue_.push_back(text);
      if (!writing) self->doWrite();
    });
  }

  void close(const std::string& reason) {
    auto self = shared_from_this();
    asio::post(ws_.get_executor(), [self, reason]() {
      if (self->closed_) return;
      self->closed_ = true;
      beast::error_code ec;
      self->ws_.close(websocket::close_reason(reason), ec);
    });
  }

  std::string uid;
  std::string serverId;
  std::string gameId;
  bool awaitingMapSeed = false;
  PlayerSessionData pendingJoinPlayer;

private:
  void onAccept(beast::error_code ec) {
    if (ec) return;
    doRead();
  }

  void doRead() {
    ws_.async_read(readBuf_, beast::bind_front_handler(&WsSession::onRead, shared_from_this()));
  }

  void onRead(beast::error_code ec, std::size_t) {
    if (ec) {
      closed_ = true;
      app_->handleWsClosed(shared_from_this());
      return;
    }
    std::string msg = beast::buffers_to_string(readBuf_.data());
    readBuf_.consume(readBuf_.size());
    app_->handleWsMessage(shared_from_this(), msg);
    doRead();
  }

  void doWrite() {
    if (writeQueue_.empty() || closed_) return;
    ws_.text(true);
    ws_.async_write(
        asio::buffer(writeQueue_.front()),
        beast::bind_front_handler(&WsSession::onWrite, shared_from_this()));
  }

  void onWrite(beast::error_code ec, std::size_t) {
    if (ec) {
      closed_ = true;
      app_->handleWsClosed(shared_from_this());
      return;
    }
    writeQueue_.pop_front();
    if (!writeQueue_.empty()) doWrite();
  }

  websocket::stream<beast::tcp_stream> ws_;
  beast::flat_buffer readBuf_;
  std::deque<std::string> writeQueue_;
  ServerApp* app_;
  bool closed_ = false;
};

class HttpSession : public std::enable_shared_from_this<HttpSession> {
public:
  HttpSession(tcp::socket&& socket, ServerApp* app)
      : stream_(std::move(socket)), app_(app) {}

  void run() {
    beast::error_code ec;
    stream_.socket().set_option(tcp::no_delay(true), ec);
    doRead();
  }

private:
  void doRead() {
    req_ = {};
    stream_.expires_after(std::chrono::seconds(30));
    http::async_read(stream_, buffer_, req_, beast::bind_front_handler(&HttpSession::onRead, shared_from_this()));
  }

  void onRead(beast::error_code ec, std::size_t) {
    if (ec == http::error::end_of_stream) {
      stream_.socket().shutdown(tcp::socket::shutdown_send, ec);
      return;
    }
    if (ec) return;

    if (websocket::is_upgrade(req_)) {
      std::make_shared<WsSession>(stream_.release_socket(), app_)->startUpgrade(std::move(req_));
      return;
    }

    auto res = std::make_shared<http::response<http::string_body>>(http::status::ok, req_.version());
    res->set(http::field::server, "Brickla-Dedicated-Server/1.0");
    res->set(http::field::access_control_allow_origin, "*");
    res->set(http::field::access_control_allow_methods, "GET, POST, OPTIONS");
    res->set(http::field::access_control_allow_headers, "Content-Type, Authorization");
    res->set(http::field::content_type, "application/json");
    res->keep_alive(req_.keep_alive());

    if (req_.method() == http::verb::options) {
      res->body() = "{}";
    } else {
      std::string method = std::string(req_.method_string());
      std::string target = std::string(req_.target());
      res->body() = app_->handleHttpRequest(method, target, req_.body()).dump();
    }
    res->prepare_payload();
    http::async_write(stream_, *res, [self = shared_from_this(), res](beast::error_code ecW, std::size_t) {
      if (ecW || !res->keep_alive()) {
        beast::error_code ignored;
        self->stream_.socket().shutdown(tcp::socket::shutdown_send, ignored);
        return;
      }
      self->doRead();
    });
  }

  beast::tcp_stream stream_;
  beast::flat_buffer buffer_;
  http::request<http::string_body> req_;
  ServerApp* app_;
};

ServerApp::ServerApp(ServerConfig cfg)
    : cfg_(std::move(cfg)),
      acceptor_(ioc_),
      tickTimer_(ioc_) {
  curl_global_init(CURL_GLOBAL_DEFAULT);
  auto addr = asio::ip::make_address(cfg_.host);
  tcp::endpoint ep(addr, cfg_.port);
  acceptor_.open(ep.protocol());
  acceptor_.set_option(asio::socket_base::reuse_address(true));
  acceptor_.bind(ep);
  acceptor_.listen(asio::socket_base::max_listen_connections);
}

ServerApp::~ServerApp() {
  stop();
  curl_global_cleanup();
}

void ServerApp::run() {
  running_ = true;
  lastTickMs_ = nowMs();
  acceptNext();
  scheduleTick();
  std::cout << "[Brickla Server] Listening on " << cfg_.host << ":" << cfg_.port
            << " (Project: " << cfg_.firebaseProjectId << ")\n";
  ioc_.run();
}

void ServerApp::stop() {
  if (!running_) return;
  running_ = false;
  beast::error_code ec;
  acceptor_.close(ec);
  tickTimer_.cancel();
  ioc_.stop();
}

void ServerApp::acceptNext() {
  acceptor_.async_accept([this](beast::error_code ec, tcp::socket sock) {
    if (!ec) {
      std::make_shared<HttpSession>(std::move(sock), this)->run();
    }
    if (running_) acceptNext();
  });
}

void ServerApp::scheduleTick() {
  tickTimer_.expires_after(std::chrono::milliseconds(16)); // ~60 Hz
  tickTimer_.async_wait([this](beast::error_code ec) {
    if (ec || !running_) return;
    int64_t tNow = nowMs();
    double dt = std::max(0.005, std::min(0.1, (tNow - lastTickMs_) / 1000.0));
    lastTickMs_ = tNow;

    std::vector<std::shared_ptr<Room>> snapshotRooms;
    {
      std::lock_guard<std::mutex> lk(roomsMutex_);
      for (auto it = rooms_.begin(); it != rooms_.end();) {
        auto rm = it->second;
        if (rm->isEmpty() && (tNow - rm->lastActivityMs() > 30000)) {
          roomSessions_.erase(it->first);
          it = rooms_.erase(it);
        } else {
          snapshotRooms.push_back(rm);
          ++it;
        }
      }
    }

    for (auto& rm : snapshotRooms) {
      try {
        std::lock_guard<std::mutex> rlk(rm->mutex());
        rm->step(dt);
      } catch (const std::exception& e) {
        std::cerr << "[Room Step Error] room=" << rm->serverId() << " err=" << e.what() << "\n";
      }
    }

    scheduleTick();
  });
}

bool ServerApp::fetchGameFromFirestore(
    const std::string& gameId,
    std::vector<BlockData>& outBlocks,
    BaseplateData& outBaseplate,
    LightingData& outLighting,
    int& outMaxPlayers,
    std::string& outCreatorId) {
  std::string url = "https://firestore.googleapis.com/v1/projects/" + cfg_.firebaseProjectId +
                    "/databases/" + cfg_.firestoreDatabaseId +
                    "/documents/games/" + gameId;
  std::string raw = httpGetHttps(url);
  if (raw.empty()) return false;
  try {
    auto doc = nlohmann::json::parse(raw);
    auto fields = firestoreDocumentToJson(doc);
    if (!fields.is_object() || fields.empty()) return false;

    outMaxPlayers = fields.value("maxPlayers", 6);
    outCreatorId = fields.value("creatorId", "");
    if (fields.contains("baseplate")) outBaseplate = baseplateFromJson(fields["baseplate"]);
    if (fields.contains("lighting")) outLighting = lightingFromJson(fields["lighting"]);

    outBlocks.clear();
    if (fields.contains("mapData") && fields["mapData"].is_array()) {
      for (const auto& item : fields["mapData"]) {
        if (item.is_object()) outBlocks.push_back(blockFromJson(item));
      }
    }
    return true;
  } catch (const std::exception& e) {
    std::cerr << "[Firestore Parse Error] " << e.what() << "\n";
    return false;
  }
}

bool ServerApp::fetchUserPrivilegesFromFirestore(
    const std::string& uid,
    std::string& outRole,
    bool& outIsAdmin) {
  outRole = "user";
  outIsAdmin = false;
  if (uid.empty() || uid.rfind("guest_", 0) == 0) return false;
  for (unsigned char c : uid) {
    if (!std::isalnum(c) && c != '_' && c != '-' && c != ':' && c != '.') {
      return false;
    }
  }
  std::string url = "https://firestore.googleapis.com/v1/projects/" + cfg_.firebaseProjectId +
                    "/databases/" + cfg_.firestoreDatabaseId +
                    "/documents/users/" + uid;
  std::string raw = httpGetHttps(url);
  if (raw.empty()) return false;
  try {
    auto doc = nlohmann::json::parse(raw);
    auto fields = firestoreDocumentToJson(doc);
    if (!fields.is_object() || fields.empty()) return false;
    if (fields.contains("role") && fields["role"].is_string()) {
      std::string r = fields["role"].get<std::string>();
      if (!r.empty()) outRole = r;
    }
    outIsAdmin = fields.value("isAdmin", false);
    return true;
  } catch (const std::exception& e) {
    std::cerr << "[Firestore User Parse Error] " << e.what() << "\n";
    return false;
  }
}

std::shared_ptr<Room> ServerApp::getOrCreateRoom(const std::string& serverId, const std::string& gameId, int maxPlayers) {
  std::lock_guard<std::mutex> lk(roomsMutex_);
  auto it = rooms_.find(serverId);
  if (it != rooms_.end()) return it->second;

  auto room = std::make_shared<Room>(
      serverId,
      gameId,
      maxPlayers,
      [this, serverId](const std::string& uid, const std::string& msg) { sendToSession(serverId, uid, msg); },
      [this, serverId](const std::string& msg, const std::string& excludeUid) { broadcastRoom(serverId, msg, excludeUid); },
      [this, serverId](const std::string& uid, const std::string& reason) { disconnectSession(serverId, uid, reason); });
  rooms_[serverId] = room;
  return room;
}

void ServerApp::sendToSession(const std::string& serverId, const std::string& uid, const std::string& msg) {
  std::shared_ptr<WsSession> target;
  {
    std::lock_guard<std::mutex> lk(roomsMutex_);
    auto rIt = roomSessions_.find(serverId);
    if (rIt == roomSessions_.end()) return;
    auto sIt = rIt->second.find(uid);
    if (sIt != rIt->second.end()) target = sIt->second.lock();
  }
  if (target) target->sendText(msg);
}

void ServerApp::broadcastRoom(const std::string& serverId, const std::string& msg, const std::string& excludeUid) {
  std::vector<std::shared_ptr<WsSession>> targets;
  {
    std::lock_guard<std::mutex> lk(roomsMutex_);
    auto rIt = roomSessions_.find(serverId);
    if (rIt == roomSessions_.end()) return;
    for (const auto& [uid, wp] : rIt->second) {
      if (!excludeUid.empty() && uid == excludeUid) continue;
      if (auto sp = wp.lock()) targets.push_back(sp);
    }
  }
  for (auto& s : targets) s->sendText(msg);
}

void ServerApp::disconnectSession(const std::string& serverId, const std::string& uid, const std::string& reason) {
  std::shared_ptr<WsSession> target;
  {
    std::lock_guard<std::mutex> lk(roomsMutex_);
    auto rIt = roomSessions_.find(serverId);
    if (rIt != roomSessions_.end()) {
      auto sIt = rIt->second.find(uid);
      if (sIt != rIt->second.end()) {
        target = sIt->second.lock();
        rIt->second.erase(sIt);
      }
    }
  }
  if (target) target->close(reason);
}

void ServerApp::handleJoinRoom(std::shared_ptr<WsSession> session, const nlohmann::json& joinMsg) {
  try {
    const nlohmann::json& p = (joinMsg.contains("payload") && joinMsg["payload"].is_object()) ? joinMsg["payload"] : joinMsg;
    auto strOr = [](const nlohmann::json& obj, const char* key, const std::string& def) -> std::string {
      if (obj.is_object() && obj.contains(key) && obj[key].is_string()) {
        std::string s = obj[key].get<std::string>();
        return s.empty() ? def : s;
      }
      return def;
    };
    auto intOr = [](const nlohmann::json& obj, const char* key, int def) -> int {
      if (obj.is_object() && obj.contains(key) && obj[key].is_number()) return obj[key].get<int>();
      return def;
    };
    auto boolOr = [](const nlohmann::json& obj, const char* key, bool def) -> bool {
      if (obj.is_object() && obj.contains(key) && obj[key].is_boolean()) return obj[key].get<bool>();
      return def;
    };

    std::string gameId = strOr(p, "gameId", "");
    std::string serverId = strOr(p, "serverId", "");
    std::string uid = strOr(joinMsg, "senderUid", "");
    if (uid.empty()) uid = strOr(p, "uid", "");
    if (uid.empty()) uid = generateShortId("guest");
    int reqMaxP = intOr(p, "maxPlayers", 6);

    if (gameId.empty()) {
      session->sendText(nlohmann::json({{"type", "ERROR"}, {"payload", {{"code", "invalid_game"}, {"message", "Missing gameId"}}}}).dump());
      session->close("missing_game");
      return;
    }

    // If serverId == "auto", find an open room for this gameId or allocate a fresh room
    if (serverId.empty() || serverId == "auto") {
      std::lock_guard<std::mutex> lk(roomsMutex_);
      for (const auto& [sid, rm] : rooms_) {
        if (rm->gameId() == gameId && rm->playerCount() < rm->maxPlayers()) {
          serverId = sid;
          break;
        }
      }
      if (serverId.empty() || serverId == "auto") {
        serverId = generateShortId("room");
      }
    }

    auto room = getOrCreateRoom(serverId, gameId, reqMaxP);

    PlayerSessionData initPl;
    initPl.uid = uid;
    initPl.displayName = strOr(p, "displayName", "Player");
    if (p.contains("avatar") && p["avatar"].is_object()) initPl.avatar = p["avatar"];
    initPl.isGuest = boolOr(p, "isGuest", false) || uid.rfind("guest_", 0) == 0;
    {
      std::string verifiedRole = "user";
      bool verifiedAdmin = false;
      fetchUserPrivilegesFromFirestore(uid, verifiedRole, verifiedAdmin);
      initPl.role = verifiedRole;
      initPl.isAdmin = verifiedAdmin;
    }

    // Initialize world from Firestore (authoritative) if needed
    if (!room->isWorldInitialized()) {
      std::vector<BlockData> blocks;
      BaseplateData bp;
      LightingData lt;
      int fsMaxP = reqMaxP;
      std::string creatorId;
      bool loaded = fetchGameFromFirestore(gameId, blocks, bp, lt, fsMaxP, creatorId);

      if (!loaded && cfg_.allowClientMapSeed && p.contains("mapSeed") && p["mapSeed"].is_object()) {
        const auto& ms = p["mapSeed"];
        if (ms.contains("baseplate")) bp = baseplateFromJson(ms["baseplate"]);
        if (ms.contains("lighting")) lt = lightingFromJson(ms["lighting"]);
        if (ms.contains("blocks") && ms["blocks"].is_array()) {
          for (const auto& item : ms["blocks"]) {
            if (item.is_object()) blocks.push_back(blockFromJson(item));
          }
        }
        loaded = true;
      }

      if (!loaded && cfg_.allowClientMapSeed) {
        session->uid = uid;
        session->serverId = serverId;
        session->gameId = gameId;
        session->awaitingMapSeed = true;
        session->pendingJoinPlayer = initPl;
        {
          std::lock_guard<std::mutex> lk(roomsMutex_);
          roomSessions_[serverId][uid] = session;
        }
        session->sendText(nlohmann::json({{"type", "REQUEST_MAP_SEED"}, {"payload", {{"serverId", serverId}, {"gameId", gameId}}}}).dump());
        return;
      }

      if (!loaded) {
        std::cerr << "[JOIN_ROOM] Failed to load map from Firestore for gameId=" << gameId << "\n";
        session->sendText(nlohmann::json({
            {"type", "ERROR"},
            {"payload", {{"code", "map_load_failed"}, {"message", "Não foi possível carregar o mapa no servidor."}}}}).dump());
        session->close("map_load_failed");
        return;
      }

      std::lock_guard<std::mutex> rlk(room->mutex());
      if (!room->isWorldInitialized()) {
        room->initializeWorld(blocks, bp, lt, creatorId);
      }
    }

    session->uid = uid;
    session->serverId = serverId;
    session->gameId = gameId;
    session->awaitingMapSeed = false;

    {
      std::lock_guard<std::mutex> lk(roomsMutex_);
      roomSessions_[serverId][uid] = session;
    }

    std::string rejectCode, rejectReason;
    bool ok = false;
    {
      std::lock_guard<std::mutex> rlk(room->mutex());
      ok = room->addPlayer(initPl, rejectCode, rejectReason);
    }
    if (!ok) {
      session->sendText(nlohmann::json({{"type", rejectCode == "server_full" ? "SERVER_FULL" : "ERROR"}, {"payload", {{"code", rejectCode}, {"reason", rejectReason}}}}).dump());
      session->close(rejectCode);
    }
  } catch (const std::exception& e) {
    std::cerr << "[JOIN_ROOM Error] " << e.what() << "\n";
    session->sendText(nlohmann::json({{"type", "ERROR"}, {"payload", {{"code", "server_error"}, {"message", std::string("Join error: ") + e.what()}}}}).dump());
    session->close("join_error");
  }
}

void ServerApp::handleMapSeed(std::shared_ptr<WsSession> session, const nlohmann::json& seedMsg) {
  try {
    if (!session->awaitingMapSeed || session->serverId.empty() || session->uid.empty()) return;
    session->awaitingMapSeed = false;

    std::shared_ptr<Room> room;
    {
      std::lock_guard<std::mutex> lk(roomsMutex_);
      auto it = rooms_.find(session->serverId);
      if (it != rooms_.end()) room = it->second;
    }
    if (!room) return;

    const nlohmann::json& ms = (seedMsg.contains("payload") && seedMsg["payload"].is_object()) ? seedMsg["payload"] : seedMsg;
    std::vector<BlockData> blocks;
    BaseplateData bp;
    LightingData lt;
    if (ms.contains("baseplate")) bp = baseplateFromJson(ms["baseplate"]);
    if (ms.contains("lighting")) lt = lightingFromJson(ms["lighting"]);
    if (ms.contains("blocks") && ms["blocks"].is_array()) {
      for (const auto& item : ms["blocks"]) {
        if (item.is_object()) blocks.push_back(blockFromJson(item));
      }
    }

    std::string rejectCode, rejectReason;
    bool ok = false;
    {
      std::lock_guard<std::mutex> rlk(room->mutex());
      if (!room->isWorldInitialized()) {
        room->initializeWorld(blocks, bp, lt, "");
      }
      ok = room->addPlayer(session->pendingJoinPlayer, rejectCode, rejectReason);
    }
    if (!ok) {
      session->sendText(nlohmann::json({{"type", rejectCode == "server_full" ? "SERVER_FULL" : "ERROR"}, {"payload", {{"code", rejectCode}, {"reason", rejectReason}}}}).dump());
      session->close(rejectCode);
    }
  } catch (const std::exception& e) {
    std::cerr << "[MAP_SEED Error] " << e.what() << "\n";
    session->sendText(nlohmann::json({{"type", "ERROR"}, {"payload", {{"code", "server_error"}, {"message", std::string("Map seed error: ") + e.what()}}}}).dump());
    session->close("map_seed_error");
  }
}

void ServerApp::handleWsMessage(const std::shared_ptr<WsSession>& session, const std::string& raw) {
  nlohmann::json msg;
  try {
    msg = nlohmann::json::parse(raw);
  } catch (...) {
    return;
  }
  if (!msg.is_object()) return;

  std::string type = (msg.contains("type") && msg["type"].is_string()) ? msg["type"].get<std::string>() : "";
  if (type == "JOIN_ROOM") {
    handleJoinRoom(session, msg);
    return;
  }
  if (type == "MAP_SEED") {
    handleMapSeed(session, msg);
    return;
  }

  if (session->serverId.empty() || session->uid.empty()) return;

  std::shared_ptr<Room> room;
  {
    std::lock_guard<std::mutex> lk(roomsMutex_);
    auto it = rooms_.find(session->serverId);
    if (it != rooms_.end()) room = it->second;
  }
  if (!room) return;

  try {
    std::lock_guard<std::mutex> rlk(room->mutex());
    room->handleIncomingMessage(session->uid, msg);
  } catch (const std::exception& e) {
    std::cerr << "[WS Message Error] type=" << type << " err=" << e.what() << "\n";
  }
}

void ServerApp::handleWsClosed(const std::shared_ptr<WsSession>& session) {
  if (session->serverId.empty() || session->uid.empty()) return;
  std::shared_ptr<Room> room;
  {
    std::lock_guard<std::mutex> lk(roomsMutex_);
    auto sIt = roomSessions_.find(session->serverId);
    if (sIt != roomSessions_.end()) {
      auto uIt = sIt->second.find(session->uid);
      if (uIt != sIt->second.end()) {
        auto locked = uIt->second.lock();
        if (!locked || locked.get() == session.get()) {
          sIt->second.erase(uIt);
        } else {
          return; // Replaced by newer session (conflict already handled)
        }
      }
    }
    auto rIt = rooms_.find(session->serverId);
    if (rIt != rooms_.end()) room = rIt->second;
  }
  if (room) {
    std::lock_guard<std::mutex> rlk(room->mutex());
    room->removePlayer(session->uid);
  }
}

nlohmann::json ServerApp::handleHttpRequest(const std::string& method, const std::string& target, const std::string& body) {
  if (target.rfind("/health", 0) == 0) {
    std::lock_guard<std::mutex> lk(roomsMutex_);
    int totalPlayers = 0;
    for (const auto& [_, rm] : rooms_) totalPlayers += rm->playerCount();
    return {{"status", "ok"}, {"rooms", static_cast<int>(rooms_.size())}, {"players", totalPlayers}};
  }

  if (target.rfind("/counts", 0) == 0) {
    std::lock_guard<std::mutex> lk(roomsMutex_);
    nlohmann::json counts = nlohmann::json::object();
    for (const auto& [_, rm] : rooms_) {
      int pc = rm->playerCount();
      if (pc > 0) {
        counts[rm->gameId()] = counts.value(rm->gameId(), 0) + pc;
      }
    }
    return counts;
  }

  if (target.rfind("/servers", 0) == 0) {
    std::string filterGameId;
    size_t qPos = target.find("gameId=");
    if (qPos != std::string::npos) {
      filterGameId = target.substr(qPos + 7);
      size_t amp = filterGameId.find('&');
      if (amp != std::string::npos) filterGameId = filterGameId.substr(0, amp);
    }

    if (method == "POST") {
      try {
        auto req = nlohmann::json::parse(body);
        std::string gid = req.value("gameId", filterGameId);
        int maxP = req.value("maxPlayers", 6);
        std::lock_guard<std::mutex> lk(roomsMutex_);
        for (const auto& [sid, rm] : rooms_) {
          if (rm->gameId() == gid && rm->playerCount() < rm->maxPlayers()) {
            return {{"serverId", sid}, {"existing", true}};
          }
        }
        std::string newId = generateShortId("room");
        return {{"serverId", newId}, {"maxPlayers", maxP}, {"existing", false}};
      } catch (...) {
        return {{"error", "invalid_json"}};
      }
    }

    std::vector<std::shared_ptr<Room>> list;
    {
      std::lock_guard<std::mutex> lk(roomsMutex_);
      for (const auto& [_, rm] : rooms_) {
        if ((filterGameId.empty() || rm->gameId() == filterGameId) && rm->playerCount() > 0) {
          list.push_back(rm);
        }
      }
    }
    nlohmann::json out = nlohmann::json::array();
    for (auto& rm : list) {
      std::lock_guard<std::mutex> rlk(rm->mutex());
      out.push_back(rm->toSummaryJson());
    }
    return out;
  }

  return {{"service", "brickla-dedicated-server"}, {"status", "running"}};
}

} // namespace brickla
