import { getGameServerHttpUrl, getGameServerWsUrl } from '../config/appConfig';
import { GameServer } from '../types';

export { getGameServerHttpUrl, getGameServerWsUrl };

export async function fetchActiveGameServers(gameId: string, timeoutMs = 4500): Promise<GameServer[]> {
  if (!gameId) return [];
  const baseUrl = getGameServerHttpUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/servers?gameId=${encodeURIComponent(gameId)}`, {
      method: 'GET',
      signal: controller.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data as GameServer[];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchOnlinePlayerCounts(timeoutMs = 4500): Promise<Record<string, number>> {
  const baseUrl = getGameServerHttpUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/counts`, {
      method: 'GET',
      signal: controller.signal
    });
    if (!res.ok) return {};
    const data = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return data as Record<string, number>;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export async function allocateOrFindServerId(
  gameId: string,
  maxPlayers = 6,
  timeoutMs = 4500
): Promise<string> {
  const baseUrl = getGameServerHttpUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/servers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId, maxPlayers }),
      signal: controller.signal
    });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.serverId === 'string' && data.serverId.trim()) {
        return data.serverId.trim();
      }
    }
  } catch {
    // Fall back to deterministic/generated room id; the WS JOIN_ROOM creates it on demand
  } finally {
    clearTimeout(timer);
  }
  return `room_${gameId.slice(0, 8)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}
