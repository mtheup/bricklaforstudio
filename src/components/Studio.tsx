import { useState, useEffect, useRef, useMemo } from 'react';
import { collection, query, where, getDocs, doc, getDoc, limit } from 'firebase/firestore';
import { db } from '../firebase';
import { Avatar, Block } from '../types';
import { uploadToCloudinary } from '../services/cloudinary';
import { resolveUploadedAssetById } from '../services/assetService';
import { 
  Layers, 
  Settings, 
  Trash2,
  Box,
  Disc,
  Database,
  Triangle,
  User,
  MapPin,
  FileCode,
  CircleDot,
  Folder,
  Image as ImageIcon,
  UserCheck,
  Palette,
  Shirt,
  Smile,
  Crown,
  Package,
  Plus,
  Boxes,
  Wrench,
  Volume2,
  Play,
  Pause
} from 'lucide-react';

interface ExplorerProps {
  blocks: Block[];
  selectedId: string | null;
  selectedIds?: string[];
  onSelect: (id: string, isMulti?: boolean) => void;
  onDelete: (id: string) => void;
  onContextMenu?: (e: React.MouseEvent, id: string | null, location?: string) => void;
  onOpenScript?: (id: string) => void;
  onAddBlock?: (block: any) => void;
  onReparent?: (draggedIds: string[], newParentId: string | undefined) => void;
}

interface PropertiesProps {
  selectedId: string | null;
  block: Block | null;
  onChange: (updated: Block) => void;
  baseplate: { color: string; size: [number, number, number]; visible: boolean; transparency?: number };
  onChangeBaseplate: (updated: { color: string; size: [number, number, number]; visible: boolean; transparency?: number }) => void;
  onOpenScript?: (id: string) => void;
  userAvatar?: Avatar;
  allBlocks?: Block[];
  onUpdateBlocksBatch?: (blocks: Block[]) => void;
  onUngroup?: (modelId: string) => void;
  onAddBlock?: (block: Block) => void;
}

export function Explorer({ 
  blocks, 
  selectedId, 
  selectedIds,
  onSelect, 
  onDelete,
  onContextMenu,
  onOpenScript,
  onAddBlock,
  onReparent
}: ExplorerProps) {
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [expandedLimits, setExpandedLimits] = useState<Record<string, number>>({});
  const [filterQuery, setFilterQuery] = useState('');

  const toggleFolderCollapse = (e: React.MouseEvent, folderId: string) => {
    e.stopPropagation();
    setCollapsedFolders(prev => ({ ...prev, [folderId]: !prev[folderId] }));
  };

  const isRootParent = (p?: string) => !p || p === 'Base' || p === 'Workspace' || p === 'ROOT_BASE';

  const { blocksById, childrenByParent, matchingBlockIds } = useMemo(() => {
    const byId = new Map<string, Block>();
    const byParent = new Map<string, Block[]>();
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      byId.set(b.id, b);
      const parentKey = isRootParent(b.parentId) ? '__ROOT__' : b.parentId!;
      const list = byParent.get(parentKey);
      if (list) list.push(b);
      else byParent.set(parentKey, [b]);
    }

    const q = filterQuery.trim().toLowerCase();
    const matching = new Set<string>();

    if (q) {
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (
          (b.name || '').toLowerCase().includes(q) ||
          (b.type || '').toLowerCase().includes(q) ||
          (b.shape || '').toLowerCase().includes(q)
        ) {
          matching.add(b.id);
          let pId = b.parentId;
          let guard = 0;
          while (pId && !isRootParent(pId) && guard < 20) {
            matching.add(pId);
            const parentBlock = byId.get(pId);
            pId = parentBlock?.parentId;
            guard++;
          }
        }
      }
    }

    return { blocksById: byId, childrenByParent: byParent, matchingBlockIds: matching };
  }, [blocks, filterQuery]);

  const handleDragStart = (e: React.DragEvent, block: Block) => {
    e.stopPropagation();
    let idsToDrag = [block.id];
    if (selectedIds && selectedIds.includes(block.id) && selectedIds.length > 1) {
      // Only include top-level selected items (not children whose parent is also in selectedIds)
      const selectedSet = new Set(selectedIds);
      idsToDrag = selectedIds.filter(id => {
        const b = blocksById.get(id);
        if (!b) return false;
        let currParent = b.parentId;
        while (currParent) {
          if (selectedSet.has(currParent)) return false;
          const pBlock = blocksById.get(currParent);
          currParent = pBlock?.parentId;
        }
        return true;
      });
      if (idsToDrag.length === 0) idsToDrag = [block.id];
    }
    e.dataTransfer.setData('application/x-brickla-blocks', JSON.stringify(idsToDrag));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnTarget = (e: React.DragEvent, targetParentId: string | undefined) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverId(null);
    const raw = e.dataTransfer.getData('application/x-brickla-blocks');
    if (!raw) return;
    try {
      const draggedIds: string[] = JSON.parse(raw);
      if (Array.isArray(draggedIds) && draggedIds.length > 0) {
        onReparent?.(draggedIds, targetParentId);
      }
    } catch (err) {
      console.warn('Invalid drag payload:', err);
    }
  };

  const renderTree = (parentId: string | undefined, level = 0) => {
    const parentKey = isRootParent(parentId) ? '__ROOT__' : parentId!;
    const rawChildren = childrenByParent.get(parentKey) || [];
    const q = filterQuery.trim();
    const children = q ? rawChildren.filter(b => matchingBlockIds.has(b.id)) : rawChildren;
    if (children.length === 0) return null;

    const limitCount = q ? 200 : (expandedLimits[parentKey] || 150);
    const visibleChildren = children.length > limitCount ? children.slice(0, limitCount) : children;
    const hiddenCount = children.length - visibleChildren.length;

    return (
      <ul style={{ paddingLeft: level === 0 ? '0' : '14px' }}>
        {visibleChildren.map(block => {
          const isSelected = selectedIds ? selectedIds.includes(block.id) : selectedId === block.id;
          const isFolderOrModel = block.type === 'Folder' || block.type === 'Model';
          const hasChildren = Boolean(childrenByParent.get(block.id)?.length);
          const isCollapsed = !!collapsedFolders[block.id];
          const isDragOver = dragOverId === block.id;

          let ShapeIcon = Box;
          let iconColor = isSelected ? 'text-white' : 'text-zinc-500';
          
          if (block.type === 'Script') {
            ShapeIcon = FileCode;
            iconColor = isSelected ? 'text-white' : 'text-emerald-600';
          } else if (block.type === 'Tool' || (block as any).isTool) {
            ShapeIcon = Wrench;
            iconColor = isSelected ? 'text-white' : 'text-purple-600';
          } else if (block.type === 'Folder' || block.type === 'Model') {
            ShapeIcon = Folder;
            iconColor = isSelected ? 'text-white' : 'text-blue-600';
          } else if (block.type === 'Image') {
            ShapeIcon = ImageIcon;
            iconColor = isSelected ? 'text-white' : 'text-orange-500';
          } else if (block.type === 'Sound') {
            ShapeIcon = Volume2;
            iconColor = isSelected ? 'text-white' : 'text-cyan-600';
          } else {
            if (block.shape === 'sphere' || block.shape === 'head') { ShapeIcon = Disc; }
            else if (block.shape === 'cylinder') { ShapeIcon = Database; }
            else if (block.shape === 'ramp') { ShapeIcon = Triangle; }
            else if (block.shape === 'npc' || block.shape === 'zombie' || block.shape === 'soldier') { ShapeIcon = User; iconColor = isSelected ? 'text-white' : 'text-amber-600'; }
            else if (block.shape === 'spawn') { ShapeIcon = MapPin; iconColor = isSelected ? 'text-white' : 'text-red-500'; }
          }

          return (
            <li 
              key={block.id} 
              draggable
              onDragStart={(e) => handleDragStart(e, block)}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                // Allow dropping onto Folder/Model, or dropping Script/Image onto a Part
                if (isFolderOrModel || !block.type || block.type === 'Part') {
                  if (dragOverId !== block.id) setDragOverId(block.id);
                  e.dataTransfer.dropEffect = 'move';
                }
              }}
              onDragLeave={(e) => {
                e.stopPropagation();
                if (dragOverId === block.id) setDragOverId(null);
              }}
              onDrop={(e) => {
                if (isFolderOrModel) {
                  handleDropOnTarget(e, block.id);
                } else if (!block.type || block.type === 'Part') {
                  // If dropping onto a Part, only reparent Scripts/Images into the Part; if Part has a Folder parent, drop into that Folder
                  const raw = e.dataTransfer.getData('application/x-brickla-blocks');
                  if (raw) {
                    try {
                      const draggedIds: string[] = JSON.parse(raw);
                      const allScriptsOrImages = draggedIds.every(id => {
                        const db = blocksById.get(id);
                        return db && (db.type === 'Script' || db.type === 'Image');
                      });
                      if (allScriptsOrImages) {
                        handleDropOnTarget(e, block.id);
                      } else if (block.parentId) {
                        handleDropOnTarget(e, block.parentId);
                      }
                    } catch {}
                  }
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!selectedIds || !selectedIds.includes(block.id)) {
                  onSelect(block.id, false);
                }
                onContextMenu?.(e, block.id, parentId || 'Base');
              }}
            >
              <div 
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(block.id, e.ctrlKey || e.shiftKey);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (block.type === 'Script') {
                    onOpenScript?.(block.id);
                  } else if (isFolderOrModel) {
                    toggleFolderCollapse(e, block.id);
                  }
                }}
                className={`flex items-center justify-between px-2 py-0.5 text-[11px] cursor-pointer group w-full ${
                  isDragOver
                    ? 'bg-amber-100 ring-1 ring-amber-500 text-black'
                    : isSelected 
                    ? 'bg-[#3399ff] text-white' 
                    : 'hover:bg-[#e5f3ff] text-black'
                }`}
                style={{ display: 'flex', flexDirection: 'row', flexWrap: 'nowrap', width: '100%' }}
              >
                <div className="flex items-center gap-1 truncate overflow-hidden">
                  {isFolderOrModel && hasChildren && (
                    <span
                      onClick={(e) => toggleFolderCollapse(e, block.id)}
                      className="text-[9px] w-3 text-center inline-block shrink-0 font-mono select-none"
                      title={isCollapsed ? 'Expand' : 'Collapse'}
                    >
                      {isCollapsed ? '▶' : '▼'}
                    </span>
                  )}
                  <ShapeIcon size={11} className={`${iconColor} ${block.shape === 'ramp' ? 'rotate-90' : ''} shrink-0`} />
                  <span className={`truncate ${isFolderOrModel ? (isSelected ? 'font-bold text-white' : 'font-semibold text-gray-800') : ''}`}>
                    {block.name || (block.type === 'Script' ? 'Script' : block.type === 'Tool' ? 'Tool' : block.type === 'Folder' ? 'Object' : block.type === 'Model' ? 'Object' : block.type === 'Sound' ? 'Sound' : `Part_${block.shape || 'Cube'}`)}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                  <button 
                    onClick={() => onDelete(block.id)} 
                    className="p-0 px-1 border border-gray-400 rounded-sm bg-[#fff0f0] hover:bg-red-100 cursor-pointer text-red-600"
                    style={{ minWidth: '16px', height: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    title="Delete"
                  >
                    <Trash2 size={9} />
                  </button>
                </div>
              </div>
              
              {!isCollapsed && renderTree(block.id, level + 1)}
            </li>
          );
        })}
        {hiddenCount > 0 && (
          <li key={`more_${parentKey}`}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpandedLimits(prev => ({ ...prev, [parentKey]: limitCount + 250 }));
              }}
              className="w-full text-left px-2 py-1 text-[10px] text-blue-700 hover:bg-[#e5f3ff] font-medium cursor-pointer"
            >
              + Mostrar mais {Math.min(250, hiddenCount)} ({hiddenCount} restantes)
            </button>
          </li>
        )}
      </ul>
    );
  };

  return (
    <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab] select-none" onContextMenu={(e) => onContextMenu?.(e, null, 'Base')}>
      <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center justify-between shrink-0 select-none">
        <span className="flex items-center gap-1.5">
          <Layers size={12} className="text-[#555]" /> Explorer
        </span>
        <span className="text-[9px] text-gray-500 font-normal">{blocks.length} items</span>
      </div>

      {/* 7.css Explorer Search */}
      <div className="p-1 bg-[#f0f0f0] border-b border-[#ababab] shrink-0">
        <div className="searchbox" style={{ width: '100%' }}>
          <input 
            type="search" 
            placeholder="Search Explorer..." 
            value={filterQuery}
            onChange={e => setFilterQuery(e.target.value)}
          />
          <button aria-label="search" onClick={() => setFilterQuery('')} tabIndex={-1}></button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto has-scrollbar p-1.5 bg-white">
        <ul className="tree-view has-collapse-button has-connector" style={{ border: 'none', background: 'none', padding: 0, margin: 0 }}>
          <li
            onDragOver={(e) => {
              e.preventDefault();
              if (dragOverId !== 'ROOT_BASE') setDragOverId('ROOT_BASE');
            }}
            onDragLeave={() => {
              if (dragOverId === 'ROOT_BASE') setDragOverId(null);
            }}
            onDrop={(e) => handleDropOnTarget(e, undefined)}
          >
            <details open>
              <summary 
                style={{ fontSize: '11px', fontWeight: 'bold' }} 
                className={dragOverId === 'ROOT_BASE' ? 'bg-blue-100 rounded px-1' : ''}
                onContextMenu={(e) => { e.stopPropagation(); onContextMenu?.(e, null, 'Base'); }}
              >
                Base
              </summary>
              <ul style={{ paddingLeft: '14px' }}>
                <li onContextMenu={(e) => { e.stopPropagation(); onContextMenu?.(e, 'baseplate', 'Base'); }}>
                  <div 
                    onClick={(e) => onSelect('baseplate', e.ctrlKey || e.shiftKey)}
                    className={`flex items-center gap-1.5 px-2 py-0.5 text-[11px] cursor-pointer ${
                      selectedId === 'baseplate' 
                        ? 'bg-[#3399ff] text-white' 
                        : 'hover:bg-[#e5f3ff] text-black'
                    }`}
                  >
                    <CircleDot size={12} className={selectedId === 'baseplate' ? 'text-white' : 'text-emerald-600'} />
                    <span className="font-semibold">Baseplate</span>
                  </div>
                </li>
                {renderTree(undefined, 0)}
              </ul>
            </details>
          </li>

          <li
            onDragOver={(e) => { e.preventDefault(); }}
            onDrop={(e) => handleDropOnTarget(e, 'InitialItems')}
          >
            <details open>
              <summary style={{ fontSize: '11px', fontWeight: 'bold' }} onContextMenu={(e) => { e.stopPropagation(); onContextMenu?.(e, null, 'InitialItems'); }}>InitialItems</summary>
              <ul style={{ paddingLeft: '14px' }}>
                {renderTree('InitialItems', 0)}
              </ul>
            </details>
          </li>

          <li
            onDragOver={(e) => { e.preventDefault(); }}
            onDrop={(e) => handleDropOnTarget(e, 'GuiScripts')}
          >
            <details open>
              <summary style={{ fontSize: '11px', fontWeight: 'bold' }} onContextMenu={(e) => { e.stopPropagation(); onContextMenu?.(e, null, 'GuiScripts'); }}>GuiScripts</summary>
              <ul style={{ paddingLeft: '14px' }}>
                {renderTree('GuiScripts', 0)}
              </ul>
            </details>
          </li>

          <li
            onDragOver={(e) => { e.preventDefault(); }}
            onDrop={(e) => handleDropOnTarget(e, 'InitialScripts')}
          >
            <details open>
              <summary style={{ fontSize: '11px', fontWeight: 'bold' }} onContextMenu={(e) => { e.stopPropagation(); onContextMenu?.(e, null, 'InitialScripts'); }}>InitialScripts</summary>
              <ul style={{ paddingLeft: '14px' }}>
                {renderTree('InitialScripts', 0)}
              </ul>
            </details>
          </li>
        </ul>
      </div>
    </div>
  );
}


