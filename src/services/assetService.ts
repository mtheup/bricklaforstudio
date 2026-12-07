import { doc, getDoc, getDocs, collection, query, where, limit } from 'firebase/firestore';
import { db } from '../firebase';
import { Asset, Avatar, Block, DEFAULT_GUEST_AVATAR, UploadedAsset } from '../types';
import { isAssetPendingApproval, isValidUrl } from '../utils';

export interface ResolvedHat {
  id: string;
  name: string;
  imageUrl: string;
  modelUrl?: string | null;
  modelData?: Block[] | null;
  modelScale?: [number, number, number];
  modelOffset?: [number, number, number];
  modelRotation?: [number, number, number];
}

export interface ResolvedAvatar {
  headColor: string;
  torsoColor: string;
  leftArmColor?: string;
  rightArmColor?: string;
  leftLegColor?: string;
  rightLegColor?: string;
  legsColor: string;
  wornHats: ResolvedHat[];
  shirtUrl?: string;
  tshirtUrl?: string;
  shirtV2Url?: string;
  faceUrl?: string;
  hatModel?: Block[] | null;
  hatModelUrl?: string | null;
  hatModelScale?: [number, number, number] | null;
  hatModelOffset?: [number, number, number] | null;
  hatModelRotation?: [number, number, number] | null;
}

// Global in-memory asset cache to avoid repeated Firestore reads
const assetCache = new Map<string, Asset>();

// Preset hats mapping for instant local resolution
const HAT_PRESETS: Record<string, ResolvedHat> = {
  fedora: {
    id: 'fedora',
    name: 'Black Fedora',
    imageUrl: '',
    modelUrl: 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/Duck/glTF-Binary/Duck.glb'
  },
  cap: {
    id: 'cap',
    name: 'Baseball Cap',
    imageUrl: '',
    modelUrl: ''
  },
  crown: {
    id: 'crown',
    name: 'Golden Crown',
    imageUrl: '',
    modelUrl: ''
  }
};

/**
 * Get an asset from cache or fetch from Firestore
 */
export async function getAssetById(id: string): Promise<Asset | null> {
  if (!id || id === 'none') return null;

  const trimmed = id.trim();
  if (!trimmed) return null;

  // Check cache first
  if (assetCache.has(trimmed)) {
    return assetCache.get(trimmed)!;
  }

  // Check sequentialId if numeric
  const numId = parseInt(trimmed, 10);
  if (!isNaN(numId) && numId.toString() === trimmed) {
    try {
      const q = query(collection(db, 'assets'), where('sequentialId', '==', numId), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const asset = { id: snap.docs[0].id, ...snap.docs[0].data() } as Asset;
        assetCache.set(trimmed, asset);
        if (asset.id) assetCache.set(asset.id, asset);
        return asset;
      }
    } catch (e) {
      console.warn("Error fetching asset by sequentialId:", trimmed, e);
    }
  }

  // Fetch doc by ID from Firestore
  try {
    const docRef = doc(db, 'assets', trimmed);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const asset = { id: snap.id, ...snap.data() } as Asset;
      assetCache.set(trimmed, asset);
      return asset;
    }
  } catch (e) {
    console.warn("Error fetching asset by doc ID:", trimmed, e);
  }

  return null;
}

// Global cache for uploaded assets (images, audio, 3D models)
const uploadedAssetCache = new Map<string, UploadedAsset>();

/**
 * Resolve an uploaded media asset (sound, music, image, 3d model) by sequential ID, numeric ID, or doc ID
 */
