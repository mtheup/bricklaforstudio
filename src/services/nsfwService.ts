export interface NSFWPrediction {
  className: string;
  probability: number;
}

export interface NSFWCheckResult {
  isSafe: boolean;
  blocked?: boolean;
  reason?: string;
  categoryBlocked?: string | null;
  categories?: string[];
  ageRating?: string;
  moderationError?: boolean;
}

// Memory cache to avoid redundant network calls on identical file
const safetyCache = new Map<string, { result: NSFWCheckResult; timestamp: number }>();
const CACHE_TTL_MS = 60 * 1000; // 1 minute

function getCacheKey(source: File | Blob | string): string {
  if (typeof source === 'string') {
    return source.slice(0, 100) + ':' + source.length;
  }
  if (source instanceof File) {
    return `${source.name}:${source.size}:${source.lastModified}:${source.type}`;
  }
  return `blob:${source.size}:${source.type}`;
}

/**
 * Converts File or Blob into base64 data URI string
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read blob as base64 string'));
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Downscales an image client-side to max 512x512 JPEG before sending to moderation.
 * This shrinks a 5MB payload down to ~35KB, speeding up AI Vision analysis by 20x
 * and eliminating timeout and disconnection errors.
 */
export async function optimizeImageForModeration(source: File | Blob | string): Promise<string> {
  return new Promise((resolve, reject) => {
    let srcUrl = '';
    let shouldRevoke = false;

    if (typeof source === 'string') {
      srcUrl = source;
    } else {
      srcUrl = URL.createObjectURL(source);
      shouldRevoke = true;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const MAX_DIM = 512;
        let width = img.width || 512;
        let height = img.height || 512;

        if (width > MAX_DIM || height > MAX_DIM) {
          if (width > height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');

        if (!ctx) {
          if (shouldRevoke) URL.revokeObjectURL(srcUrl);
          if (typeof source === 'string') return resolve(source);
          return blobToBase64(source).then(resolve).catch(reject);
        }

        // Fill white background for transparent PNGs
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        if (shouldRevoke) URL.revokeObjectURL(srcUrl);
        resolve(dataUrl);
      } catch {
        if (shouldRevoke) URL.revokeObjectURL(srcUrl);
        if (typeof source === 'string') return resolve(source);
        blobToBase64(source).then(resolve).catch(reject);
      }
    };

    img.onerror = () => {
      if (shouldRevoke) URL.revokeObjectURL(srcUrl);
      if (typeof source === 'string') return resolve(source);
      blobToBase64(source).then(resolve).catch(reject);
    };

    img.src = srcUrl;
  });
}

import appConfig from '../config/appConfig';

export const PRIMARY_ASSET_FILTER_ENDPOINT =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_CLOUDFLARE_ASSET_FILTER_URL) ||
  appConfig.apis.primaryAssetFilterUrl;

export const FALLBACK_ASSET_FILTER_ENDPOINT =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FALLBACK_ASSET_FILTER_URL) ||
  appConfig.apis.fallbackAssetFilterUrl;

export const ASSET_FILTER_ENDPOINTS = [PRIMARY_ASSET_FILTER_ENDPOINT, FALLBACK_ASSET_FILTER_ENDPOINT];

/**
 * Internal attempt to check image safety across remote endpoints (api.brickla.top -> api.mtheu.workers.dev).
 * Only fails if all endpoints are unavailable.
 */
