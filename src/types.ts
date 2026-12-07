export interface GameServerPlayer {
  uid: string;
  displayName: string;
  avatar?: Avatar;
}

export interface GameServer {
  id: string;
  gameId: string;
  peerId: string;
  hostUid: string;
  hostDisplayName: string;
  maxPlayers: number;
  currentPlayers: number;
  players: GameServerPlayer[];
  lastHeartbeat: number;
  createdAt: number;
  hostEpoch?: number;
}

export interface WornHat {
  id: string;
  name: string;
  imageUrl: string;
  modelUrl?: string | null;
  modelData?: Block[] | null;
  modelScale?: [number, number, number];
  modelOffset?: [number, number, number];
  modelRotation?: [number, number, number];
}

export interface Avatar {
  headColor: string;
  torsoColor: string;
  leftArmColor?: string;
  rightArmColor?: string;
  leftLegColor?: string;
  rightLegColor?: string;
  legsColor: string;
  hat?: string; // Asset ID or 'none'
  hatId?: string;
  face?: string; // Asset ID
  shirt?: string; // Asset ID
  shirtId?: string;
  tshirt?: string;
  tshirtId?: string;
  tshirtUrl?: string;
  shirtV2?: string;
  shirtV2Id?: string;
  shirtV2Url?: string;
  faceId?: string;
  shirtUrl?: string; // Fallback texture URL
  faceUrl?: string; // Fallback texture URL
  wornHats?: string[]; // Array of Asset IDs (e.g. ["id1", "id2"])
  hatModel?: Block[] | null;
  hatModelUrl?: string | null;
  hatModelScale?: [number, number, number] | null;
  hatModelOffset?: [number, number, number] | null;
  hatModelRotation?: [number, number, number] | null;
}

export const DEFAULT_GUEST_AVATAR: Avatar = {
  leftArmColor: "#FFFFFF",
  legsColor: "#F59E0B",
  rightLegColor: "#F97316",
  shirtUrl: "https://res.cloudinary.com/dpa0gyvup/image/upload/v1781170281/echk9nb5i74imeydwb9g.png",
  wornHats: [
    "1O25tbzpDwxyGjhWxZE5"
  ],
  rightArmColor: "#FFFFFF",
  headColor: "#FFFFFF",
  torsoColor: "#1B1B1B",
  leftLegColor: "#F97316",
  hat: "1O25tbzpDwxyGjhWxZE5"
};

export function buildShirtV2MannequinAvatar(shirtV2Url: string): Avatar {
  return {
    headColor: DEFAULT_GUEST_AVATAR.headColor,
    torsoColor: DEFAULT_GUEST_AVATAR.torsoColor,
    leftArmColor: DEFAULT_GUEST_AVATAR.leftArmColor,
    rightArmColor: DEFAULT_GUEST_AVATAR.rightArmColor,
    leftLegColor: DEFAULT_GUEST_AVATAR.leftLegColor,
    rightLegColor: DEFAULT_GUEST_AVATAR.rightLegColor,
    legsColor: DEFAULT_GUEST_AVATAR.legsColor,
    hat: 'none',
    wornHats: [],
    shirtUrl: '',
    tshirtUrl: '',
    shirtV2Url: shirtV2Url || '',
    faceUrl: ''
  };
}

export function buildHatMannequinAvatar(hat: {
  modelData?: Block[] | null;
  modelUrl?: string | null;
  modelScale?: [number, number, number] | null;
  modelOffset?: [number, number, number] | null;
  modelRotation?: [number, number, number] | null;
}): Avatar {
  return {
    headColor: '#E5E5E5',
    torsoColor: '#cc0000',
    leftArmColor: '#E5E5E5',
    rightArmColor: '#E5E5E5',
    leftLegColor: '#1B1B1B',
    rightLegColor: '#1B1B1B',
    legsColor: '#1B1B1B',
    hat: 'none',
    wornHats: [],
    shirtUrl: '',
    tshirtUrl: '',
    shirtV2Url: '',
    faceUrl: '',
    hatModel: hat.modelData || null,
    hatModelUrl: hat.modelUrl || '',
    hatModelScale: hat.modelScale || [1, 1, 1],
    hatModelOffset: hat.modelOffset || [0, 0, 0],
    hatModelRotation: hat.modelRotation || [0, 0, 0]
  };
}

