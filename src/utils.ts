import { UserProfile, Asset } from './types';
import { 
  filterBadWordsSync, 
  isTextAppropriateSync
} from './services/filterService';
import { db } from './firebase';
import { doc, runTransaction } from 'firebase/firestore';

export * from './services/filterService';

export const sanitizeForFirestore = (data: any): any => {
  if (data === null || typeof data !== "object") return data;
  if (Array.isArray(data)) return data.map(sanitizeForFirestore);

  const clean: any = {};
  for (const key in data) {
    if (data[key] !== undefined) {
      clean[key] = sanitizeForFirestore(data[key]);
    }
  }
  return clean;
};

export const getNextId = async (counterName: string) => {
  const counterRef = doc(db, "counters", counterName);
  try {
    return await runTransaction(db, async (transaction) => {
      const counterDoc = await transaction.get(counterRef);
      if (!counterDoc.exists()) {
        transaction.set(counterRef, { count: 1 });
        return 1;
      } else {
        const newCount = (counterDoc.data().count || 0) + 1;
        transaction.update(counterRef, { count: newCount });
        return newCount;
      }
    });
  } catch (err) {
    console.error(`Error getting next ${counterName} ID:`, err);
    return Date.now();
  }
};

/**
 * Formats a number of Parts into a clean abbreviated string (e.g., 1500 -> 1.5K, 1000000 -> 1M)
 */