async function sendSafetyCheck(
  optimizedDataUrl: string,
  filename: string,
  lang: 'pt' | 'en'
): Promise<NSFWCheckResult> {
  const isPt = lang !== 'en';
  const unavailableMsg = isPt
    ? 'Subir imagens está temporariamente indisponível.'
    : 'Uploading images is temporarily unavailable.';

  const payload = {
    image: optimizedDataUrl,
    filename,
    lang
  };

  let lastError: any = null;

  for (const endpoint of ASSET_FILTER_ENDPOINTS) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        console.warn(`Asset filter API [${endpoint}] returned HTTP ${response.status}. Trying next alternative...`);
        continue;
      }

      const data = await response.json();

      if (data.moderationError === true || typeof data.isSafe !== 'boolean') {
        console.warn(`Asset filter API [${endpoint}] reported moderation error. Trying next alternative...`);
        lastError = data.reason || unavailableMsg;
        continue;
      }

      if (data.isSafe === true && data.blocked !== true) {
        return {
          isSafe: true,
          blocked: false,
          ageRating: data.ageRating || '6+',
          reason: data.reason
        };
      }

      // Check if the block was solely due to a 6+ child age rating rather than actual explicit NSFW/gore
      const reasonLower = (data.reason || '').toLowerCase();
      const isOnlyChildAgeRating = 
        data.categoryBlocked === 'age_rating' ||
        data.categoryBlocked === 'AgeRating' ||
        data.categoryBlocked === 'rating' ||
        reasonLower.includes('6 anos') ||
        reasonLower.includes('crianças') ||
        reasonLower.includes('toddler') ||
        reasonLower.includes('children');

      const isExplicitContent =
        data.categoryBlocked === 'nsfw' ||
        data.categoryBlocked === 'porn' ||
        data.categoryBlocked === 'gore' ||
        data.categoryBlocked === 'nudity' ||
        data.categoryBlocked === 'sexual' ||
        reasonLower.includes('nudez') ||
        reasonLower.includes('pornogra') ||
        reasonLower.includes('sexual') ||
        reasonLower.includes('gore') ||
        reasonLower.includes('sangue');

      if (isOnlyChildAgeRating && !isExplicitContent) {
        return {
          isSafe: true,
          blocked: false,
          ageRating: data.ageRating || '13+',
          reason: data.reason
        };
      }

      return {
        isSafe: false,
        blocked: true,
        categoryBlocked: data.categoryBlocked || 'UnsafeContent',
        categories: data.categories || [],
        reason: data.reason || (isPt ? 'Imagem bloqueada pelo filtro.' : 'Image blocked.')
      };
    } catch (err: any) {
      clearTimeout(timeoutId);
      console.warn(`Asset filter API [${endpoint}] failed:`, err?.message || err);
      lastError = err;
    }
  }

  // If all endpoints failed
  return {
    isSafe: false,
    blocked: true,
    moderationError: true,
    reason: typeof lastError === 'string' ? lastError : unavailableMsg
  };
}

/**
 * Checks image safety using primary and fallback endpoints (https://api.brickla.top/assetfilter -> https://api.mtheu.workers.dev/assetfilter).
 * Uses automatic client-side optimization and fallback failover for ultra-fast, robust checks.
 */
export async function checkImageSafety(
  source: File | Blob | string,
  lang: 'pt' | 'en' = 'pt'
): Promise<NSFWCheckResult> {
  const isPt = lang !== 'en';
  const unavailableMsg = isPt
    ? 'Subir imagens está temporariamente indisponível.'
    : 'Uploading images is temporarily unavailable.';

  // Check cache first
  const cacheKey = getCacheKey(source);
  const cached = safetyCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
    return cached.result;
  }

  // Max 10MB original limit
  if (source instanceof Blob && source.size > 10 * 1024 * 1024) {
    const res: NSFWCheckResult = {
      isSafe: false,
      blocked: true,
      categoryBlocked: 'ImageTooLarge',
      reason: isPt ? 'A imagem excede o tamanho máximo permitido.' : 'Image exceeds the maximum allowed size.'
    };
    return res;
  }

  try {
    let filename = 'upload.png';
    if (source instanceof File && source.name) {
      filename = source.name;
    }

    // Convert and compress to lightweight preview (512x512) for fast AI moderation
    const optimizedDataUrl = await optimizeImageForModeration(source);

    let result: NSFWCheckResult;
    try {
      result = await sendSafetyCheck(optimizedDataUrl, filename, lang);
    } catch (firstErr) {
      console.warn('First safety check attempt failed, retrying once...', firstErr);
      // Retry once in case of temporary network glitch
      result = await sendSafetyCheck(optimizedDataUrl, filename, lang);
    }

    // Cache successful verification
    safetyCache.set(cacheKey, { result, timestamp: Date.now() });
    return result;

  } catch (err: any) {
    console.error('Remote asset filter error:', err);
    return {
      isSafe: false,
      blocked: true,
      moderationError: true,
      reason: unavailableMsg
    };
  }
}