export async function resolveUploadedAssetById(idOrRef: string | number | null | undefined): Promise<UploadedAsset | null> {
  if (idOrRef === null || idOrRef === undefined) return null;
  const raw = String(idOrRef).trim();
  if (!raw) return null;

  // Reject direct URLs and any protocol prefixes (e.g. http://, https://, data:, or any ://) - strictly accept raw Asset IDs only
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:') || raw.includes('://')) {
    return null;
  }

  const cleanId = raw.replace(/[#\s]/g, '').trim();
  if (!cleanId) return null;

  // Check cache first
  if (uploadedAssetCache.has(cleanId)) {
    return uploadedAssetCache.get(cleanId)!;
  }

  // 1. Try numeric sequentialId
  const numId = parseInt(cleanId, 10);
  if (!isNaN(numId) && numId.toString() === cleanId) {
    try {
      const q = query(collection(db, 'uploaded_assets'), where('sequentialId', '==', numId), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const asset = { id: snap.docs[0].id, ...snap.docs[0].data() } as UploadedAsset;
        uploadedAssetCache.set(cleanId, asset);
        if (asset.id) uploadedAssetCache.set(asset.id, asset);
        return asset;
      }
    } catch (e) {
      console.warn("Error fetching uploaded asset by sequentialId:", cleanId, e);
    }
  }

  // 2. Try doc ID
  try {
    const docRef = doc(db, 'uploaded_assets', cleanId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const asset = { id: snap.id, ...snap.data() } as UploadedAsset;
      uploadedAssetCache.set(cleanId, asset);
      if (asset.sequentialId) uploadedAssetCache.set(asset.sequentialId.toString(), asset);
      return asset;
    }
  } catch (e) {
    console.warn("Error fetching uploaded asset by doc ID:", cleanId, e);
  }

  return null;
}

/**
 * Pre-populate uploaded asset cache
 */
export function populateUploadedAssetCache(assets: UploadedAsset[]) {
  for (const asset of assets) {
    if (asset.id) uploadedAssetCache.set(asset.id, asset);
    if (asset.sequentialId) uploadedAssetCache.set(asset.sequentialId.toString(), asset);
  }
}

/**
 * Pre-populate asset cache with known assets (e.g. from catalog or inventory fetch)
 */
export function populateAssetCache(assets: Asset[]) {
  for (const asset of assets) {
    if (asset.id) assetCache.set(asset.id, asset);
    if (asset.sequentialId) assetCache.set(asset.sequentialId.toString(), asset);
  }
}

/**
 * Converts raw Asset into a ResolvedHat
 */
export function assetToResolvedHat(asset: Asset, idOverride?: string): ResolvedHat {
  return {
    id: asset.id || idOverride || '',
    name: asset.name,
    imageUrl: asset.imageUrl,
    modelUrl: asset.modelUrl || null,
    modelData: asset.modelData || null,
    modelScale: asset.modelScale || [1, 1, 1],
    modelOffset: asset.modelOffset || [0, 0, 0],
    modelRotation: asset.modelRotation || [0, 0, 0]
  };
}

/**
 * Asynchronously resolves a player's ID-only Avatar into a full ResolvedAvatar
 */
export async function resolveAvatar(avatar: Avatar | null | undefined): Promise<ResolvedAvatar> {
  const defaultHead = '#FFFFFF';
  const defaultTorso = '#1B1B1B';
  const defaultLegs = '#F59E0B';

  if (!avatar) {
    return resolveAvatar(DEFAULT_GUEST_AVATAR);
  }

  // Collect hat IDs
  const hatIds: string[] = [];

  if (Array.isArray(avatar.wornHats)) {
    for (const item of avatar.wornHats) {
      if (typeof item === 'string' && item && item !== 'none') {
        hatIds.push(item);
      }
    }
  }

  // Check hat/hatId field if wornHats was empty
  if (hatIds.length === 0) {
    const singleHat = avatar.hat || avatar.hatId;
    if (singleHat && singleHat !== 'none') {
      hatIds.push(singleHat);
    }
  }

  // Limit to 3 hats
  const finalHatIds = hatIds.slice(0, 3);

  // Resolve hats
  const resolvedHats: ResolvedHat[] = [];
  for (const hatId of finalHatIds) {
    if (HAT_PRESETS[hatId.toLowerCase()]) {
      resolvedHats.push(HAT_PRESETS[hatId.toLowerCase()]);
      continue;
    }
    const asset = await getAssetById(hatId);
    if (asset) {
      if (isAssetPendingApproval(asset)) {
        continue;
      }
      resolvedHats.push(assetToResolvedHat(asset, hatId));
    }
  }

  // Resolve tshirt (front torso graphic)
  let tshirtUrl = avatar.tshirtUrl && isValidUrl(avatar.tshirtUrl) ? avatar.tshirtUrl : '';
  const tshirtId = avatar.tshirt || avatar.tshirtId;
  if (tshirtId) {
    const tshirtAsset = await getAssetById(tshirtId);
    if (tshirtAsset && !isAssetPendingApproval(tshirtAsset) && tshirtAsset.imageUrl && isValidUrl(tshirtAsset.imageUrl)) {
      tshirtUrl = tshirtAsset.imageUrl;
    } else if (tshirtAsset && isAssetPendingApproval(tshirtAsset)) {
      tshirtUrl = '';
    }
  }

  // Resolve shirtV2 (complete shirt wrapping torso + arms)
  let shirtV2Url = avatar.shirtV2Url && isValidUrl(avatar.shirtV2Url) ? avatar.shirtV2Url : '';
  const shirtV2Id = avatar.shirtV2 || avatar.shirtV2Id;
  if (shirtV2Id) {
    const shirtV2Asset = await getAssetById(shirtV2Id);
    if (shirtV2Asset && !isAssetPendingApproval(shirtV2Asset) && shirtV2Asset.imageUrl && isValidUrl(shirtV2Asset.imageUrl)) {
      shirtV2Url = shirtV2Asset.imageUrl;
    } else if (shirtV2Asset && isAssetPendingApproval(shirtV2Asset)) {
      shirtV2Url = '';
    }
  }

  // Resolve legacy shirt (avatar.shirt / avatar.shirtId / avatar.shirtUrl)
  let shirtUrl = avatar.shirtUrl && isValidUrl(avatar.shirtUrl) ? avatar.shirtUrl : '';
  const legacyShirtId = avatar.shirt || avatar.shirtId;
  if (legacyShirtId) {
    const shirtAsset = await getAssetById(legacyShirtId);
    if (shirtAsset && !isAssetPendingApproval(shirtAsset) && shirtAsset.imageUrl && isValidUrl(shirtAsset.imageUrl)) {
      if (shirtAsset.type === 'shirtv2') {
        if (!shirtV2Url) shirtV2Url = shirtAsset.imageUrl;
        shirtUrl = '';
      } else {
        shirtUrl = shirtAsset.imageUrl;
      }
    } else if (shirtAsset && isAssetPendingApproval(shirtAsset)) {
      shirtUrl = '';
    }
  }

  // Resolve face
  let faceUrl = (avatar.faceUrl && isValidUrl(avatar.faceUrl)) ? avatar.faceUrl : 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png';
  const faceId = avatar.face || avatar.faceId;
  if (faceId) {
    const faceAsset = await getAssetById(faceId);
    if (faceAsset && !isAssetPendingApproval(faceAsset) && faceAsset.imageUrl && isValidUrl(faceAsset.imageUrl)) {
      faceUrl = faceAsset.imageUrl;
    }
  }

  // Fallback wrapping for direct top-level hat models (GLB or voxel modelData)
  const safeDirectHatModelUrl = avatar.hatModelUrl && isValidUrl(avatar.hatModelUrl) ? avatar.hatModelUrl : null;
  if (resolvedHats.length === 0 && (safeDirectHatModelUrl || (avatar.hatModel && avatar.hatModel.length > 0))) {
    resolvedHats.push({
      id: 'custom_direct_hat',
      name: 'Direct Hat',
      imageUrl: '',
      modelUrl: safeDirectHatModelUrl,
      modelData: avatar.hatModel || null,
      modelScale: avatar.hatModelScale || [1, 1, 1],
      modelOffset: avatar.hatModelOffset || [0, 0, 0],
      modelRotation: avatar.hatModelRotation || [0, 0, 0]
    });
  }

  const headColor = avatar.headColor || defaultHead;
  const legsColor = avatar.legsColor || defaultLegs;

  return {
    headColor,
    torsoColor: avatar.torsoColor || defaultTorso,
    legsColor,
    leftArmColor: avatar.leftArmColor || headColor,
    rightArmColor: avatar.rightArmColor || headColor,
    leftLegColor: avatar.leftLegColor || legsColor,
    rightLegColor: avatar.rightLegColor || legsColor,
    wornHats: resolvedHats,
    shirtUrl,
    tshirtUrl,
    shirtV2Url,
    faceUrl,
    hatModel: avatar.hatModel || null,
    hatModelUrl: avatar.hatModelUrl || null,
    hatModelScale: avatar.hatModelScale || null,
    hatModelOffset: avatar.hatModelOffset || null,
    hatModelRotation: avatar.hatModelRotation || null
  };
}

/**
 * Resolves a Brickla asset reference into a media/texture/model URL.
 *
 * Supported formats in scripts:
 *   - "1/<numericAssetId>" -> User/Game Library (uploaded_assets)
 *   - "2/<numericAssetId>" -> Brickla Catalog (assets)
 *   - "<numericId>"        -> Bare numeric ID treated as library "1/<id>"
 *   - "https://..."        -> Optional advanced escape URL
 *
 * NOTE: Letters in IDs are NOT accepted in scripts.
 */
export async function resolveBricklaAsset(ref: string | number | null | undefined): Promise<string | null> {
  if (ref === null || ref === undefined) return null;
  const raw = String(ref).trim();
  if (!raw) return null;

  // Allow safe direct URLs only (reject javascript:, vbscript:, data:text/html, data:image/svg+xml, etc.)
  if (/^(https?:|data:|blob:|javascript:|vbscript:)/i.test(raw) || raw.includes('://')) {
    return isValidUrl(raw) ? raw : null;
  }

  // Strip leading '#' if present
  const clean = raw.replace(/^#/, '').trim();

  let source: 'library' | 'catalog' = 'library';
  let idPart = clean;

  if (clean.startsWith('1/')) {
    source = 'library';
    idPart = clean.slice(2).trim();
  } else if (clean.startsWith('2/')) {
    source = 'catalog';
    idPart = clean.slice(2).trim();
  }

  // "Dont accept letters in IDs in scripts"
  // The ID portion MUST contain only digits!
  if (!/^\d+$/.test(idPart)) {
    return null;
  }

  if (source === 'catalog') {
    try {
      const asset = await getAssetById(idPart);
      if (asset) {
        return asset.imageUrl || asset.modelUrl || (asset as any).url || null;
      }
    } catch (e) {
      console.warn('[AssetService] Error resolving catalog asset:', idPart, e);
    }
    return null;
  } else {
    try {
      const uploaded = await resolveUploadedAssetById(idPart);
      if (uploaded?.url) {
        return uploaded.url;
      }
    } catch (e) {
      console.warn('[AssetService] Error resolving library asset:', idPart, e);
    }
    return null;
  }
}

