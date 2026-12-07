CXX := g++
TARGET := brickla-server

LUA_CFLAGS := $(shell pkg-config --cflags lua5.4 2>/dev/null || pkg-config --cflags lua 2>/dev/null || echo -I/usr/include/lua5.4)
LUA_LIBS := $(shell pkg-config --libs lua5.4 2>/dev/null || pkg-config --libs lua 2>/dev/null || echo -llua5.4)

BULLET_CFLAGS := $(shell pkg-config --cflags bullet 2>/dev/null || echo -I/usr/include/bullet)
BULLET_LIBS := $(shell pkg-config --libs bullet 2>/dev/null || echo -lBulletDynamics -lBulletCollision -lLinearMath)

CURL_CFLAGS := $(shell pkg-config --cflags libcurl 2>/dev/null)
CURL_LIBS := $(shell pkg-config --libs libcurl 2>/dev/null || echo -lcurl)

SSL_LIBS := $(shell pkg-config --libs openssl 2>/dev/null || echo -lssl -lcrypto)

CXXFLAGS := -std=c++20 -O2 -Wall -Wextra -Wno-unused-parameter -pthread -Iinclude $(LUA_CFLAGS) $(BULLET_CFLAGS) $(CURL_CFLAGS)
LDFLAGS := -pthread $(LUA_LIBS) $(BULLET_LIBS) $(CURL_LIBS) $(SSL_LIBS) -lboost_system -ldl -lm

SRCS := $(wildcard src/*.cpp)
OBJS := $(patsubst src/%.cpp,build/%.o,$(SRCS))

.PHONY: all clean debug run

all: $(TARGET)

debug: CXXFLAGS := -std=c++20 -g -O0 -Wall -Wextra -Wno-unused-parameter -pthread -Iinclude $(LUA_CFLAGS) $(BULLET_CFLAGS) $(CURL_CFLAGS)
debug: clean $(TARGET)

$(TARGET): $(OBJS)
	$(CXX) $(OBJS) -o $@ $(LDFLAGS)
	@echo "Built $(TARGET) successfully!"

build/%.o: src/%.cpp include/*.hpp
	@mkdir -p build
	$(CXX) $(CXXFLAGS) -c $< -o $@

run: $(TARGET)
	./$(TARGET) --port 8080

clean:
	rm -rf build $(TARGET)
