#!/usr/bin/env bash
set -euo pipefail

echo "=========================================="
echo " Brickla C++ Dedicated Server - Setup"
echo "=========================================="

if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  SUDO="sudo"
else
  SUDO=""
fi

if command -v apt-get >/dev/null 2>&1; then
  echo "[1/3] Updating apt package index..."
  $SUDO apt-get update -y

  echo "[2/3] Installing build tools, Boost, Lua 5.4, Bullet Physics, JSON, OpenSSL & libcurl..."
  $SUDO apt-get install -y \
    build-essential \
    g++ \
    make \
    pkg-config \
    liblua5.4-dev \
    libbullet-dev \
    libboost-dev \
    libboost-system-dev \
    nlohmann-json3-dev \
    libssl-dev \
    libcurl4-openssl-dev
elif command -v dnf >/dev/null 2>&1; then
  echo "[1/2] Installing dependencies via dnf..."
  $SUDO dnf install -y \
    gcc-c++ \
    make \
    pkgconf-pkg-config \
    lua-devel \
    bullet-devel \
    boost-devel \
    json-devel \
    openssl-devel \
    libcurl-devel
elif command -v pacman >/dev/null 2>&1; then
  echo "[1/2] Installing dependencies via pacman..."
  $SUDO pacman -Sy --noconfirm \
    base-devel \
    pkgconf \
    lua \
    bullet \
    boost \
    nlohmann-json \
    openssl \
    curl
else
  echo "Unsupported package manager. Install manually: g++, make, pkg-config, lua 5.4 dev, bullet3 dev, boost-system dev, nlohmann-json3, openssl dev, libcurl dev."
  exit 1
fi

echo "[3/3] Verifying toolchain..."
g++ --version | head -n 1
pkg-config --modversion lua5.4 2>/dev/null || pkg-config --modversion lua 2>/dev/null || true
pkg-config --modversion bullet 2>/dev/null || true

echo ""
echo "Dependencies installed! Next run:"
echo "  make -j\$(nproc)"
echo "  ./brickla-server --port 8080"