export interface Asset {
  id?: string;
  sequentialId?: number;
  name: string;
  type: 'hat' | 'face' | 'tshirt' | 'shirtv2' | 'shirt' | 'gear' | 'other';
  creator: string;
  creatorId: string;
  imageUrl: string;
  thumbnailUrl?: string;
  modelUrl?: string; // URL for GLB/GLTF model
  modelScale?: [number, number, number];
  modelOffset?: [number, number, number];
  modelRotation?: [number, number, number];
  modelData?: Block[]; // For custom built hats/tools
  scriptSource?: string; // For gear/tools script logic
  price: number; // 0 for free
  description?: string;
  createdAt: string;
  sales?: number;
  isOffSale?: boolean;
  hideIfOffSaleAndNotOwned?: boolean;
  isApproved?: boolean;
  isModerated?: boolean;
  moderationStatus?: string | null;
  status?: string;
}

export interface ClothingItem extends Asset {}

export type UploadedAssetType = 'image' | 'audio' | 'model' | 'other';

export interface UploadedAsset {
  id?: string;
  sequentialId: number;
  name: string;
  url: string;
  fileType: UploadedAssetType;
  mimeType?: string;
  fileSize?: number;
  fileName?: string;
  creator: string;
  creatorId: string;
  createdAt: string;
}

export interface UserActiveSession {
  sessionId: string;
  gameId: string;
  gameTitle?: string;
  serverId?: string | null;
  joinedAt: number;
  lastPing?: number;
}

export interface UserProfile {
  uid: string;
  sequentialId: number;
  displayName: string;
  displayNameLower?: string;
  username?: string;
  email?: string;
  avatar: Avatar;
  createdAt: string;
  isAdmin?: boolean;
  role?: 'co' | 'dev' | 'mod' | 'user' | null;
  pendingRolePromotion?: 'mod' | null;
  promotionBy?: string | null;
  warnings?: { id: string, reason: string, date: string, issuedBy: string, acknowledged: boolean }[];
  parts: number;
  friends: string[];
  friendRequests: string[];
  following?: string[];
  blockedUsers?: string[];
  inventory: string[]; // List of asset IDs
  favorites?: string[]; // List of favorited game IDs
  bio?: string;
  birthday?: string;
  gender?: string;
  lastActive?: number; // Timestamp of last activity
  status?: 'website' | 'ingame' | 'offline';
  activeSession?: UserActiveSession | null;
  banReason?: string;
  bannedUntil?: string; // ISO string Date or "permanent"
  lastLoginRewardDate?: string;
  referralCompleted?: boolean;
  internalNotes?: string;
  isWhitelisted?: boolean;
  isMuted?: boolean;
  lastLoginIp?: string;
  isHwidBanned?: boolean;
  isIpBanned?: boolean;
  isShadowbanned?: boolean;
  forumPostCount?: number;
}

export interface SiteBanner {
  id: string;
  text: string;
  bgColor: string;
  textColor?: string;
  link?: string;
  enabled: boolean;
  createdAt?: string;
}

export interface SystemSettings {
  maintenanceMode: boolean;
  registrationEnabled: boolean;
  siteBanners?: SiteBanner[];
}


export interface Block {
  id: string;
  name?: string;
  type?: 'Part' | 'Script' | 'Folder' | 'Image' | 'Tool' | 'Model' | 'Sound'; // if undefined, assume Part
  parentId?: string; // if undefined, assume Workspace
  
