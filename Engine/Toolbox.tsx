import { useState } from 'react';
import { Block } from '../src/types';
import { Search } from 'lucide-react';

export interface ToolboxItem {
  id: string;
  name: string;
  category: 'Bricks' | 'Construct' | 'Entities' | 'Special';
  color?: string;
  shape?: Block['shape'];
  scale?: [number, number, number];
  material?: 'plastic' | 'wood' | 'neon' | 'glass';
  action?: Block['action'];
  transparency?: number;
  scriptSource?: string;
  prefabBlocks?: Partial<Block>[];
  type?: 'Part' | 'Script' | 'Folder' | 'Model' | 'Tool';
}

export interface ToolboxProps {
  onInsert: (item: ToolboxItem | string, defaultName?: string) => void;
}

// Custom SVG Isometric Thumbnail Generator for Toolbox Items
function ItemThumbnail({ item }: { item: ToolboxItem }) {
  const color = item.color || '#cccccc';

  // 1. BRICKS CATEGORY THUMBNAIL (Classic Isometric 2x4 Stud Brick)
  if (item.category === 'Bricks' || (item.shape === 'cube' && item.scale?.[0] === 4)) {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm overflow-visible">
        <defs>
          <linearGradient id={`top-${item.id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} />
            <stop offset="100%" stopColor={color} stopOpacity={0.9} />
          </linearGradient>
        </defs>
        {/* Isometric 2x4 Brick Body */}
        {/* Top Face */}
        <polygon points="32,8 56,19 32,30 8,19" fill={color} stroke="#000000" strokeWidth="0.8" strokeOpacity="0.25" />
        {/* Left Face (Shaded) */}
        <polygon points="8,19 32,30 32,44 8,33" fill={color} filter="brightness(0.8)" stroke="#000000" strokeWidth="0.8" strokeOpacity="0.3" />
        {/* Right Face (Darker Shaded) */}
        <polygon points="32,30 56,19 56,33 32,44" fill={color} filter="brightness(0.65)" stroke="#000000" strokeWidth="0.8" strokeOpacity="0.3" />

        {/* 2x4 Studs on Top Face */}
        {/* Row 1 (Back Row) */}
        <ellipse cx="20" cy="14" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
        <ellipse cx="28" cy="17.8" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
        <ellipse cx="36" cy="21.6" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
        <ellipse cx="44" cy="25.4" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
        {/* Row 2 (Front Row) */}
        <ellipse cx="20" cy="18.5" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
        <ellipse cx="28" cy="22.3" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
        <ellipse cx="36" cy="26.1" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
        <ellipse cx="44" cy="29.9" rx="2.2" ry="1.2" fill={color} filter="brightness(1.15)" stroke="#000000" strokeWidth="0.4" strokeOpacity="0.4" />
      </svg>
    );
  }

  // 2. RAMP / WEDGE THUMBNAIL
  if (item.shape === 'ramp') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        {/* Wedge Sloped Top */}
        <polygon points="8,34 32,12 56,22 32,44" fill={color} filter="brightness(1.05)" stroke="#000000" strokeWidth="0.8" strokeOpacity="0.3" />
        {/* Left Side */}
        <polygon points="8,34 32,44 8,34" fill={color} filter="brightness(0.8)" />
        {/* Right Side */}
        <polygon points="32,44 56,22 56,34 32,44" fill={color} filter="brightness(0.65)" stroke="#000000" strokeWidth="0.8" strokeOpacity="0.3" />
      </svg>
    );
  }

  // 3. CORNER WEDGE THUMBNAIL
  if (item.shape === 'wedge_corner') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <polygon points="32,10 56,22 32,42 8,22" fill={color} filter="brightness(0.9)" />
        <polygon points="8,22 32,42 32,42" fill={color} filter="brightness(0.7)" />
        <polygon points="32,42 56,22 32,10" fill={color} filter="brightness(1.1)" stroke="#000" strokeWidth="0.5" strokeOpacity="0.2" />
      </svg>
    );
  }

  // 4. SPHERE THUMBNAIL
  if (item.shape === 'sphere') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <circle cx="32" cy="26" r="18" fill={color} />
        <circle cx="26" cy="20" r="14" fill="#ffffff" opacity="0.25" />
      </svg>
    );
  }

  // 5. CYLINDER THUMBNAIL
  if (item.shape === 'cylinder') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <path d="M 18,18 L 18,36 A 14,7 0 0 0 46,36 L 46,18 Z" fill={color} filter="brightness(0.8)" stroke="#000" strokeWidth="0.5" strokeOpacity="0.3" />
        <ellipse cx="32" cy="18" rx="14" ry="7" fill={color} filter="brightness(1.1)" stroke="#000" strokeWidth="0.5" strokeOpacity="0.3" />
      </svg>
    );
  }

  // 6. CONE THUMBNAIL
  if (item.shape === 'cone') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <polygon points="32,8 16,38 48,38" fill={color} filter="brightness(0.95)" stroke="#000" strokeWidth="0.5" strokeOpacity="0.3" />
        <ellipse cx="32" cy="38" rx="16" ry="6" fill={color} filter="brightness(0.75)" stroke="#000" strokeWidth="0.5" strokeOpacity="0.3" />
      </svg>
    );
  }

  // 7. TUBE / PIPE THUMBNAIL
  if (item.shape === 'tube') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <path d="M 18,18 L 18,36 A 14,7 0 0 0 46,36 L 46,18 Z" fill={color} filter="brightness(0.8)" stroke="#000" strokeWidth="0.5" strokeOpacity="0.3" />
        <ellipse cx="32" cy="18" rx="14" ry="7" fill={color} filter="brightness(1.1)" />
        <ellipse cx="32" cy="18" rx="8" ry="4" fill="#1e1e1e" />
      </svg>
    );
  }

  // 8. STAIR THUMBNAIL
  if (item.shape === 'stair') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <path d="M 12,38 L 24,38 L 24,28 L 36,28 L 36,18 L 48,18 L 48,12 L 52,12 L 52,42 L 12,42 Z" fill={color} filter="brightness(0.85)" stroke="#000" strokeWidth="0.5" strokeOpacity="0.3" />
      </svg>
    );
  }

  // 9. TREE THUMBNAIL
  if (item.shape === 'tree' || item.id === 'ent_tree') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        {/* Trunk */}
        <rect x="28" y="28" width="8" height="16" fill="#78350f" rx="1" />
        {/* Foliage */}
        <circle cx="32" cy="20" r="15" fill="#16a34a" />
        <circle cx="26" cy="16" r="10" fill="#22c55e" opacity="0.6" />
      </svg>
    );
  }

  // 10. CASTLE TOWER THUMBNAIL
  if (item.shape === 'castle_tower' || item.id === 'ent_castle') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <rect x="20" y="16" width="24" height="28" fill="#94a3b8" stroke="#475569" strokeWidth="1" />
        {/* Battlements */}
        <rect x="18" y="10" width="7" height="6" fill="#64748b" />
        <rect x="28" y="10" width="8" height="6" fill="#64748b" />
        <rect x="39" y="10" width="7" height="6" fill="#64748b" />
      </svg>
    );
  }

  // 11. HOUSE THUMBNAIL
  if (item.shape === 'house' || item.id === 'ent_house') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <rect x="16" y="24" width="32" height="20" fill="#cbd5e1" stroke="#334155" strokeWidth="1" />
        <polygon points="32,8 12,24 52,24" fill="#dc2626" />
        <rect x="28" y="32" width="8" height="12" fill="#78350f" />
      </svg>
    );
  }

  // 12. CAR THUMBNAIL
  if (item.shape === 'car' || item.id === 'ent_car') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <rect x="12" y="24" width="40" height="12" rx="3" fill="#ef4444" />
        <rect x="22" y="14" width="20" height="10" rx="2" fill="#38bdf8" />
        <circle cx="20" cy="38" r="5" fill="#18181b" />
        <circle cx="44" cy="38" r="5" fill="#18181b" />
      </svg>
    );
  }

  // 13. NPC / CHARACTER THUMBNAIL
  if (item.shape === 'npc' || item.shape === 'zombie' || item.shape === 'soldier') {
    const headColor = item.shape === 'zombie' ? '#15803d' : '#facc15';
    const torsoColor = item.shape === 'zombie' ? '#6b21a8' : item.shape === 'soldier' ? '#334155' : '#ef4444';
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        {/* Head */}
        <circle cx="32" cy="12" r="7" fill={headColor} stroke="#000" strokeWidth="0.5" />
        {/* Torso */}
        <rect x="24" y="20" width="16" height="16" rx="1" fill={torsoColor} stroke="#000" strokeWidth="0.5" />
        {/* Legs */}
        <rect x="24" y="37" width="7" height="12" fill="#1d4ed8" rx="1" />
        <rect x="33" y="37" width="7" height="12" fill="#1d4ed8" rx="1" />
        {/* Arms */}
        <rect x="17" y="20" width="6" height="14" fill={headColor} rx="1" />
        <rect x="41" y="20" width="6" height="14" fill={headColor} rx="1" />
      </svg>
    );
  }

  // 14. SPAWN POINT THUMBNAIL
  if (item.shape === 'spawn') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <polygon points="32,16 56,28 32,40 8,28" fill="#3b82f6" stroke="#1d4ed8" strokeWidth="1" />
        <polygon points="32,20 50,28 32,36 14,28" fill="#60a5fa" opacity="0.6" />
        <path d="M 32,23 L 34,27 L 38,28 L 35,30 L 36,34 L 32,32 L 28,34 L 29,30 L 26,28 L 30,27 Z" fill="#ffffff" />
      </svg>
    );
  }

  // 15. CHECKPOINT THUMBNAIL
  if (item.shape === 'checkpoint') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <rect x="12" y="34" width="40" height="8" fill="#22c55e" rx="1" />
        <line x1="20" y1="34" x2="20" y2="10" stroke="#15803d" strokeWidth="2" />
        <polygon points="20,10 36,15 20,20" fill="#eab308" />
      </svg>
    );
  }

  // 16. LAVA / HAZARD THUMBNAIL
  if (item.shape === 'lava') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <polygon points="32,14 56,26 32,38 8,26" fill="#ef4444" stroke="#dc2626" strokeWidth="1" />
        <polygon points="32,18 48,26 32,34 16,26" fill="#f97316" />
        <text x="32" y="29" textAnchor="middle" fontSize="11" fontWeight="bold" fill="#ffffff">!</text>
      </svg>
    );
  }

  // 17. JUMP PAD THUMBNAIL
  if (item.shape === 'bounce') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <polygon points="32,14 56,26 32,38 8,26" fill="#eab308" stroke="#ca8a04" strokeWidth="1" />
        <path d="M 32,32 L 32,18 M 27,23 L 32,18 L 37,23" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // 18. SPEED BOOST THUMBNAIL
  if (item.shape === 'speed') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <polygon points="32,14 56,26 32,38 8,26" fill="#06b6d4" stroke="#0891b2" strokeWidth="1" />
        <path d="M 22,28 L 30,22 L 28,26 L 38,20" stroke="#facc15" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // 19. TELEPORTER THUMBNAIL
  if (item.shape === 'teleport') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <ellipse cx="32" cy="26" rx="20" ry="12" fill="#a855f7" stroke="#7e22ce" strokeWidth="1" />
        <ellipse cx="32" cy="26" rx="12" ry="7" fill="#c084fc" />
        <circle cx="32" cy="26" r="4" fill="#ffffff" />
      </svg>
    );
  }

  // 20. SCRIPT BLOCK THUMBNAIL (Script file icon)
  if (item.shape === 'sound' || item.id === 'sp_script') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <path d="M 22,10 L 38,10 L 44,16 L 44,42 L 22,42 Z" fill="#ffffff" stroke="#94a3b8" strokeWidth="1.5" />
        <polygon points="38,10 38,16 44,16" fill="#cbd5e1" />
        {/* Red X over paper icon */}
        <path d="M 26,22 L 38,34 M 38,22 L 26,34" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" />
      </svg>
    );
  }

  // 21. LIGHT BULB THUMBNAIL
  if (item.shape === 'light') {
    return (
      <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
        <circle cx="32" cy="22" r="11" fill="#facc15" stroke="#eab308" strokeWidth="1" />
        <rect x="28" y="32" width="8" height="6" fill="#94a3b8" />
        <line x1="32" y1="6" x2="32" y2="2" stroke="#facc15" strokeWidth="2" />
        <line x1="16" y1="16" x2="12" y2="13" stroke="#facc15" strokeWidth="2" />
        <line x1="48" y1="16" x2="52" y2="13" stroke="#facc15" strokeWidth="2" />
      </svg>
    );
  }

  // DEFAULT CUBE / GENERIC THUMBNAIL
  return (
    <svg viewBox="0 0 64 52" className="w-12 h-10 drop-shadow-sm">
      <polygon points="32,8 56,19 32,30 8,19" fill={color} stroke="#000" strokeWidth="0.5" />
      <polygon points="8,19 32,30 32,44 8,33" fill={color} filter="brightness(0.85)" stroke="#000" strokeWidth="0.5" />
      <polygon points="32,30 56,19 56,33 32,44" fill={color} filter="brightness(0.7)" stroke="#000" strokeWidth="0.5" />
    </svg>
  );
}

// FULL CATALOG OF TOOLBOX ITEMS
export const TOOLBOX_ITEMS: ToolboxItem[] = [
  // --- CATEGORY 1: BRICKS ---
  { id: 'brk_brown', name: 'Brown', category: 'Bricks', color: '#a0522d', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_slate_green', name: 'Slate Green', category: 'Bricks', color: '#556b2f', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_dark_brown', name: 'Dark Brown', category: 'Bricks', color: '#3d2314', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_dark_grey', name: 'Dark Grey', category: 'Bricks', color: '#333333', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_medium_stone', name: 'Medium Stone', category: 'Bricks', color: '#a0a0a0', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_sand_yellow', name: 'Sand Yellow', category: 'Bricks', color: '#d2b48c', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_pastel_yellow', name: 'Pastel Yellow', category: 'Bricks', color: '#f0e68c', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_bright_blue', name: 'Bright Blue', category: 'Bricks', color: '#0066cc', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_bright_green', name: 'Bright Green', category: 'Bricks', color: '#008000', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_bright_yellow', name: 'Bright Yellow', category: 'Bricks', color: '#ffd700', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_bright_red', name: 'Bright Red', category: 'Bricks', color: '#cc0000', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_white', name: 'White', category: 'Bricks', color: '#ffffff', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_black', name: 'Black', category: 'Bricks', color: '#111111', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'brk_glass', name: 'Clear Glass', category: 'Bricks', color: '#88ccff', shape: 'cube', scale: [4, 1.2, 2], material: 'glass', transparency: 0.5 },

  // --- CATEGORY 2: CONSTRUCT ---
  { id: 'con_block_2x4', name: 'Block 2x4', category: 'Construct', color: '#cccccc', shape: 'cube', scale: [4, 1.2, 2] },
  { id: 'con_cube_1x1', name: 'Cube 2x2', category: 'Construct', color: '#cccccc', shape: 'cube', scale: [2, 2, 2] },
  { id: 'con_plate_2x4', name: 'Plate 2x4', category: 'Construct', color: '#cccccc', shape: 'cube', scale: [4, 0.4, 2] },
  { id: 'con_ramp', name: 'Ramp / Wedge', category: 'Construct', color: '#cccccc', shape: 'ramp', scale: [4, 2, 2] },
  { id: 'con_wedge_corner', name: 'Corner Wedge', category: 'Construct', color: '#cccccc', shape: 'wedge_corner', scale: [2, 2, 2] },
  { id: 'con_cylinder', name: 'Cylinder', category: 'Construct', color: '#cccccc', shape: 'cylinder', scale: [2, 4, 2] },
  { id: 'con_sphere', name: 'Sphere', category: 'Construct', color: '#cccccc', shape: 'sphere', scale: [2, 2, 2] },
  { id: 'con_cone', name: 'Cone', category: 'Construct', color: '#cccccc', shape: 'cone', scale: [2, 3, 2] },
  { id: 'con_truncated_cone', name: 'Truncated Cone', category: 'Construct', color: '#cccccc', shape: 'truncated_cone', scale: [2, 3, 2] },
  { id: 'con_tube', name: 'Tube / Pipe', category: 'Construct', color: '#cccccc', shape: 'tube', scale: [2, 4, 2] },
  { id: 'con_stair', name: 'Stair', category: 'Construct', color: '#cccccc', shape: 'stair', scale: [4, 2, 4] },
  { id: 'con_arch', name: 'Archway', category: 'Construct', color: '#94a3b8', shape: 'arch', scale: [6, 4, 2] },

  // --- CATEGORY 3: ENTITIES ---
  {
    id: 'ent_npc_model',
    name: 'Brickler',
    category: 'Entities',
    shape: 'npc',
    color: '#ef4444',
    scale: [2, 4.7, 1]
  },
  {
    id: 'ent_tree',
    name: 'Tree',
    category: 'Entities',
    shape: 'tree',
    prefabBlocks: [
      { name: 'Trunk', shape: 'cylinder', x: 0, y: 2, z: 0, color: '#78350f', scale: [1.2, 4, 1.2] },
      { name: 'Canopy', shape: 'sphere', x: 0, y: 5.5, z: 0, color: '#16a34a', scale: [4.5, 4.5, 4.5] }
    ]
  },

  // --- CATEGORY 4: SPECIAL ---
  { id: 'sp_spawn', name: 'Spawn Point', category: 'Special', shape: 'spawn', color: '#3b82f6', scale: [4, 1, 4] },

];

export function Toolbox({ onInsert }: ToolboxProps) {
  const [selectedCategory, setSelectedCategory] = useState<ToolboxItem['category']>('Bricks');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredItems = TOOLBOX_ITEMS.filter(item => {
    const matchesCategory = item.category === selectedCategory;
    const matchesSearch = searchQuery.trim() === '' || item.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const handleSelect = (item: ToolboxItem) => {
    onInsert(item);
  };

  return (
    <div className="win7 flex flex-col h-full w-full min-h-0 max-h-full overflow-hidden bg-[#f0f0f0] text-black select-none font-sans" style={{ fontSize: '11px' }}>
      
      {/* Category Dropdown (7.css Select Style) */}
      <div className="p-1.5 bg-[#e5e5e5] border-b border-[#ababab] flex flex-col gap-1.5 shrink-0">
        <div className="flex items-center justify-between gap-1">
          <label htmlFor="toolbox_cat" className="font-bold text-[10.5px] text-[#333] shrink-0">Category:</label>
          <select 
            id="toolbox_cat"
            value={selectedCategory} 
            onChange={e => setSelectedCategory(e.target.value as any)}
            className="flex-1 min-w-0"
            style={{ width: '100%', fontSize: '11px' }}
          >
            <option value="Bricks">Bricks</option>
            <option value="Construct">Construct</option>
            <option value="Entities">Entities</option>
            <option value="Special">Special</option>
          </select>
        </div>

        {/* 7.css Regular SearchBox */}
        <div className="searchbox" style={{ width: '100%' }}>
          <input 
            type="search" 
            placeholder="Search toolbox..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          <button aria-label="search" onClick={() => {}} tabIndex={-1}></button>
        </div>
      </div>

      {/* Grid View of Items with 7.css Scrollbar */}
      <div className="flex-1 min-h-0 p-1.5 overflow-y-auto has-scrollbar bg-white">
        {filteredItems.length === 0 ? (
          <div className="p-4 text-center text-gray-500 text-[11px]">
            No items found for "{searchQuery}".
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {filteredItems.map(item => (
              <button 
                key={item.id}
                type="button"
                onClick={() => handleSelect(item)}
                className="flex flex-col items-center justify-center p-1.5 cursor-pointer text-[#222] group overflow-hidden"
                style={{ minHeight: '74px', width: '100%', height: 'auto', padding: '6px 4px' }}
                title={`Insert ${item.name}`}
              >
                <div className="flex items-center justify-center my-0.5 transition-transform group-hover:scale-105 shrink-0">
                  <ItemThumbnail item={item} />
                </div>
                <span className="text-[10px] font-bold text-center leading-tight truncate w-full px-0.5 mt-0.5 text-gray-800">
                  {item.name}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 7.css Authentic Status Bar */}
      <div className="status-bar shrink-0">
        <p className="status-bar-field">{filteredItems.length} items</p>
        <p className="status-bar-field" style={{ textAlign: 'right' }}>{selectedCategory}</p>
      </div>

    </div>
  );
}
