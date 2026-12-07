#include "ServerApp.hpp"
#include <csignal>
#include <cstdlib>
#include <iostream>
#include <memory>

namespace {
std::unique_ptr<brickla::ServerApp> gApp;

void onSignal(int) {
  if (gApp) gApp->stop();
}
} // namespace

int main(int argc, char* argv[]) {
  brickla::ServerConfig cfg;

  if (const char* p = std::getenv("PORT")) cfg.port = static_cast<uint16_t>(std::atoi(p));
  if (const char* h = std::getenv("HOST")) cfg.host = h;
  if (const char* fp = std::getenv("FIREBASE_PROJECT_ID")) cfg.firebaseProjectId = fp;
  if (const char* fd = std::getenv("FIRESTORE_DATABASE_ID")) cfg.firestoreDatabaseId = fd;
  if (const char* seed = std::getenv("ALLOW_CLIENT_MAP_SEED")) cfg.allowClientMapSeed = (std::string(seed) != "0");

  for (int i = 1; i < argc; ++i) {
    std::string arg = argv[i];
    if (arg == "--port" && i + 1 < argc) cfg.port = static_cast<uint16_t>(std::atoi(argv[++i]));
    else if (arg == "--host" && i + 1 < argc) cfg.host = argv[++i];
    else if (arg == "--project" && i + 1 < argc) cfg.firebaseProjectId = argv[++i];
    else if (arg == "--database" && i + 1 < argc) cfg.firestoreDatabaseId = argv[++i];
  }

  std::signal(SIGINT, onSignal);
  std::signal(SIGTERM, onSignal);

  try {
    gApp = std::make_unique<brickla::ServerApp>(cfg);
    gApp->run();
  } catch (const std::exception& e) {
    std::cerr << "[Brickla Server Fatal] " << e.what() << "\n";
    return 1;
  }
  return 0;
}