  // Part properties
  x: number;
  y: number;
  z: number;
  color: string;
  shape?: 
    | 'cube' 
    | 'sphere' 
    | 'cylinder' 
    | 'ramp' 
    | 'wedge_corner' 
    | 'cone' 
    | 'truncated_cone' 
    | 'tube' 
    | 'stair' 
    | 'npc' 
    | 'zombie'
    | 'soldier'
    | 'spawn' 
    | 'door' 
    | 'window' 
    | 'fence' 
    | 'arch' 
    | 'truss' 
    | 'tree' 
    | 'castle_tower' 
    | 'house' 
    | 'car' 
    | 'lamp' 
    | 'chest' 
    | 'checkpoint' 
    | 'lava' 
    | 'bounce' 
    | 'speed' 
    | 'teleport' 
    | 'light' 
    | 'sound'
    | 'chair'
    | 'head';
  solid?: boolean;
  locked?: boolean;
  scale?: [number, number, number];
  rotation?: [number, number, number];
  material?: 'plastic' | 'wood' | 'neon' | 'glass' | 'ice' | 'metal' | 'rubber';
  friction?: number;
  elasticity?: number;
  restitution?: number;
  mass?: number;
  transparency?: number;
  opacity?: number;
  anchored?: boolean;
  pinned?: boolean;
  pin?: boolean;
  textureUrl?: string;
  textureId?: string;
  face?: 'Front' | 'Back' | 'Left' | 'Right' | 'Top' | 'Bottom';
  visible?: boolean;
  lightEnabled?: boolean;
  lightBrightness?: number;
  lightRange?: number;
  lightColor?: string;

  // Sound properties
  soundId?: string;
  soundUrl?: string;
  volume?: number;
  pitch?: number;
  looped?: boolean;
  playing?: boolean;

  // 3D Model properties
  modelAssetId?: string;
  modelUrl?: string;

  // Used for tools/scripts
  source?: string;
  hasServerScript?: boolean;
  
  // Tool properties
  handleModelData?: Block[];
  grip?: [number, number, number];
  iconUrl?: string;
  toolPreset?: 'sword' | 'gun' | 'wand' | 'bomb' | 'potion' | 'coil' | 'builder' | 'custom';
  assetId?: string;
  
  // Legacy & Folder/NPC properties
  action?: 'none' | 'kill' | 'teleport' | 'bounce' | 'heal' | 'speed_boost' | 'lava' | 'damage';
  teleportTarget?: [number, number, number];
  script?: string;
  healAmount?: number;
  speedAmount?: number;
  damageAmount?: number;
  npcAvatar?: Avatar;
  isNpc?: boolean;
  npcRole?: 'head' | 'torso' | 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg';
  localOnly?: boolean;
  isVirtual?: boolean;
  createdBy?: { scriptId: string; key: string };
}

export interface Game {
  id: string;
  sequentialId: number;
  title: string;
  description: string;
  creator: string;
  creatorId: string;
  thumbnail: string;
  mapData: Block[];
  maxPlayers: number;
  visits: number;
  weeklyVisits?: number;
  lastVisitReset?: number;
  createdAt: string;
  baseplate?: {
    color: string;
    size: [number, number, number];
    visible: boolean;
    transparency?: number;
  };
}

export interface ForumThread {
  id: string;
  title: string;
  content: string;
  author: string;
  authorId: string;
  isPinned: boolean;
  isLocked?: boolean;
  imageUrl?: string;
  views: number;
  createdAt: string;
  replyCount: number;
  category?: string;
}

export interface ForumReply {
  id: string;
  content: string;
  author: string;
  authorId: string;
  imageUrl?: string;
  createdAt: string;
}

export interface NetworkPlayer {
  uid: string;
  displayName: string;
  position: { x: number, y: number, z: number };
  rotation: { x: number, y: number, z: number };
  health: number;
  avatar: Avatar;
}