const HAT_PRESETS = [
  { id: 'none', name: 'Nenhum (No Hat)', hatModel: null, hatModelUrl: '' },
  { id: 'fedora', name: 'Black Fedora', hatModel: null, hatModelUrl: 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/Duck/glTF-Binary/Duck.glb' },
  { id: 'cap', name: 'Baseball Cap', hatModel: null, hatModelUrl: '' },
  { id: 'crown', name: 'Golden Crown', hatModel: null, hatModelUrl: '' }
];

export async function resolveBricklaAsset(input: string): Promise<{ imageUrl?: string; modelUrl?: string; soundUrl?: string; modelData?: any; name?: string; fileType?: string } | null> {
  const raw = (input || '').trim();
  if (!raw || raw.toLowerCase() === 'none') return null;

  // Reject direct URLs and protocol aliases - only accept pure Asset IDs
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:') || raw.includes('://')) {
    return null;
  }

  const str = raw.replace(/[#\s]/g, '');
  if (!str) return null;

  const isImageUrl = (url?: string) => {
    if (!url) return false;
    const lower = url.toLowerCase();
    if (lower.endsWith('.glb') || lower.endsWith('.gltf') || lower.endsWith('.obj') || lower.endsWith('.mp3') || lower.endsWith('.wav') || lower.endsWith('.ogg')) {
      return false;
    }
    return true;
  };

  // 1. Check Uploaded Assets (sounds, images, 3D models from /Create)
  try {
    const uploaded = await resolveUploadedAssetById(str);
    if (uploaded) {
      const fType = uploaded.fileType as string;
      const isImg = (fType === 'image' || fType === 'decal') && isImageUrl(uploaded.url);
      const isMdl = (fType === 'model' || fType === 'hat');
      const isAud = fType === 'audio';

      return {
        imageUrl: isImg ? uploaded.url : undefined,
        modelUrl: isMdl ? uploaded.url : undefined,
        soundUrl: isAud ? uploaded.url : undefined,
        name: uploaded.name,
        fileType: uploaded.fileType
      };
    }
  } catch (e) {
    // continue to presets/catalog
  }

  // 2. Preset hat check
  const presetHat = HAT_PRESETS.find(h => h.id.toLowerCase() === str.toLowerCase());
  if (presetHat && presetHat.id !== 'none') {
    return {
      modelUrl: presetHat.hatModelUrl || undefined,
      name: presetHat.name
    };
  }

  // 3. Numeric Brickla Asset ID (e.g. 21, 11, 32)
  const numId = parseInt(str, 10);
  if (!isNaN(numId)) {
    try {
      const q = query(collection(db, 'assets'), where('sequentialId', '==', numId), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const data = snap.docs[0].data();
        const typeStr = (data.type || '').toLowerCase();
        const fType = (data.fileType || '').toLowerCase();
        const isImg = (typeStr === 'decal' || typeStr === 'image' || typeStr === 'face' || typeStr === 'shirt' || typeStr === 'other' || fType === 'image') && isImageUrl(data.imageUrl);
        const isMdl = typeStr === 'hat' || typeStr === 'model' || fType === 'model' || !!data.modelUrl;
        const isAud = typeStr === 'audio' || typeStr === 'sound' || fType === 'audio';

        return {
          imageUrl: isImg ? data.imageUrl : undefined,
          modelUrl: isMdl ? (data.modelUrl || (isImg ? undefined : data.imageUrl)) : undefined,
          soundUrl: isAud ? (data.soundUrl || data.url) : undefined,
          modelData: data.modelData,
          name: data.name || `Asset #${numId}`
        };
      }
    } catch (e) {
      console.warn("Error querying asset by sequentialId", e);
    }
  }

  // 4. Firestore string doc ID
  try {
    const docRef = doc(db, 'assets', str);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();
      const typeStr = (data.type || '').toLowerCase();
      const fType = (data.fileType || '').toLowerCase();
      const isImg = (typeStr === 'decal' || typeStr === 'image' || typeStr === 'face' || typeStr === 'shirt' || typeStr === 'other' || fType === 'image') && isImageUrl(data.imageUrl);
      const isMdl = typeStr === 'hat' || typeStr === 'model' || fType === 'model' || !!data.modelUrl;
      const isAud = typeStr === 'audio' || typeStr === 'sound' || fType === 'audio';

      return {
        imageUrl: isImg ? data.imageUrl : undefined,
        modelUrl: isMdl ? (data.modelUrl || (isImg ? undefined : data.imageUrl)) : undefined,
        soundUrl: isAud ? (data.soundUrl || data.url) : undefined,
        modelData: data.modelData,
        name: data.name || `Asset ${str}`
      };
    }
  } catch (e) {
    // Ignore error
  }

  return null;
}

export function Properties({ 
  selectedId, 
  block, 
  onChange,
  baseplate,
  onChangeBaseplate,
  onOpenScript: _onOpenScript,
  userAvatar,
  allBlocks,
  onUpdateBlocksBatch,
  onUngroup,
  onAddBlock
}: PropertiesProps) {
  const [hatsInputText, setHatsInputText] = useState('');
  const [shirtInputText, setShirtInputText] = useState('');
  const [faceInputText, setFaceInputText] = useState('');
  const [isResolvingHats, setIsResolvingHats] = useState(false);

  const folderChildParts = (block && (block.type === 'Folder' || block.type === 'Model') && allBlocks)
    ? allBlocks.filter(b => b.parentId === block.id && (!b.type || b.type === 'Part'))
    : [];
  const hasNpcLimbChildren = folderChildParts.some(p =>
    p.npcRole || ['head', 'torso', 'left arm', 'right arm', 'left leg', 'right leg'].includes((p.name || '').toLowerCase())
  );

  const isBrickler = !!(
    block && (
      block.shape === 'npc' ||
      block.isNpc ||
      Boolean(block.npcAvatar) ||
      hasNpcLimbChildren ||
      (block.name && (block.name.toLowerCase().includes('brickler') || block.name.toLowerCase() === 'npc'))
    )
  );

  const headChild = folderChildParts.find(p => p.npcRole === 'head' || p.name?.toLowerCase() === 'head');
  const torsoChild = folderChildParts.find(p => p.npcRole === 'torso' || p.name?.toLowerCase() === 'torso');
  const leftArmChild = folderChildParts.find(p => p.npcRole === 'left_arm' || p.name?.toLowerCase() === 'left arm');
  const rightArmChild = folderChildParts.find(p => p.npcRole === 'right_arm' || p.name?.toLowerCase() === 'right arm');
  const leftLegChild = folderChildParts.find(p => p.npcRole === 'left_leg' || p.name?.toLowerCase() === 'left leg');
  const rightLegChild = folderChildParts.find(p => p.npcRole === 'right_leg' || p.name?.toLowerCase() === 'right leg');

  const npcAv: Avatar = {
    headColor: headChild?.color || block?.npcAvatar?.headColor || '#FFFFFF',
    torsoColor: torsoChild?.color || block?.npcAvatar?.torsoColor || block?.color || '#1B1B1B',
    legsColor: leftLegChild?.color || block?.npcAvatar?.legsColor || '#F97316',
    leftLegColor: leftLegChild?.color || block?.npcAvatar?.leftLegColor || block?.npcAvatar?.legsColor || '#F97316',
    rightLegColor: rightLegChild?.color || block?.npcAvatar?.rightLegColor || block?.npcAvatar?.legsColor || '#F97316',
    leftArmColor: leftArmChild?.color || block?.npcAvatar?.leftArmColor || '#FFFFFF',
    rightArmColor: rightArmChild?.color || block?.npcAvatar?.rightArmColor || '#FFFFFF',
    faceUrl: block?.npcAvatar?.faceUrl || 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png',
    shirtUrl: block?.npcAvatar?.shirtUrl || '',
    hat: block?.npcAvatar?.hat || 'none',
    hatId: block?.npcAvatar?.hatId || 'none',
    wornHats: block?.npcAvatar?.wornHats,
    shirtId: block?.npcAvatar?.shirtId,
    faceId: block?.npcAvatar?.faceId
  };

  useEffect(() => {
    if (block && isBrickler) {
      if (npcAv.wornHats && npcAv.wornHats.length > 0) {
        const ids = npcAv.wornHats.map((h: any) => (typeof h === 'string' ? h : h.id) || '').filter(Boolean).join(', ');
        setHatsInputText(ids);
      } else if (npcAv.hatId && npcAv.hatId !== 'none') {
        setHatsInputText(npcAv.hatId);
      } else {
        setHatsInputText('');
      }

      setShirtInputText(npcAv.shirtId || (npcAv.shirtUrl && !npcAv.shirtUrl.startsWith('http') ? npcAv.shirtUrl : ''));
      setFaceInputText(npcAv.faceId || (npcAv.faceUrl && !npcAv.faceUrl.startsWith('http') ? npcAv.faceUrl : ''));
    }
  }, [block?.id, isBrickler]);

  const [isPlayingSoundPreview, setIsPlayingSoundPreview] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.src = '';
    }
    setIsPlayingSoundPreview(false);
  }, [block?.id]);

  if (!selectedId) {
    return (
      <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab] select-none">
        <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 shrink-0 select-none">
          <Settings size={12} className="text-[#555]" /> Properties
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-4 text-center bg-white">
          <p className="text-[11px] font-bold uppercase text-gray-400 leading-normal">
            Select an item in Explorer<br />to edit its properties
          </p>
        </div>
      </div>
    );
  }

  // --- BASEPLATE PROPERTIES VIEW ---
  if (selectedId === 'baseplate') {
    const bpTransparency = Math.max(0, Math.min(1, Number(baseplate.transparency ?? 0) || 0));
    return (
      <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab]">
        <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 shrink-0 select-none">
          <Settings size={12} className="text-[#555]" /> Properties - Baseplate
        </div>

        <div className="flex-1 overflow-y-auto has-scrollbar p-3 space-y-3 bg-white text-[11px]">
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Appearance</legend>
            
            <div className="field-row-stacked">
              <label htmlFor="bp_name">Name:</label>
              <input id="bp_name" type="text" value="Baseplate" disabled style={{ width: '100%' }} />
            </div>

            <div className="field-row" style={{ marginTop: '8px' }}>
              <input 
                type="checkbox" 
                id="bpVisible"
                checked={baseplate.visible} 
                onChange={e => onChangeBaseplate({ ...baseplate, visible: e.target.checked })}
              />
              <label htmlFor="bpVisible">Visible</label>
            </div>

            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <label htmlFor="bpColor">Color (Hex):</label>
              <input 
                id="bpColor"
                type="text" 
                value={baseplate.color} 
                onChange={e => onChangeBaseplate({ ...baseplate, color: e.target.value })}
                style={{ width: '100%', fontFamily: 'monospace' }}
              />
            </div>

            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <label htmlFor="bpTransparency">Transparency (0 - 1):</label>
              <div className="flex items-center gap-2">
                <input
                  id="bpTransparency"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={bpTransparency}
                  onChange={e => onChangeBaseplate({ ...baseplate, transparency: parseFloat(e.target.value) })}
                  style={{ flex: 1 }}
                />
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={bpTransparency}
                  onChange={e => {
                    const v = Math.max(0, Math.min(1, parseFloat(e.target.value) || 0));
                    onChangeBaseplate({ ...baseplate, transparency: v });
                  }}
                  style={{ width: '52px', textAlign: 'center' }}
                />
              </div>
            </div>
          </fieldset>

          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Transform</legend>
            <div className="field-row-stacked">
              <label>Size (X, Y, Z):</label>
              <div className="flex gap-1">
                <input 
                  type="number" 
                  step="10"
                  min="10"
                  value={baseplate.size[0]} 
                  onChange={e => onChangeBaseplate({ ...baseplate, size: [Number(e.target.value), baseplate.size[1], baseplate.size[2]] })} 
                  style={{ width: '100%', textAlign: 'center' }} 
                />
                <input 
                  type="number" 
                  disabled
                  value={baseplate.size[1]} 
                  style={{ width: '100%', textAlign: 'center', backgroundColor: '#e5e5e5' }} 
                />
                <input 
                  type="number" 
                  step="10"
                  min="10"
                  value={baseplate.size[2]} 
                  onChange={e => onChangeBaseplate({ ...baseplate, size: [baseplate.size[0], baseplate.size[1], Number(e.target.value)] })} 
                  style={{ width: '100%', textAlign: 'center' }} 
                />
              </div>
            </div>
          </fieldset>
        </div>
      </div>
    );
  }

  // --- NORMAL BLOCK PROPERTIES VIEW ---
  if (!block) return null;

  const updateField = <K extends keyof Block>(key: K, value: Block[K]) => {
    const updatedBlock = { ...block, [key]: value };
    // If this block is a limb inside an NPC folder and its color changed, keep parent folder's npcAvatar in sync
    if (key === 'color' && block.parentId && allBlocks && onUpdateBlocksBatch) {
      const parentFolder = allBlocks.find(b => b.id === block.parentId && (b.type === 'Folder' || b.type === 'Model'));
      if (parentFolder && (parentFolder.isNpc || parentFolder.npcAvatar)) {
        const role = block.npcRole || (block.name || '').toLowerCase();
        const nextAv = { ...(parentFolder.npcAvatar || npcAv) };
        if (role === 'head') nextAv.headColor = String(value);
        else if (role === 'torso') nextAv.torsoColor = String(value);
        else if (role === 'left_arm' || role === 'left arm') nextAv.leftArmColor = String(value);
        else if (role === 'right_arm' || role === 'right arm') nextAv.rightArmColor = String(value);
        else if (role === 'left_leg' || role === 'left leg') { nextAv.leftLegColor = String(value); nextAv.legsColor = String(value); }
        else if (role === 'right_leg' || role === 'right leg') nextAv.rightLegColor = String(value);
        onUpdateBlocksBatch([updatedBlock, { ...parentFolder, npcAvatar: nextAv }]);
        return;
      }
    }
    onChange(updatedBlock);
  };

  const updatePos = (axis: 'x' | 'y' | 'z', val: number) => {
    updateField(axis, val);
  };

  const updateScale = (index: 0 | 1 | 2, val: number) => {
    const s: [number, number, number] = block.scale ? [block.scale[0], block.scale[1], block.scale[2]] : [1, 1, 1];
    s[index] = val;
    updateField('scale', s);
  };

  const updateRot = (index: 0 | 1 | 2, val: number) => {
    const r: [number, number, number] = block.rotation ? [block.rotation[0], block.rotation[1], block.rotation[2]] : [0, 0, 0];
    r[index] = val;
    updateField('rotation', r);
  };

  const currentTransparency = Math.max(
    0,
    Math.min(
      1,
      block.transparency !== undefined
        ? Number(block.transparency)
        : block.opacity !== undefined
        ? 1 - Number(block.opacity)
        : 0
    )
  );

  const updateBlockTransparency = (val: number) => {
    const clamped = Math.max(0, Math.min(1, isNaN(val) ? 0 : Math.round(val * 100) / 100));
    onChange({
      ...block,
      transparency: clamped,
      opacity: Math.round((1 - clamped) * 100) / 100
    });
  };

  const updateNpcAvatar = (updatedAv: Partial<Avatar>) => {
    const newAv: Avatar = { ...npcAv, ...updatedAv };
    const updatedRoot: Block = {
      ...block,
      isNpc: true,
      npcAvatar: newAv,
      color: newAv.torsoColor || block.color
    };

    if ((block.type === 'Folder' || block.type === 'Model') && allBlocks && onUpdateBlocksBatch) {
      const batch: Block[] = [updatedRoot];
      const children = allBlocks.filter(b => b.parentId === block.id && (!b.type || b.type === 'Part'));
      for (const child of children) {
        const role = child.npcRole || (child.name || '').toLowerCase();
        if (role === 'head' && updatedAv.headColor) {
          batch.push({ ...child, color: updatedAv.headColor });
        } else if (role === 'torso' && updatedAv.torsoColor) {
          batch.push({ ...child, color: updatedAv.torsoColor });
        } else if ((role === 'left_arm' || role === 'left arm') && updatedAv.leftArmColor) {
          batch.push({ ...child, color: updatedAv.leftArmColor });
        } else if ((role === 'right_arm' || role === 'right arm') && updatedAv.rightArmColor) {
          batch.push({ ...child, color: updatedAv.rightArmColor });
        } else if ((role === 'left_leg' || role === 'left leg') && (updatedAv.leftLegColor || updatedAv.legsColor)) {
          batch.push({ ...child, color: (updatedAv.leftLegColor || updatedAv.legsColor)! });
        } else if ((role === 'right_leg' || role === 'right leg') && (updatedAv.rightLegColor || updatedAv.legsColor)) {
          batch.push({ ...child, color: (updatedAv.rightLegColor || updatedAv.legsColor)! });
        }
      }
      onUpdateBlocksBatch(batch);
    } else {
      onChange(updatedRoot);
    }
  };

  const handleApplyMultiHats = async (customText?: string) => {
    const textToUse = customText !== undefined ? customText : hatsInputText;
    if (!textToUse.trim()) {
      updateNpcAvatar({ wornHats: [], hatModelUrl: '', hatId: 'none', hat: 'none' });
      return;
    }

    setIsResolvingHats(true);
    try {
      const tokens = textToUse
        .split(/[,;\s]+/)
        .map(t => t.trim())
        .filter(Boolean)
        .slice(0, 3);

      updateNpcAvatar({
        wornHats: tokens,
        hatId: tokens[0] || 'none',
        hat: tokens[0] || 'none'
      });
    } catch(e) {
      console.error("Error applying multi hats:", e);
    } finally {
      setIsResolvingHats(false);
    }
  };

  const updateSlotHat = (slotIdx: number) => {
    const currentHats = (npcAv.wornHats || []).map((h: any) => typeof h === 'string' ? h : h.id).filter(Boolean);
    currentHats.splice(slotIdx, 1);
    const newIdsText = currentHats.join(', ');
    setHatsInputText(newIdsText);

    updateNpcAvatar({
      wornHats: currentHats,
      hatId: currentHats[0] || 'none',
      hat: currentHats[0] || 'none'
    });
  };

  const handleToggleSoundPreview = async () => {
    const rawId = (block?.soundId || '').trim();
    if (rawId.includes('://')) return;
    const cleanId = rawId.replace(/[#\s]/g, '').trim();
    if (!cleanId) return;

    if (isPlayingSoundPreview && previewAudioRef.current) {
      previewAudioRef.current.pause();
      setIsPlayingSoundPreview(false);
      return;
    }

    try {
      const res = await resolveBricklaAsset(cleanId);
      if (res?.soundUrl) {
        if (!previewAudioRef.current) {
          previewAudioRef.current = new Audio();
        }
        const audio = previewAudioRef.current;
        audio.src = res.soundUrl;
        audio.volume = block.volume !== undefined ? block.volume : 1;
        audio.playbackRate = block.pitch !== undefined ? block.pitch : 1;
        audio.loop = block.looped || false;
        audio.onended = () => setIsPlayingSoundPreview(false);
        await audio.play();
        setIsPlayingSoundPreview(true);
      }
    } catch (e) {
      console.warn("Error playing sound preview:", e);
      setIsPlayingSoundPreview(false);
    }
  };

  if (block.type === 'Image') {
    return (
      <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab]">
        <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 shrink-0 select-none">
          <Settings size={12} className="text-[#555]" /> Properties - Image
        </div>
        <div className="flex-1 overflow-y-auto has-scrollbar p-3 space-y-3 bg-white text-[11px]">
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Data</legend>
            <div className="field-row-stacked">
              <label htmlFor="name">Name:</label>
              <input 
                id="name"
                type="text" 
                value={block.name || ''} 
                placeholder="Image"
                onChange={e => updateField('name', e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
          </fieldset>
          
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Image Properties</legend>
            <div className="field-row-stacked">
              <label htmlFor="face">Face:</label>
              <select 
                id="face"
                value={block.face || 'Front'}
                onChange={e => updateField('face', e.target.value as any)}
                style={{ width: '100%' }}
              >
                <option value="Front">Front</option>
                <option value="Back">Back</option>
                <option value="Left">Left</option>
                <option value="Right">Right</option>
                <option value="Top">Top</option>
                <option value="Bottom">Bottom</option>
              </select>
            </div>
            
            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <label htmlFor="imageTextureInput">Texture:</label>
              <div className="flex gap-1 mt-1">
                <input 
                  id="imageTextureInput"
                  type="text"
                  placeholder="e.g. 12"
                  value={block.textureId || (block.textureUrl && /^\d+$/.test(block.textureUrl) ? block.textureUrl : '')}
                  onChange={(e) => {
                    // Strictly numbers only - reject URLs and aliases
                    const clean = e.target.value.replace(/\D/g, '');
                    onChange({
                      ...block,
                      textureId: clean,
                      textureUrl: clean
                    });
                  }}
                  style={{ width: '100%', fontSize: '11px' }}
                />
              </div>
            </div>
          </fieldset>
        </div>
      </div>
    );
  }

  if (block.type === 'Sound') {
    return (
      <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab]">
        <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 shrink-0 select-none">
          <Settings size={12} className="text-[#555]" /> Properties - Sound
        </div>
        <div className="flex-1 overflow-y-auto has-scrollbar p-3 space-y-3 bg-white text-[11px]">
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Data</legend>
            <div className="field-row-stacked">
              <label htmlFor="soundName">Name:</label>
              <input 
                id="soundName"
                type="text" 
                value={block.name || ''} 
                placeholder="Sound"
                onChange={e => updateField('name', e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
          </fieldset>

          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Sound Properties</legend>
            <div className="field-row-stacked">
              <label htmlFor="soundIdInput">Sound:</label>
              <div className="flex gap-1 mt-1">
                <input 
                  id="soundIdInput"
                  type="text"
                  placeholder="e.g. 12 or brkid://12"
                  value={block.soundId || ''}
                  onChange={(e) => {
                    onChange({
                      ...block,
                      soundId: e.target.value
                    });
                  }}
                  style={{ width: '100%', fontSize: '11px' }}
                />
              </div>
            </div>

            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <div className="flex justify-between items-center">
                <label htmlFor="soundVol">Volume (0 - 1):</label>
                <span className="font-mono text-[10px] text-gray-600">
                  {Math.round((block.volume !== undefined ? block.volume : 1) * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input 
                  id="soundVol"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={block.volume !== undefined ? block.volume : 1}
                  onChange={e => updateField('volume', parseFloat(e.target.value))}
                  style={{ flex: 1 }}
                />
                <input 
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={block.volume !== undefined ? block.volume : 1}
                  onChange={e => updateField('volume', parseFloat(e.target.value))}
                  style={{ width: '50px', textAlign: 'center' }}
                />
              </div>
            </div>

            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <div className="flex justify-between items-center">
                <label htmlFor="soundPitch">Pitch (0.5 - 2):</label>
                <span className="font-mono text-[10px] text-gray-600">
                  {Number(block.pitch !== undefined ? block.pitch : 1).toFixed(2)}x
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input 
                  id="soundPitch"
                  type="range"
                  min="0.5"
                  max="2"
                  step="0.05"
                  value={block.pitch !== undefined ? block.pitch : 1}
                  onChange={e => updateField('pitch', parseFloat(e.target.value))}
                  style={{ flex: 1 }}
                />
                <input 
                  type="number"
                  min="0.5"
                  max="2"
                  step="0.05"
                  value={block.pitch !== undefined ? block.pitch : 1}
                  onChange={e => updateField('pitch', parseFloat(e.target.value))}
                  style={{ width: '50px', textAlign: 'center' }}
                />
              </div>
            </div>

            <div className="field-row" style={{ marginTop: '8px' }}>
              <input 
                type="checkbox" 
                id="soundLooped"
                checked={block.looped || false}
                onChange={e => updateField('looped', e.target.checked)}
              />
              <label htmlFor="soundLooped">Looped</label>
            </div>

            <div className="field-row" style={{ marginTop: '6px' }}>
              <input 
                type="checkbox" 
                id="soundPlaying"
                checked={block.playing || false}
                onChange={e => updateField('playing', e.target.checked)}
              />
              <label htmlFor="soundPlaying">Play on Start</label>
            </div>

            <div className="mt-3 pt-2 border-t border-gray-200">
              <button
                type="button"
                onClick={handleToggleSoundPreview}
                className="w-full bg-[#f0f0f0] hover:bg-[#e0e0e0] border border-gray-400 py-1 px-2 font-bold flex items-center justify-center gap-1.5 rounded-sm shadow-xs cursor-pointer text-[#333]"
              >
                {isPlayingSoundPreview ? <Pause size={12} className="text-amber-600" /> : <Play size={12} className="text-green-600" />}
                {isPlayingSoundPreview ? 'Stop Audio' : 'Preview Audio'}
              </button>
            </div>
          </fieldset>
        </div>
      </div>
    );
  }

  if (block.type === 'Script') {
    return (
      <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab]">
        <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 shrink-0 select-none">
          <Settings size={12} className="text-[#555]" /> Properties - Script
        </div>
        <div className="flex-1 overflow-y-auto has-scrollbar p-3 space-y-3 bg-white text-[11px]">
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Data</legend>
            <div className="field-row-stacked">
              <label htmlFor="name">Name:</label>
              <input 
                id="name"
                type="text" 
                value={block.name || ''} 
                placeholder="New Script"
                onChange={e => updateField('name', e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
          </fieldset>
        </div>
      </div>
    );
  }

  if (block.type === 'Folder' || block.type === 'Model') {
    // Get all descendant parts recursively
    const getDescendants = (rootId: string): Block[] => {
      if (!allBlocks) return [];
      const res: Block[] = [];
      const queue = [rootId];
      const visited = new Set([rootId]);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const b of allBlocks) {
          if (b.parentId === cur && !visited.has(b.id)) {
            visited.add(b.id);
            res.push(b);
            queue.push(b.id);
          }
        }
      }
      return res;
    };

    const allDescendants = getDescendants(block.id);
    const childParts = allDescendants.filter(b => !b.type || b.type === 'Part');

    // Calculate center position of child parts
    let centerX = block.x ?? 0;
    let centerY = block.y ?? 0;
    let centerZ = block.z ?? 0;
    if (childParts.length > 0) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const p of childParts) {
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
      centerX = Number(((minX + maxX) / 2).toFixed(2));
      centerY = Number(((minY + maxY) / 2).toFixed(2));
      centerZ = Number(((minZ + maxZ) / 2).toFixed(2));
    }

    const updateFolderPos = (axis: 'x' | 'y' | 'z', val: number) => {
      const currentVal = axis === 'x' ? centerX : axis === 'y' ? centerY : centerZ;
      const delta = val - currentVal;
      const updatedFolder = { ...block, [axis]: val };
      if (allBlocks && onUpdateBlocksBatch) {
        const updatedDescendants = childParts.map(d => ({
          ...d,
          [axis]: Number(((d[axis] ?? 0) + delta).toFixed(3))
        }));
        onUpdateBlocksBatch([updatedFolder, ...updatedDescendants]);
      } else {
        onChange(updatedFolder);
      }
    };

    const updateFolderTransparency = (val: number) => {
      const clamped = Math.max(0, Math.min(1, isNaN(val) ? 0 : Math.round(val * 100) / 100));
      const updatedFolder = { ...block, transparency: clamped, opacity: Math.round((1 - clamped) * 100) / 100 };
      if (allBlocks && onUpdateBlocksBatch) {
        const updatedDescendants = childParts.map(d => ({
          ...d,
          transparency: clamped,
          opacity: Math.round((1 - clamped) * 100) / 100
        }));
        onUpdateBlocksBatch([updatedFolder, ...updatedDescendants]);
      } else {
        onChange(updatedFolder);
      }
    };

    const updateFolderBehavior = (field: 'anchored' | 'solid', val: boolean) => {
      const extra = field === 'anchored' ? { anchored: val, pinned: val, pin: val } : { solid: val };
      const updatedFolder = { ...block, ...extra };
      if (allBlocks && onUpdateBlocksBatch) {
        const updatedDescendants = childParts.map(d => ({
          ...d,
          ...extra
        }));
        onUpdateBlocksBatch([updatedFolder, ...updatedDescendants]);
      } else {
        onChange(updatedFolder);
      }
    };

    return (
      <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab]">
        <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center justify-between shrink-0 select-none">
          <span className="flex items-center gap-1">
            {block.type === 'Model' ? <Package size={12} className="text-blue-600" /> : <Folder size={12} className="text-amber-600" />}
            Properties - {block.type === 'Model' ? 'Object' : (isBrickler ? 'NPC Folder' : 'Folder')}
          </span>
          <span className="text-[10px] text-gray-500 font-normal">
            {childParts.length > 0 ? `${childParts.length} parts` : (block.type === 'Model' ? 'Asset' : 'Empty')}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto has-scrollbar p-3 space-y-3 bg-white text-[11px]">
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Data</legend>
            <div className="field-row-stacked">
              <label htmlFor="name">{block.type === 'Model' ? 'Object Name:' : 'Folder Name:'}</label>
              <input 
                id="name"
                type="text" 
                value={block.name || ''} 
                placeholder={block.type === 'Model' ? 'Object' : (isBrickler ? 'NPC' : 'Folder')}
                onChange={e => updateField('name', e.target.value)}
                style={{ width: '100%' }}
              />
            </div>

            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <label htmlFor="modelTransparency">Transparency (0 - 1):</label>
              <div className="flex items-center gap-2">
                <input
                  id="modelTransparency"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={currentTransparency}
                  onChange={e => updateFolderTransparency(parseFloat(e.target.value))}
                  style={{ flex: 1 }}
                />
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={currentTransparency}
                  onChange={e => updateFolderTransparency(parseFloat(e.target.value))}
                  style={{ width: '52px', textAlign: 'center' }}
                />
              </div>
            </div>
          </fieldset>

          {block.type === 'Model' && (
            <fieldset style={{ margin: 0, padding: '10px' }}>
              <legend>Object</legend>
              <div className="field-row-stacked">
                <label htmlFor="modelAssetIdInput">Model:</label>
                <div className="flex gap-1 mt-1">
                  <input 
                    id="modelAssetIdInput"
                    type="text" 
                    placeholder="e.g. 15"
                    value={block.modelAssetId || ''}
                    onChange={e => {
                      // Strictly digits only - reject URLs and aliases
                      const clean = e.target.value.replace(/\D/g, '');
                      onChange({ ...block, modelAssetId: clean });
                    }}
                    style={{ width: '100%', fontSize: '11px' }}
                  />
                </div>
              </div>
            </fieldset>
          )}

          {/* NPC / BRICKLER CONFIGURATION ON THE ROOT FOLDER */}
          {isBrickler && (
            <fieldset style={{ margin: 0, padding: '10px', backgroundColor: '#f9fafb' }}>
              <legend style={{ fontWeight: 'bold', color: '#1d4ed8' }}>NPC / Brickler Avatar</legend>
              
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    let avToUse = userAvatar;
                    if (!avToUse) {
                      try {
                        const saved = localStorage.getItem('brick_user_profile');
                        if (saved) avToUse = JSON.parse(saved).avatar;
                      } catch(e) {}
                    }
                    if (!avToUse) {
                      avToUse = {
                        headColor: '#FFFFFF',
                        torsoColor: '#1B1B1B',
                        legsColor: '#F97316',
                        leftLegColor: '#F97316',
                        rightLegColor: '#F97316',
                        leftArmColor: '#FFFFFF',
                        rightArmColor: '#FFFFFF',
                        faceUrl: 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png',
                        shirtUrl: '',
                        hat: 'none',
                        hatId: 'none'
                      };
                    }
                    updateNpcAvatar({ ...avToUse });
                  }}
                  className="w-full bg-[#3b82f6] hover:bg-[#2563eb] text-white py-1 px-2 font-bold flex items-center justify-center gap-1.5 rounded-sm shadow-sm cursor-pointer transition-colors"
                >
                  <UserCheck size={12} /> Use My Avatar
                </button>

                <div className="space-y-1.5">
                  <div className="font-bold flex items-center gap-1 text-[#333]">
                    <Palette size={11} className="text-[#555]" /> Limb & Body Colors
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[10px]">
                    <div>
                      <label className="block mb-0.5 font-medium">Head:</label>
                      <div className="flex gap-1 items-center">
                        <input 
                          type="color" 
                          value={npcAv.headColor || '#FFFFFF'} 
                          onChange={e => updateNpcAvatar({ headColor: e.target.value })} 
                          className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                        />
                        <span className="font-mono text-[9px]">{npcAv.headColor || '#FFFFFF'}</span>
                      </div>
                    </div>
                    <div>
                      <label className="block mb-0.5 font-medium">Torso:</label>
                      <div className="flex gap-1 items-center">
                        <input 
                          type="color" 
                          value={npcAv.torsoColor || '#1B1B1B'} 
                          onChange={e => updateNpcAvatar({ torsoColor: e.target.value })} 
                          className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                        />
                        <span className="font-mono text-[9px]">{npcAv.torsoColor || '#1B1B1B'}</span>
                      </div>
                    </div>
                    <div>
                      <label className="block mb-0.5 font-medium">Left Arm:</label>
                      <div className="flex gap-1 items-center">
                        <input 
                          type="color" 
                          value={npcAv.leftArmColor || '#FFFFFF'} 
                          onChange={e => updateNpcAvatar({ leftArmColor: e.target.value })} 
                          className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                        />
                        <span className="font-mono text-[9px]">{npcAv.leftArmColor || '#FFFFFF'}</span>
                      </div>
                    </div>
                    <div>
                      <label className="block mb-0.5 font-medium">Right Arm:</label>
                      <div className="flex gap-1 items-center">
                        <input 
                          type="color" 
                          value={npcAv.rightArmColor || '#FFFFFF'} 
                          onChange={e => updateNpcAvatar({ rightArmColor: e.target.value })} 
                          className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                        />
                        <span className="font-mono text-[9px]">{npcAv.rightArmColor || '#FFFFFF'}</span>
                      </div>
                    </div>
                    <div>
                      <label className="block mb-0.5 font-medium">Left Leg:</label>
                      <div className="flex gap-1 items-center">
                        <input 
                          type="color" 
                          value={npcAv.leftLegColor || '#F97316'} 
                          onChange={e => updateNpcAvatar({ leftLegColor: e.target.value, legsColor: e.target.value })} 
                          className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                        />
                        <span className="font-mono text-[9px]">{npcAv.leftLegColor || '#F97316'}</span>
                      </div>
                    </div>
                    <div>
                      <label className="block mb-0.5 font-medium">Right Leg:</label>
                      <div className="flex gap-1 items-center">
                        <input 
                          type="color" 
                          value={npcAv.rightLegColor || '#F97316'} 
                          onChange={e => updateNpcAvatar({ rightLegColor: e.target.value })} 
                          className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                        />
                        <span className="font-mono text-[9px]">{npcAv.rightLegColor || '#F97316'}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Shirt */}
                <div className="space-y-1">
                  <label className="font-bold flex items-center gap-1 text-[#333]">
                    <Shirt size={11} className="text-[#555]" /> Shirt
                  </label>
                  <input 
                    type="text" 
                    placeholder="e.g. 21" 
                    value={shirtInputText} 
                    onChange={e => setShirtInputText(e.target.value)} 
                    onBlur={async () => {
                      const raw = shirtInputText.trim();
                      if (!raw) {
                        updateNpcAvatar({ shirtId: '', shirtUrl: '' });
                      } else {
                        const res = await resolveBricklaAsset(raw);
                        if (res?.imageUrl) {
                          updateNpcAvatar({ shirtId: raw, shirtUrl: res.imageUrl });
                        }
                      }
                    }}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        const raw = shirtInputText.trim();
                        if (!raw) {
                          updateNpcAvatar({ shirtId: '', shirtUrl: '' });
                        } else {
                          const res = await resolveBricklaAsset(raw);
                          if (res?.imageUrl) {
                            updateNpcAvatar({ shirtId: raw, shirtUrl: res.imageUrl });
                          }
                        }
                      }
                    }}
                    style={{ width: '100%', fontSize: '10px' }} 
                  />
                </div>

                {/* Face */}
                <div className="space-y-1">
                  <label className="font-bold flex items-center gap-1 text-[#333]">
                    <Smile size={11} className="text-[#555]" /> Face
                  </label>
                  <input 
                    type="text" 
                    placeholder="e.g. 21" 
                    value={faceInputText} 
                    onChange={e => setFaceInputText(e.target.value)} 
                    onBlur={async () => {
                      const raw = faceInputText.trim();
                      if (!raw) {
                        updateNpcAvatar({ faceId: '', faceUrl: 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png' });
                      } else {
                        const res = await resolveBricklaAsset(raw);
                        if (res?.imageUrl) {
                          updateNpcAvatar({ faceId: raw, faceUrl: res.imageUrl });
                        }
                      }
                    }}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        const raw = faceInputText.trim();
                        if (!raw) {
                          updateNpcAvatar({ faceId: '', faceUrl: 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png' });
                        } else {
                          const res = await resolveBricklaAsset(raw);
                          if (res?.imageUrl) {
                            updateNpcAvatar({ faceId: raw, faceUrl: res.imageUrl });
                          }
                        }
                      }
                    }}
                    style={{ width: '100%', fontSize: '10px' }} 
                  />
                </div>

                {/* Hat */}
                <div className="space-y-1">
                  <label className="font-bold flex items-center gap-1 text-[#333]">
                    <Crown size={11} className="text-[#555]" /> Hat
                  </label>
                  <input 
                    type="text" 
                    placeholder="e.g. 21, 14, 15" 
                    value={hatsInputText} 
                    onChange={e => setHatsInputText(e.target.value)} 
                    onBlur={e => handleApplyMultiHats(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        handleApplyMultiHats((e.target as HTMLInputElement).value);
                      }
                    }}
                    style={{ width: '100%', fontSize: '10px' }} 
                  />

                  {npcAv.wornHats && npcAv.wornHats.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {npcAv.wornHats.map((hat, idx) => {
                        const hatId = typeof hat === 'string' ? hat : (hat as any).id;
                        return (
                          <span key={idx} className="inline-flex items-center gap-1 bg-blue-100 text-blue-800 text-[10px] px-1.5 py-0.5 rounded font-semibold border border-blue-200">
                            <span>{`ID #${hatId}`}</span>
                            <button 
                              type="button" 
                              onClick={() => updateSlotHat(idx)}
                              className="hover:bg-blue-200 text-blue-900 rounded px-1 font-bold cursor-pointer"
                              title="Remove hat"
                            >
                              ×
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </fieldset>
          )}

          {childParts.length === 0 ? (
            <fieldset style={{ margin: 0, padding: '10px' }}>
              <legend>Transform</legend>
              <div className="field-row-stacked">
                <label>Position (X, Y, Z):</label>
                <div className="flex gap-1">
                  <input type="number" value={block.x} onChange={e => updatePos('x', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" value={block.y} onChange={e => updatePos('y', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" value={block.z} onChange={e => updatePos('z', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                </div>
              </div>

              <div className="field-row-stacked" style={{ marginTop: '8px' }}>
                <label>Scale / Size (X, Y, Z):</label>
                <div className="flex gap-1">
                  <input type="number" step="0.5" min="0.1" value={block.scale?.[0] || 1} onChange={e => updateScale(0, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" step="0.5" min="0.1" value={block.scale?.[1] || 1} onChange={e => updateScale(1, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" step="0.5" min="0.1" value={block.scale?.[2] || 1} onChange={e => updateScale(2, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                </div>
              </div>

              <div className="field-row-stacked" style={{ marginTop: '8px' }}>
                <label>Rotation / Angle (X, Y, Z):</label>
                <div className="flex gap-1">
                  <input type="number" step="15" value={block.rotation?.[0] || 0} onChange={e => updateRot(0, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" step="15" value={block.rotation?.[1] || 0} onChange={e => updateRot(1, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" step="15" value={block.rotation?.[2] || 0} onChange={e => updateRot(2, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                </div>
              </div>
            </fieldset>
          ) : (
            <fieldset style={{ margin: 0, padding: '10px' }}>
              <legend>Transform (Folder Model)</legend>
              <div className="field-row-stacked">
                <label>Position (X, Y, Z):</label>
                <div className="flex gap-1">
                  <input type="number" step="0.5" value={centerX} onChange={e => updateFolderPos('x', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" step="0.5" value={centerY} onChange={e => updateFolderPos('y', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                  <input type="number" step="0.5" value={centerZ} onChange={e => updateFolderPos('z', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
                </div>
                <span className="text-[9.5px] text-gray-500 mt-1 block">Moving or scripting this folder moves all {childParts.length} blocks inside it together.</span>
              </div>
            </fieldset>
          )}

          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Behavior</legend>
            <div className="field-row">
              <input 
                type="checkbox" 
                id="folderPinToggle"
                checked={block.pinned !== undefined ? block.pinned : (block.pin !== undefined ? block.pin : (block.anchored !== undefined ? block.anchored : true))} 
                onChange={e => {
                  if (childParts.length > 0) {
                    updateFolderBehavior('anchored', e.target.checked);
                  } else {
                    const val = e.target.checked;
                    onChange({ ...block, pinned: val, pin: val, anchored: val });
                  }
                }} 
              />
              <label htmlFor="folderPinToggle">{childParts.length > 0 ? 'Pin All Parts in Folder' : 'Pin'}</label>
            </div>
            <div className="field-row" style={{ marginTop: '6px' }}>
              <input 
                type="checkbox" 
                id="folderCanCollide"
                checked={block.solid !== false} 
                onChange={e => {
                  if (childParts.length > 0) {
                    updateFolderBehavior('solid', e.target.checked);
                  } else {
                    updateField('solid', e.target.checked);
                  }
                }} 
              />
              <label htmlFor="folderCanCollide">{childParts.length > 0 ? 'Collide All Parts in Folder' : 'Collide'}</label>
            </div>
          </fieldset>

          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Folder Actions</legend>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  const newBlock: Block = { 
                    id: `block_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`, 
                    type: 'Part', 
                    parentId: block.id, 
                    name: 'Part', 
                    x: centerX, 
                    y: centerY + 1, 
                    z: centerZ, 
                    color: '#cccccc',
                    scale: [2, 1, 2],
                    shape: 'cube',
                    solid: true
                  };
                  onAddBlock?.(newBlock);
                }}
                className="w-full bg-[#f0f0f0] hover:bg-[#e0e0e0] border border-gray-400 py-1 px-2 font-bold flex items-center justify-center gap-1.5 rounded-sm shadow-xs cursor-pointer text-[#333]"
              >
                <Plus size={12} className="text-green-600" /> Add Part inside Folder
              </button>
              {onUngroup && childParts.length > 0 && (
                <button
                  type="button"
                  onClick={() => onUngroup(block.id)}
                  className="w-full bg-[#f0f0f0] hover:bg-[#e0e0e0] border border-gray-400 py-1 px-2 font-bold flex items-center justify-center gap-1.5 rounded-sm shadow-xs cursor-pointer text-[#333]"
                >
                  <Boxes size={12} className="text-blue-600" /> Unpack Folder Blocks
                </button>
              )}
            </div>
          </fieldset>
        </div>
      </div>
    );
  }

  if (block.type === 'Tool' || (block as any).isTool) {
    const childScript = allBlocks?.find(b => b.parentId === block.id && b.type === 'Script');

    return (
      <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab]">
        <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center justify-between shrink-0 select-none">
          <span className="flex items-center gap-1">
            <Wrench size={12} className="text-purple-600" /> Properties - Tool ({block.name || 'Tool'})
          </span>
        </div>

        <div className="flex-1 overflow-y-auto has-scrollbar p-3 space-y-3 bg-white text-[11px]">
          {/* Tool Data */}
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Tool Data</legend>
            <div className="field-row-stacked">
              <label htmlFor="toolName">Name:</label>
              <input 
                id="toolName"
                type="text" 
                value={block.name || ''} 
                placeholder="Tool Name"
                onChange={e => updateField('name', e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
          </fieldset>

          {/* Behavior & Display */}
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Tool Appearance</legend>

            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <label>Hotbar Image:</label>
              <div className="mt-1">
                <input 
                  type="file" 
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      try {
                        const url = await uploadToCloudinary(file);
                        updateField('iconUrl', url);
                      } catch (err) {
                        alert('Failed to upload image: ' + err);
                      }
                    }
                  }}
                />
              </div>
            </div>
          </fieldset>

          {/* Script Action */}
          <fieldset style={{ margin: 0, padding: '10px' }}>
            <legend>Tool Script</legend>
            {childScript || block.source ? (
              <div className="space-y-1.5">
                <div className="text-[10px] text-green-700 font-semibold flex items-center gap-1">
                  <FileCode size={12} /> Script active: {childScript ? childScript.name : 'Embedded script'}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const newScript: Block = {
                    id: 'script_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                    type: 'Script',
                    parentId: block.id,
                    name: `${block.name || 'Tool'}_Script`,
                    source: `-- Brickla Tool Script for ${block.name || 'Tool'}\nlocal tool = entity\n\ntool:on("equipped", function(player)\n  print(player.name .. " equipped " .. tool.name)\nend)\n\ntool:on("activated", function(player)\n  print(player.name .. " activated " .. tool.name)\n  tool:swing()\nend)\n\ntool:on("unequipped", function(player)\n  print(player.name .. " unequipped " .. tool.name)\nend)\n`,
                    x: 0, y: 0, z: 0, color: '#ffffff'
                  };
                  onAddBlock?.(newScript);
                }}
                className="w-full bg-[#f0f0f0] hover:bg-[#e0e0e0] border border-gray-400 py-1 px-2 font-bold flex items-center justify-center gap-1.5 rounded-sm shadow-xs cursor-pointer text-[#333]"
              >
                <Plus size={12} className="text-blue-600" /> Add Script into Tool
              </button>
            )}
          </fieldset>
        </div>
      </div>
    );
  }

  return (
    <div className="win7 flex flex-col h-full bg-[#f0f0f0] text-black font-sans border-b border-[#ababab]">
      <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 shrink-0 select-none">
        <Settings size={12} className="text-[#555]" /> Properties {isBrickler ? '- Brickler' : ''}
      </div>

      <div className="flex-1 overflow-y-auto has-scrollbar p-3 space-y-3 bg-white text-[11px]">
        {/* Data */}
        <fieldset style={{ margin: 0, padding: '10px' }}>
          <legend>Data</legend>
          <div className="field-row-stacked">
            <label htmlFor="name">Name:</label>
            <input 
              id="name"
              type="text" 
              value={block.name || ''} 
              placeholder={isBrickler ? 'Brickler' : `Part_${block.shape || 'Cube'}`}
              onChange={e => updateField('name', e.target.value)}
              style={{ width: '100%' }}
            />
          </div>
        </fieldset>

        {/* BRICKLER CUSTOMIZATION SECTION */}
        {isBrickler && (
          <fieldset style={{ margin: 0, padding: '10px', backgroundColor: '#f9fafb' }}>
            <legend style={{ fontWeight: 'bold', color: '#1d4ed8' }}>Brickler Avatar</legend>
            
            <div className="space-y-2.5">
              {/* Use My Avatar Button */}
              <button
                type="button"
                onClick={() => {
                  let avToUse = userAvatar;
                  if (!avToUse) {
                    try {
                      const saved = localStorage.getItem('brick_user_profile');
                      if (saved) avToUse = JSON.parse(saved).avatar;
                    } catch(e) {}
                  }
                  if (!avToUse) {
                    avToUse = {
                      headColor: '#FFD700',
                      torsoColor: '#ef4444',
                      legsColor: '#1d4ed8',
                      leftLegColor: '#1d4ed8',
                      rightLegColor: '#1d4ed8',
                      leftArmColor: '#FFD700',
                      rightArmColor: '#FFD700',
                      faceUrl: 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png',
                      shirtUrl: '',
                      hat: 'none',
                      hatId: 'none'
                    };
                  }
                  onChange({
                    ...block,
                    npcAvatar: { ...avToUse },
                    color: avToUse.torsoColor || block.color
                  });
                }}
                className="w-full bg-[#3b82f6] hover:bg-[#2563eb] text-white py-1 px-2 font-bold flex items-center justify-center gap-1.5 rounded-sm shadow-sm cursor-pointer transition-colors"
              >
                <UserCheck size={12} /> Use My Avatar
              </button>

              {/* Body Colors */}
              <div className="space-y-1.5">
                <div className="font-bold flex items-center gap-1 text-[#333]">
                  <Palette size={11} className="text-[#555]" /> Body Colors
                </div>
                <div className="grid grid-cols-2 gap-2 text-[10px]">
                  <div>
                    <label className="block mb-0.5 font-medium">Head:</label>
                    <div className="flex gap-1 items-center">
                      <input 
                        type="color" 
                        value={npcAv.headColor || '#FFD700'} 
                        onChange={e => updateNpcAvatar({ headColor: e.target.value })} 
                        className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                      />
                      <span className="font-mono text-[9px]">{npcAv.headColor || '#FFD700'}</span>
                    </div>
                  </div>
                  <div>
                    <label className="block mb-0.5 font-medium">Torso:</label>
                    <div className="flex gap-1 items-center">
                      <input 
                        type="color" 
                        value={npcAv.torsoColor || block.color || '#ef4444'} 
                        onChange={e => updateNpcAvatar({ torsoColor: e.target.value })} 
                        className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                      />
                      <span className="font-mono text-[9px]">{npcAv.torsoColor || block.color || '#ef4444'}</span>
                    </div>
                  </div>
                  <div>
                    <label className="block mb-0.5 font-medium">Legs:</label>
                    <div className="flex gap-1 items-center">
                      <input 
                        type="color" 
                        value={npcAv.legsColor || npcAv.leftLegColor || '#1d4ed8'} 
                        onChange={e => updateNpcAvatar({ legsColor: e.target.value, leftLegColor: e.target.value, rightLegColor: e.target.value })} 
                        className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                      />
                      <span className="font-mono text-[9px]">{npcAv.legsColor || npcAv.leftLegColor || '#1d4ed8'}</span>
                    </div>
                  </div>
                  <div>
                    <label className="block mb-0.5 font-medium">Arms:</label>
                    <div className="flex gap-1 items-center">
                      <input 
                        type="color" 
                        value={npcAv.leftArmColor || npcAv.headColor || '#FFD700'} 
                        onChange={e => updateNpcAvatar({ leftArmColor: e.target.value, rightArmColor: e.target.value })} 
                        className="w-6 h-6 p-0 border border-gray-400 cursor-pointer rounded-xs" 
                      />
                      <span className="font-mono text-[9px]">{npcAv.leftArmColor || npcAv.headColor || '#FFD700'}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Shirt */}
              <div className="space-y-1">
                <label className="font-bold flex items-center gap-1 text-[#333]">
                  <Shirt size={11} className="text-[#555]" /> Shirt
                </label>
                <input 
                  type="text" 
                  placeholder="e.g. 21" 
                  value={shirtInputText} 
                  onChange={e => setShirtInputText(e.target.value)} 
                  onBlur={async () => {
                    const raw = shirtInputText.trim();
                    if (!raw) {
                      updateNpcAvatar({ shirtId: '', shirtUrl: '' });
                    } else {
                      const res = await resolveBricklaAsset(raw);
                      if (res?.imageUrl) {
                        updateNpcAvatar({ shirtId: raw, shirtUrl: res.imageUrl });
                      }
                    }
                  }}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter') {
                      const raw = shirtInputText.trim();
                      if (!raw) {
                        updateNpcAvatar({ shirtId: '', shirtUrl: '' });
                      } else {
                        const res = await resolveBricklaAsset(raw);
                        if (res?.imageUrl) {
                          updateNpcAvatar({ shirtId: raw, shirtUrl: res.imageUrl });
                        }
                      }
                    }
                  }}
                  style={{ width: '100%', fontSize: '10px' }} 
                />
              </div>

              {/* Face */}
              <div className="space-y-1">
                <label className="font-bold flex items-center gap-1 text-[#333]">
                  <Smile size={11} className="text-[#555]" /> Face
                </label>
                <input 
                  type="text" 
                  placeholder="e.g. 21" 
                  value={faceInputText} 
                  onChange={e => setFaceInputText(e.target.value)} 
                  onBlur={async () => {
                    const raw = faceInputText.trim();
                    if (!raw) {
                      updateNpcAvatar({ faceId: '', faceUrl: 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png' });
                    } else {
                      const res = await resolveBricklaAsset(raw);
                      if (res?.imageUrl) {
                        updateNpcAvatar({ faceId: raw, faceUrl: res.imageUrl });
                      }
                    }
                  }}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter') {
                      const raw = faceInputText.trim();
                      if (!raw) {
                        updateNpcAvatar({ faceId: '', faceUrl: 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png' });
                      } else {
                        const res = await resolveBricklaAsset(raw);
                        if (res?.imageUrl) {
                          updateNpcAvatar({ faceId: raw, faceUrl: res.imageUrl });
                        }
                      }
                    }
                  }}
                  style={{ width: '100%', fontSize: '10px' }} 
                />
              </div>

              {/* Hat */}
              <div className="space-y-1">
                <label className="font-bold flex items-center gap-1 text-[#333]">
                  <Crown size={11} className="text-[#555]" /> Hat
                </label>
                <input 
                  type="text" 
                  placeholder="e.g. 21, 14, 15" 
                  value={hatsInputText} 
                  onChange={e => setHatsInputText(e.target.value)} 
                  onBlur={e => handleApplyMultiHats(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      handleApplyMultiHats((e.target as HTMLInputElement).value);
                    }
                  }}
                  style={{ width: '100%', fontSize: '10px' }} 
                />

                {/* Equipped Hats Badges */}
                {npcAv.wornHats && npcAv.wornHats.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {npcAv.wornHats.map((hat, idx) => {
                      const hatId = typeof hat === 'string' ? hat : (hat as any).id;
                      return (
                        <span key={idx} className="inline-flex items-center gap-1 bg-blue-100 text-blue-800 text-[10px] px-1.5 py-0.5 rounded font-semibold border border-blue-200">
                          <span>{`ID #${hatId}`}</span>
                          <button 
                            type="button" 
                            onClick={() => updateSlotHat(idx)}
                            className="hover:bg-blue-200 text-blue-900 rounded px-1 font-bold cursor-pointer"
                            title="Remove hat"
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </fieldset>
        )}

        {/* Appearance */}
        <fieldset style={{ margin: 0, padding: '10px' }}>
          <legend>Appearance</legend>
          
          <div className="space-y-2 text-[11px]">
            <div className="flex items-center justify-between">
              <label htmlFor="color">Color</label>
              <div className="flex gap-2 items-center">
                <span className="font-mono text-gray-600">{block.color}</span>
                <input 
                  type="color" 
                  value={block.color} 
                  onChange={e => {
                    updateField('color', e.target.value);
                    if (isBrickler) {
                      updateNpcAvatar({ torsoColor: e.target.value });
                    }
                  }} 
                  className="w-6 h-6 p-0 border border-gray-400 cursor-pointer"
                />
              </div>
            </div>

            <div className="flex items-center justify-between">
              <label htmlFor="blockMaterial">Material</label>
              <select
                id="blockMaterial"
                value={block.material || 'plastic'}
                onChange={e => {
                  const mat = e.target.value as any;
                  const newProps: Partial<Block> = { material: mat };
                  if (mat === 'glass' && block.transparency === undefined) {
                    newProps.transparency = 0.5;
                  }
                  onChange({ ...block, ...newProps });
                }}
                className="border border-gray-400 p-1"
                style={{ width: '120px' }}
              >
                <option value="plastic">Plastic</option>
                <option value="neon">Neon</option>
                <option value="glass">Glass</option>
              </select>
            </div>

            <div className="field-row-stacked" style={{ marginTop: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label htmlFor="blockTransparency">Transparency (0 - 1):</label>
                <span style={{ fontFamily: 'monospace', fontSize: '10px', color: '#555' }}>
                  {Math.round(currentTransparency * 100)}%
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  id="blockTransparency"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={currentTransparency}
                  onChange={e => updateBlockTransparency(parseFloat(e.target.value))}
                  style={{ flex: 1 }}
                />
                <input
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={currentTransparency}
                  onChange={e => updateBlockTransparency(parseFloat(e.target.value))}
                  style={{ width: '52px', textAlign: 'center' }}
                />
              </div>
            </div>
          </div>
        </fieldset>

        {/* Transform */}
        <fieldset style={{ margin: 0, padding: '10px' }}>
          <legend>Transform</legend>
          <div className="field-row-stacked">
            <label>Position (X, Y, Z):</label>
            <div className="flex gap-1">
              <input type="number" value={block.x} onChange={e => updatePos('x', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
              <input type="number" value={block.y} onChange={e => updatePos('y', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
              <input type="number" value={block.z} onChange={e => updatePos('z', Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
            </div>
          </div>

          <div className="field-row-stacked" style={{ marginTop: '8px' }}>
            <label>Scale / Size (X, Y, Z):</label>
            <div className="flex gap-1">
              <input type="number" step="0.5" min="0.5" value={block.scale?.[0] || 1} onChange={e => updateScale(0, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
              <input type="number" step="0.5" min="0.5" value={block.scale?.[1] || 1} onChange={e => updateScale(1, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
              <input type="number" step="0.5" min="0.5" value={block.scale?.[2] || 1} onChange={e => updateScale(2, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
            </div>
          </div>

          <div className="field-row-stacked" style={{ marginTop: '8px' }}>
            <label>Rotation / Angle (X, Y, Z):</label>
            <div className="flex gap-1">
              <input type="number" step="15" value={block.rotation?.[0] || 0} onChange={e => updateRot(0, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
              <input type="number" step="15" value={block.rotation?.[1] || 0} onChange={e => updateRot(1, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
              <input type="number" step="15" value={block.rotation?.[2] || 0} onChange={e => updateRot(2, Number(e.target.value))} style={{ width: '100%', textAlign: 'center' }} />
            </div>
          </div>
        </fieldset>

        {/* Logic & Triggers */}
        <fieldset style={{ margin: 0, padding: '10px' }}>
          <legend>Behavior</legend>
          <div className="field-row">
            <input 
              type="checkbox" 
              id="pinToggle"
              checked={block.pinned !== undefined ? block.pinned : (block.pin !== undefined ? block.pin : (block.anchored !== undefined ? block.anchored : true))} 
              onChange={e => {
                const val = e.target.checked;
                onChange({ ...block, pinned: val, pin: val, anchored: val });
              }} 
            />
            <label htmlFor="pinToggle">Pin</label>
          </div>
          <div className="field-row" style={{ marginTop: '6px' }}>
            <input 
              type="checkbox" 
              id="canCollide"
              checked={block.solid !== false} 
              onChange={e => updateField('solid', e.target.checked)} 
            />
            <label htmlFor="canCollide">Collide</label>
          </div>
        </fieldset>
      </div>
    </div>
  );
}
