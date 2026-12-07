export function clamp(val: number, min: number, max: number): number {
  if (isNaN(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function logAntiCheatEvent(message: string) {
  const formatted = `[AntiCheat] ${message}`;
  console.warn(formatted);
}

/**
 * Checks if movement between prev position and next position is plausible
 * given delta time and max allowed speed (e.g. walkSpeed + margin for jump/fall/lag)
 */
export function isMovementPlausible(
  prev: { x: number; y: number; z: number; t: number },
  next: { x: number; y: number; z: number; t: number },
  maxAllowedWalkSpeed: number = 100,
  isTeleport: boolean = false
): boolean {
  if (isTeleport) return true;
  if (!prev || !next) return true;
  const dt = (next.t - prev.t) / 1000; // seconds
  if (dt <= 0) return true; // same frame or out-of-order jitter
  if (dt > 1.5) return true; // lag spike or tab defocus, accept update to avoid permanent freeze desync

  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const dz = next.z - prev.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const calculatedSpeed = dist / dt;

  // maxAllowedWalkSpeed is in studs/sec (1 stud = 0.2 units), convert to units/sec with generous buffer for falls/boosts
  const speedInUnits = (maxAllowedWalkSpeed * 0.2);
  const speedThreshold = Math.max(35, speedInUnits * 3.0 + 30);

  if (calculatedSpeed > speedThreshold && dist > 10) {
    logAntiCheatEvent(`Plausibility check failed: speed ${calculatedSpeed.toFixed(1)} u/s exceeds threshold ${speedThreshold.toFixed(1)} u/s (dist: ${dist.toFixed(1)}, dt: ${dt.toFixed(2)}s)`);
    return false;
  }

  return true;
}

/**
 * Creates a rate limiter function for a maximum number of events per second per key
 */
export function createRateLimiter(maxPerSecond: number = 20) {
  const windowMs = 1000;
  const timestamps: Map<string, number[]> = new Map();

  return (key: string): boolean => {
    const now = Date.now();
    let list = timestamps.get(key) || [];
    list = list.filter(t => now - t < windowMs);

    if (list.length >= maxPerSecond) {
      logAntiCheatEvent(`Rate limit exceeded for key '${key}': ${list.length + 1} events/s (max ${maxPerSecond})`);
      return false;
    }

    list.push(now);
    timestamps.set(key, list);
    return true;
  };
}

/**
 * Performs a basic "trust check" to see if the user session is allowed 
 * to perform sensitive operations.
 */
export function performMiniTrustCheck(user: { isBanned?: boolean; isVerified?: boolean } | null): boolean {
  const currentHostname = window.location.hostname.toLowerCase();
  const envAllowed = String((typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_ALLOWED_DOMAINS) || '')
    .split(',')
    .map(d => d.trim().toLowerCase())
    .filter(Boolean);

  const isKnownPreviewOrHost =
    currentHostname === "localhost" ||
    currentHostname === "127.0.0.1" ||
    currentHostname.endsWith(".run.app") ||
    currentHostname.endsWith("aistudio.google.com") ||
    currentHostname.endsWith("googleusercontent.com") ||
    currentHostname.endsWith(".github.dev") ||
    currentHostname === "brickla.top" ||
    currentHostname.endsWith(".brickla.top") ||
    currentHostname.includes("neocities.org") ||
    envAllowed.some(d => currentHostname === d || currentHostname.endsWith(`.${d}`));

  let isUntrustedCrossOriginEmbed = false;
  try {
    if (window.top && window.top !== window.self) {
      isUntrustedCrossOriginEmbed = !isKnownPreviewOrHost;
    }
  } catch {
    isUntrustedCrossOriginEmbed = !isKnownPreviewOrHost;
  }

  if (isUntrustedCrossOriginEmbed) {
    logAntiCheatEvent(`Trust check failed: Untrusted embedded domain '${currentHostname}'`);
    return false;
  }

  if (!user) {
    logAntiCheatEvent("Trust check failed: No user provided");
    return false;
  }
  
  if (user.isBanned) {
    logAntiCheatEvent("Trust check failed: User is banned");
    return false;
  }

  // Simple integrity check: user must be verified to perform sensitive actions
  if (!user.isVerified) {
    logAntiCheatEvent("Trust check failed: User not verified");
    return false;
  }

  return true;
}