export const formatParts = (num: number | undefined | null): string => {
  if (num === undefined || num === null || isNaN(num)) return '0';
  if (!isFinite(num)) return '∞';
  if (num >= 1_000_000_000_000) {
    return (num / 1_000_000_000_000).toFixed(1).replace(/\.0$/, '') + 'T';
  }
  if (num >= 1_000_000_000) {
    return (num / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + 'B';
  }
  if (num >= 1_000_000) {
    return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  }
  if (num >= 1_000) {
    return (num / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return Math.floor(num).toString();
};

export const isTextAppropriate = (text: string): boolean => {
  return isTextAppropriateSync(text);
};

export const filterBadWords = (text: string): string => {
  return filterBadWordsSync(text);
};

export const validateItemName = (name: string, maxLength: number = 50): string | null => {
  if (!name || name.trim().length === 0) return 'Name cannot be empty.';
  if (name.length > maxLength) return `Name cannot exceed ${maxLength} characters.`;
  if (!isTextAppropriateSync(name)) return 'Name contains disallowed words or sensitive information.';
  return null;
};

/**
 * Calculates whether an account is under 13 years old (-13).
 * Accounts without a confirmed birthday >= 13 are treated as -13 for child safety.
 */
export function isAccountUnder13(birthday?: string | null): boolean {
  if (!birthday || !birthday.trim()) return true;
  try {
    const birthDate = new Date(birthday.trim() + "T00:00:00");
    if (isNaN(birthDate.getTime())) return true;

    const today = new Date();
    const ageThreshold = new Date(birthDate);
    ageThreshold.setFullYear(birthDate.getFullYear() + 13);

    return today < ageThreshold;
  } catch (e) {
    return true;
  }
}

export function isAccount13Plus(birthday?: string | null): boolean {
  return !isAccountUnder13(birthday);
}

/**
 * Helper to determine if a user owns an asset, handling original IDs fallback gracefully
 */
export function isAssetOwned(profile: UserProfile | null | undefined, asset: Asset | null | undefined): boolean {
  if (!profile || !asset) return false;
  if (!profile.inventory) return false;

  // 1. Direct ownership
  if (asset.id && profile.inventory.includes(asset.id)) return true;

  // 2. Creator automatically owns it
  if (asset.creatorId === profile.uid) return true;

  // 3. Fallback for re-created asset IDs
  const oldIds = [
    "ubJdn4JxMBeIiT89JsI1", // 1
    "RdckfJq4CbcVi2Ca5Hs6", // 2
    "nwnDuOZn8Iy3psCNugQZ", // 3
    "aWzqDNBIIst3yl12oa7h", // 4
    "WgI7QVjJtJx312XYZf2l", // 5
    "SNmyNkmI2OJdxbUh4Nav", // 6
    "aYlcgsXUrK0UhBxCwZux", // 7
    "i6KfHz31ES4lbL2OC1vl", // 8
    "VvV23aiafxaRCQoSrJFR", // 9
    "1TaxQau3aTivphYBmE9p", // 10
    "QksszlUrH4qN4aFNhlx4", // 11
    "9tZFmdVra6w2jmYKbHSj", // 12
    "uFL5jt531v4B6pxMmbd8", // 13
    "UC86YPxxWS94GMoIiT8L", // 14
    "3A4pnfXVCLq2BsDa9kZX", // 15
    "IhLMz9s8fg3AuD0ABV21", // 16
    "3zSMhDClVYXMHjLdFabF"  // 17
  ];

  if (asset.sequentialId) {
    const oldIdForThisSeqId = oldIds[asset.sequentialId - 1];
    if (oldIdForThisSeqId && profile.inventory.includes(oldIdForThisSeqId)) {
      return true;
    }
  }

  return false;
}

import appConfig from './config/appConfig';

export const USER_FALLBACK_AVATAR_IMAGE = appConfig.assets.defaultAvatarPlaceholder;

export const GAME_COVER_PLACEHOLDERS = appConfig.assets.defaultGameCovers;

export const getGameThumbnail = (
  thumbnail?: string | null,
  idOrSeq?: string | number
): string => {
  if (
    thumbnail &&
    thumbnail.trim() !== '' &&
    !thumbnail.includes('exampleunkown_q1ne2w.png')
  ) {
    return thumbnail;
  }
  let index = 0;
  if (typeof idOrSeq === 'number') {
    index = Math.abs(idOrSeq) % GAME_COVER_PLACEHOLDERS.length;
  } else if (typeof idOrSeq === 'string' && idOrSeq.length > 0) {
    let hash = 0;
    for (let i = 0; i < idOrSeq.length; i++) {
      hash = (hash << 5) - hash + idOrSeq.charCodeAt(i);
      hash |= 0;
    }
    index = Math.abs(hash) % GAME_COVER_PLACEHOLDERS.length;
  }
  return GAME_COVER_PLACEHOLDERS[index];
};

/**
 * Helper to determine if an asset is pending moderation approval
 */
export function isAssetPendingApproval(asset: Asset | null | undefined): boolean {
  if (!asset) return false;
  if (asset.isApproved === false) return true;
  if (asset.isApproved === true) return false;
  if (asset.isModerated === true) return true;
  if (asset.moderationStatus === 'pending_co_approval' || asset.moderationStatus === 'pending') return true;
  if ((asset as any).status === 'pending') return true;
  if ((asset as any).isPending) return true;
  return false;
}

export const getGuestUid = (): string => {
  let uid = localStorage.getItem("brickla_guest_uid");
  if (!uid) {
    uid = `guest_${Math.random().toString(36).substring(2, 8)}`;
    localStorage.setItem("brickla_guest_uid", uid);
  }
  return uid;
};

import { Block, Avatar, DEFAULT_GUEST_AVATAR } from './types';

export function getFolderDescendantIds(blocks: Block[], folderId: string): string[] {
  const result: string[] = [];
  const queue: string[] = [folderId];
  const visited = new Set<string>([folderId]);
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const b of blocks) {
      if (b.parentId === currentId && !visited.has(b.id)) {
        visited.add(b.id);
        result.push(b.id);
        queue.push(b.id);
      }
    }
  }
  return result;
}

export function getFolderPartDescendants(blocks: Block[], folderId: string): Block[] {
  const descIds = new Set(getFolderDescendantIds(blocks, folderId));
  return blocks.filter(b => descIds.has(b.id) && (!b.type || b.type === 'Part'));
}

export function getFolderCenterAndBounds(blocks: Block[], folderId: string): {
  center: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  hasParts: boolean;
} {
  const parts = getFolderPartDescendants(blocks, folderId);
  const folder = blocks.find(b => b.id === folderId);
  if (parts.length === 0) {
    const fx = folder?.x ?? 0;
    const fy = folder?.y ?? 0;
    const fz = folder?.z ?? 0;
    return {
      center: [fx, fy, fz],
      min: [fx - 0.5, fy - 0.5, fz - 0.5],
      max: [fx + 0.5, fy + 0.5, fz + 0.5],
      size: [1, 1, 1],
      hasParts: false
    };
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of parts) {
    const sx = (p.scale?.[0] ?? 1) / 2;
    const sy = (p.scale?.[1] ?? 1) / 2;
    const sz = (p.scale?.[2] ?? 1) / 2;
    if (p.x - sx < minX) minX = p.x - sx;
    if (p.y - sy < minY) minY = p.y - sy;
    if (p.z - sz < minZ) minZ = p.z - sz;
    if (p.x + sx > maxX) maxX = p.x + sx;
    if (p.y + sy > maxY) maxY = p.y + sy;
    if (p.z + sz > maxZ) maxZ = p.z + sz;
  }
  const cx = Number(((minX + maxX) / 2).toFixed(3));
  const cy = Number(((minY + maxY) / 2).toFixed(3));
  const cz = Number(((minZ + maxZ) / 2).toFixed(3));
  return {
    center: [cx, cy, cz],
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [Math.max(0.2, maxX - minX), Math.max(0.2, maxY - minY), Math.max(0.2, maxZ - minZ)],
    hasParts: true
  };
}

export function createNpcFolderBlocks(
  centerX: number,
  centerY: number,
  centerZ: number,
  options?: {
    name?: string;
    variant?: 'npc' | 'zombie' | 'soldier';
    avatar?: Avatar;
    parentId?: string;
    anchored?: boolean;
    solid?: boolean;
  }
): { folderId: string; blocks: Block[] } {
  const variant = options?.variant || 'npc';
  let baseAvatar: Avatar = { ...DEFAULT_GUEST_AVATAR };
  if (variant === 'zombie') {
    baseAvatar = {
      headColor: '#4d7c0f',
      torsoColor: '#3f6212',
      leftArmColor: '#4d7c0f',
      rightArmColor: '#4d7c0f',
      leftLegColor: '#1e3a8a',
      rightLegColor: '#1e3a8a',
      legsColor: '#1e3a8a',
    };
  } else if (variant === 'soldier') {
    baseAvatar = {
      headColor: '#fcd34d',
      torsoColor: '#14532d',
      leftArmColor: '#14532d',
      rightArmColor: '#14532d',
      leftLegColor: '#1f2937',
      rightLegColor: '#1f2937',
      legsColor: '#1f2937',
    };
  }
  if (options?.avatar) {
    baseAvatar = { ...baseAvatar, ...options.avatar };
  }

  const folderId = Math.random().toString(36).substr(2, 9);
  const anchored = options?.anchored ?? true;
  const solid = options?.solid ?? true;
  const folderName = options?.name || (variant === 'zombie' ? 'Zombie' : variant === 'soldier' ? 'Soldier' : 'NPC');

  const folderBlock: Block = {
    id: folderId,
    name: folderName,
    type: 'Folder',
    parentId: options?.parentId || 'Workspace',
    x: centerX,
    y: centerY,
    z: centerZ,
    color: baseAvatar.torsoColor || '#1B1B1B',
    anchored,
    solid,
    isNpc: true,
    npcAvatar: baseAvatar,
  };

  const headBlock: Block = {
    id: Math.random().toString(36).substr(2, 9),
    name: 'Head',
    type: 'Part',
    parentId: folderId,
    shape: 'head',
    npcRole: 'head',
    x: centerX,
    y: Number((centerY + 1.9).toFixed(3)),
    z: centerZ,
    scale: [1.2, 1.0, 1.2],
    rotation: [0, 0, 0],
    color: baseAvatar.headColor || '#FFFFFF',
    anchored,
    solid,
    material: 'plastic',
  };

  const torsoBlock: Block = {
    id: Math.random().toString(36).substr(2, 9),
    name: 'Torso',
    type: 'Part',
    parentId: folderId,
    shape: 'cube',
    npcRole: 'torso',
    x: centerX,
    y: Number((centerY + 0.5).toFixed(3)),
    z: centerZ,
    scale: [2.0, 1.8, 1.0],
    rotation: [0, 0, 0],
    color: baseAvatar.torsoColor || '#1B1B1B',
    anchored,
    solid,
    material: 'plastic',
  };

  const leftArmBlock: Block = {
    id: Math.random().toString(36).substr(2, 9),
    name: 'Left Arm',
    type: 'Part',
    parentId: folderId,
    shape: 'cube',
    npcRole: 'left_arm',
    x: Number((centerX - 1.5).toFixed(3)),
    y: Number((centerY + 0.55).toFixed(3)),
    z: centerZ,
    scale: [1.0, 1.7, 1.0],
    rotation: [0, 0, 0],
    color: baseAvatar.leftArmColor || baseAvatar.headColor || '#FFFFFF',
    anchored,
    solid,
    material: 'plastic',
  };

  const rightArmBlock: Block = {
    id: Math.random().toString(36).substr(2, 9),
    name: 'Right Arm',
    type: 'Part',
    parentId: folderId,
    shape: 'cube',
    npcRole: 'right_arm',
    x: Number((centerX + 1.5).toFixed(3)),
    y: Number((centerY + 0.55).toFixed(3)),
    z: centerZ,
    scale: [1.0, 1.7, 1.0],
    rotation: [0, 0, 0],
    color: baseAvatar.rightArmColor || baseAvatar.headColor || '#FFFFFF',
    anchored,
    solid,
    material: 'plastic',
  };

  const leftLegBlock: Block = {
    id: Math.random().toString(36).substr(2, 9),
    name: 'Left Leg',
    type: 'Part',
    parentId: folderId,
    shape: 'cube',
    npcRole: 'left_leg',
    x: Number((centerX - 0.5).toFixed(3)),
    y: Number((centerY - 1.25).toFixed(3)),
    z: centerZ,
    scale: [1.0, 1.7, 1.0],
    rotation: [0, 0, 0],
    color: baseAvatar.leftLegColor || baseAvatar.legsColor || '#F97316',
    anchored,
    solid,
    material: 'plastic',
  };

  const rightLegBlock: Block = {
    id: Math.random().toString(36).substr(2, 9),
    name: 'Right Leg',
    type: 'Part',
    parentId: folderId,
    shape: 'cube',
    npcRole: 'right_leg',
    x: Number((centerX + 0.5).toFixed(3)),
    y: Number((centerY - 1.25).toFixed(3)),
    z: centerZ,
    scale: [1.0, 1.7, 1.0],
    rotation: [0, 0, 0],
    color: baseAvatar.rightLegColor || baseAvatar.legsColor || '#F97316',
    anchored,
    solid,
    material: 'plastic',
  };

  return {
    folderId,
    blocks: [folderBlock, headBlock, torsoBlock, leftArmBlock, rightArmBlock, leftLegBlock, rightLegBlock]
  };
}

export const isValidUrl = (url?: string | null): boolean => {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('//')) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../')) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|bmp|ico)(?:;base64)?,/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'blob:';
  } catch {
    return false;
  }
};


