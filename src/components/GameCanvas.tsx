import { ScriptEditor } from "./ScriptEditor";
import { GameLoadingScreen } from "./GameLoadingScreen";
import { DeveloperConsole } from "./DeveloperConsole";
import { AvatarDisplay } from "./Avatar2D";
import { MobileGameControls } from "./MobileGameControls";
import { ErrorBoundary } from "./ErrorBoundary";
import { isLikelyMobileDevice } from "../../Engine/mobileTouchState";
import appConfig from "../config/appConfig";
import {
  PlayerListFriendIcon,
  PlayerListFriendIncomingIcon,
  PlayerListFriendPendingIcon,
  PlayerListCreatorIcon,
  PlayerListAdminIcon,
  PlayerListDevIcon,
  PlayerListModIcon,
  PlayerListReportIcon,
  PlayerListUnfriendIcon
} from "./PlayerListIcons";
import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { runLuaScript } from '../api/luaApi';
import { 
  createGameApi,
  dispatchEntityMouseDown, 
  dispatchEntityClick, 
  dispatchEntityMouseUp, 
  dispatchEntityInteract,
  dispatchEntityTouched,
  dispatchInputMouseDown, 
  dispatchInputMouseUp, 
  dispatchInputMouseMove, 
  dispatchKeyDown, 
  dispatchKeyUp, 
  resetRuntimeSession,
  activeSession,
  pushDevConsoleLog,
  setMasterAudioVolume,
  dispatchNetworkMessage,
  dispatchPlayerAdded,
  dispatchMapLoaded,
  dispatchLeavingMap,
  dispatchPlayerRemoving,
  createRemotePlayerProxy,
  syncRemoteTeamsList,
  syncRemoteLighting,
  dispatchToolEquipped,
  dispatchToolUnequipped,
  dispatchToolActivated,
  dispatchToolDeactivated,
  dispatchDropTool,
  classifyScriptExecution,
  shouldRunScriptOnStartup,
  computeHostAuthority,
  dispatchFrameUpdate,
  dispatchChatMessage
} from '../api/GameApiBridge';
import { applyGuiSyncMessage, mountGuiHtmlFromSource, mountHtmlSnippet, unmountHtmlSnippet } from '../api/guiScriptEngine';
import { notifyLocalHealth, isLocalForceFielded, isLocalForceFieldVisible, isPlayerForceFieldVisibleByUid, getActiveSeatStates, applySeatStateUpdate } from '../api/extendedApi';
import { playerRegistry } from '../api/playersApi';
import { playerStateStore } from '../runtime/playerStateStore';
import { createBlockUpdateApplier, isLocalOnlyBlock, BlockXformEntry } from '../runtime/blockReplication';
import { Canvas, useThree, useFrame, useLoader } from '@react-three/fiber';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { useSearchParams } from 'react-router-dom';
import { OrbitControls, useTexture, TransformControls, useGLTF, Html } from '@react-three/drei';
import * as THREE from 'three';
import { Block, Game, UserProfile, DEFAULT_GUEST_AVATAR } from '../types';
import { resolveAvatar, resolveUploadedAssetById, resolveBricklaAsset, getAssetById } from '../services/assetService';
import { playAudioWithUnlock, cancelPendingAudio, cancelAllPendingAudio } from '../utils/audioPlayback';
import { PlayerController } from '../../Engine/PlayerController';
import { Skybox } from '../../Engine/Skybox';
import { Character, ChatBubble } from '../../Engine/Character';
import { studsToUnits, unitsToStuds, STUD_TO_UNITS } from '../../Engine/constants';
import { PhysicsEngine, isBlockPinned } from '../../Engine/PhysicsEngine';
import { Explorer, Properties } from './Studio';
import { Toolbox, ToolboxItem } from '../../Engine/Toolbox';
import { useLanguage } from '../contexts/LanguageContext';
import { useSettings } from '../contexts/SettingsContext';
import { db, auth, ensureAnonymousAuth } from '../firebase';
import { doc, updateDoc, getDoc, collection, addDoc, serverTimestamp, onSnapshot, getDocs, query, where, limit, setDoc, runTransaction } from 'firebase/firestore';
import { P2PManager, RemotePlayerState } from '../services/p2pService';
import { allocateOrFindServerId } from '../services/gameServerClient';
import { scriptReplicationService, type ScriptReplicationSnapshot } from '../services/scriptReplicationService';
import { uploadToCloudinary } from '../services/cloudinary';
import { Play, Square, Save, Plus, Layers, MousePointer2, Maximize, RotateCw, FileCode, Move, Camera, Terminal, MessageSquare, X } from 'lucide-react';
import { filterTextRemote, isValidUrl } from '../utils';
import {
  sharedBoxGeometry,
  sharedPlaneGeometry,
  sharedSphereGeometry,
  sharedCylinderGeometry,
  sharedConeGeometry,
  sharedTruncatedConeGeometry,
  getSharedWedgeGeometry,
  getSharedCornerWedgeGeometry,
  getSharedTubeGeometry,
  blockTextureCache,
  getSharedStudsTexture,
  getSharedCustomTexture
} from './blockRenderingShared';
import { InstancedBlockBatcher, InstancedBlockBatcherHandle, canInstanceBlock } from './InstancedBlockBatcher';

// Wedge / Ramp custom geometry helper
function WedgeGeometry() {
  const geom = useMemo(() => getSharedWedgeGeometry(), []);
  return <primitive object={geom} attach="geometry" dispose={null} />;
}

// Corner Wedge geometry helper
function CornerWedgeGeometry() {
  const geom = useMemo(() => getSharedCornerWedgeGeometry(), []);
  return <primitive object={geom} attach="geometry" dispose={null} />;
}

// Tube / Pipe geometry helper
function TubeGeometry() {
  const geom = useMemo(() => getSharedTubeGeometry(), []);
  return <primitive object={geom} attach="geometry" dispose={null} />;
}

const _boxSelectorVec = new THREE.Vector3();

function BoxSelector({
  selectionBox,
  blocks,
  onSelectBlocks,
  activeTool
}: {
  selectionBox: { startX: number; startY: number; currentX: number; currentY: number; isMulti: boolean } | null;
  blocks: Block[];
  onSelectBlocks: (ids: string[], isMulti: boolean) => void;
  activeTool: string;
}) {
  const { camera, size } = useThree();

  useEffect(() => {
    if (!selectionBox || activeTool !== 'select') return;

    const minX = Math.min(selectionBox.startX, selectionBox.currentX);
    const maxX = Math.max(selectionBox.startX, selectionBox.currentX);
    const minY = Math.min(selectionBox.startY, selectionBox.currentY);
    const maxY = Math.max(selectionBox.startY, selectionBox.currentY);

    const dx = maxX - minX;
    const dy = maxY - minY;

    if (dx < 8 || dy < 8) return;

    const enclosedIds: string[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === 'Script' || b.type === 'Folder' || b.type === 'Image' || b.type === 'Sound' || b.type === 'Tool') continue;
      _boxSelectorVec.set(studsToUnits(b.x), studsToUnits(b.y), studsToUnits(b.z));
      _boxSelectorVec.project(camera);

      const sx = ((_boxSelectorVec.x + 1) * size.width) / 2;
      const sy = ((-_boxSelectorVec.y + 1) * size.height) / 2;

      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
        enclosedIds.push(b.id);
      }
    }

    if (enclosedIds.length > 0) {
      onSelectBlocks(enclosedIds, selectionBox.isMulti);
    }
  }, [selectionBox?.currentX, selectionBox?.currentY, selectionBox?.startX, selectionBox?.startY]);

  return null;
}

export function getExpandedBlocksWithChildren(allBlocks: Block[], selectedIds: string[]): Block[] {
  if (!selectedIds || selectedIds.length === 0) return [];
  const resultIds = new Set<string>();
  const queue = [...selectedIds];

  // Pre-index children by parentId to avoid O(N * S) scans
  const childrenMap = new Map<string, string[]>();
  for (let i = 0; i < allBlocks.length; i++) {
    const b = allBlocks[i];
    if (b.parentId) {
      const list = childrenMap.get(b.parentId);
      if (list) list.push(b.id);
      else childrenMap.set(b.parentId, [b.id]);
    }
  }

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (resultIds.has(currentId)) continue;
    resultIds.add(currentId);

    const children = childrenMap.get(currentId);
    if (children) {
      for (let i = 0; i < children.length; i++) {
        const cid = children[i];
        if (!resultIds.has(cid)) queue.push(cid);
      }
    }
  }

  return allBlocks.filter(b => resultIds.has(b.id));
}

const _gizmoDeltaPos = new THREE.Vector3();
const _gizmoPivotQuat = new THREE.Quaternion();
const _gizmoTempVec = new THREE.Vector3();
const _gizmoTempOffset = new THREE.Vector3();

function SelectionTransformGizmo({
  selectedBlocks,
  activeTool,
  onUpdateBlocksBatch,
}: {
  selectedBlocks: Block[];
  activeTool: 'move' | 'grow' | 'rotate';
  onUpdateBlocksBatch: (updatedBlocks: Block[]) => void;
}) {
  const transformRef = useRef<any>(null);
  const pivotGroupRef = useRef<THREE.Group>(null);

  const isDraggingRef = useRef(false);
  const initialPivotPosRef = useRef<THREE.Vector3>(new THREE.Vector3());
  const initialStateMapRef = useRef<Map<string, {
    id: string;
    pos: THREE.Vector3;
    scale: [number, number, number];
    rotation: [number, number, number];
  }>>(new Map());

  // Compute center of selected blocks (prefer physical 3D blocks over pure folders)
  const pivotPosition = useMemo<[number, number, number]>(() => {
    if (selectedBlocks.length === 0) return [0, 0, 0];
    let physCount = 0;
    let physSumX = 0, physSumY = 0, physSumZ = 0;
    let allSumX = 0, allSumY = 0, allSumZ = 0;
    for (let i = 0; i < selectedBlocks.length; i++) {
      const b = selectedBlocks[i];
      const ux = studsToUnits(b.x || 0);
      const uy = studsToUnits(b.y || 0);
      const uz = studsToUnits(b.z || 0);
      allSumX += ux;
      allSumY += uy;
      allSumZ += uz;
      if (b.type !== 'Folder' && b.type !== 'Script' && b.type !== 'Sound' && b.type !== 'Image') {
        physCount++;
        physSumX += ux;
        physSumY += uy;
        physSumZ += uz;
      }
    }
    if (physCount > 0) {
      return [physSumX / physCount, physSumY / physCount, physSumZ / physCount];
    }
    return [
      allSumX / selectedBlocks.length,
      allSumY / selectedBlocks.length,
      allSumZ / selectedBlocks.length
    ];
  }, [selectedBlocks]);

  useEffect(() => {
    if (!isDraggingRef.current && pivotGroupRef.current) {
      pivotGroupRef.current.position.set(...pivotPosition);
      pivotGroupRef.current.rotation.set(0, 0, 0);
      pivotGroupRef.current.scale.set(1, 1, 1);
    }
  }, [pivotPosition]);

  const updateBlocksFromPivot = (snap: boolean) => {
    if (!pivotGroupRef.current) return;
    const currentPivot = pivotGroupRef.current;
    const initialPivotPos = initialPivotPosRef.current;

    _gizmoDeltaPos.subVectors(currentPivot.position, initialPivotPos);
    const rotEuler = currentPivot.rotation;
    _gizmoPivotQuat.setFromEuler(rotEuler);
    const scaleVec = currentPivot.scale;
    const initMap = initialStateMapRef.current;

    const updated: Block[] = new Array(selectedBlocks.length);
    for (let i = 0; i < selectedBlocks.length; i++) {
      const b = selectedBlocks[i];
      const init = initMap.get(b.id);
      if (!init) {
        updated[i] = b;
        continue;
      }

      if (activeTool === 'move') {
        _gizmoTempVec.addVectors(init.pos, _gizmoDeltaPos);
        let rawX = _gizmoTempVec.x / STUD_TO_UNITS;
        let rawY = _gizmoTempVec.y / STUD_TO_UNITS;
        let rawZ = _gizmoTempVec.z / STUD_TO_UNITS;

        if (snap) {
          rawX = Math.round(rawX * 10) / 10;
          rawY = Math.round(rawY * 10) / 10;
          rawZ = Math.round(rawZ * 10) / 10;
        }

        updated[i] = { ...b, x: rawX, y: rawY, z: rawZ };
      } else if (activeTool === 'rotate') {
        _gizmoTempOffset.subVectors(init.pos, initialPivotPos).applyQuaternion(_gizmoPivotQuat);
        _gizmoTempVec.addVectors(initialPivotPos, _gizmoTempOffset);

        let rawX = _gizmoTempVec.x / STUD_TO_UNITS;
        let rawY = _gizmoTempVec.y / STUD_TO_UNITS;
        let rawZ = _gizmoTempVec.z / STUD_TO_UNITS;

        const rotDeltaY = THREE.MathUtils.radToDeg(rotEuler.y);
        const rotDeltaX = THREE.MathUtils.radToDeg(rotEuler.x);
        const rotDeltaZ = THREE.MathUtils.radToDeg(rotEuler.z);

        let snapRotX = init.rotation[0] + rotDeltaX;
        let snapRotY = init.rotation[1] + rotDeltaY;
        let snapRotZ = init.rotation[2] + rotDeltaZ;

        if (snap) {
          rawX = Math.round(rawX * 10) / 10;
          rawY = Math.round(rawY * 10) / 10;
          rawZ = Math.round(rawZ * 10) / 10;
          snapRotX = Math.round(snapRotX / 5) * 5;
          snapRotY = Math.round(snapRotY / 5) * 5;
          snapRotZ = Math.round(snapRotZ / 5) * 5;
        }

        updated[i] = {
          ...b,
          x: rawX,
          y: rawY,
          z: rawZ,
          rotation: [(snapRotX % 360 + 360) % 360, (snapRotY % 360 + 360) % 360, (snapRotZ % 360 + 360) % 360]
        };
      } else if (activeTool === 'grow') {
        _gizmoTempOffset.subVectors(init.pos, initialPivotPos);
        _gizmoTempOffset.x *= scaleVec.x;
        _gizmoTempOffset.y *= scaleVec.y;
        _gizmoTempOffset.z *= scaleVec.z;
        _gizmoTempVec.addVectors(initialPivotPos, _gizmoTempOffset);

        let rawX = _gizmoTempVec.x / STUD_TO_UNITS;
        let rawY = _gizmoTempVec.y / STUD_TO_UNITS;
        let rawZ = _gizmoTempVec.z / STUD_TO_UNITS;

        let scaleX = Math.max(0.1, init.scale[0] * scaleVec.x);
        let scaleY = Math.max(0.1, init.scale[1] * scaleVec.y);
        let scaleZ = Math.max(0.1, init.scale[2] * scaleVec.z);

        if (snap) {
          rawX = Math.round(rawX * 10) / 10;
          rawY = Math.round(rawY * 10) / 10;
          rawZ = Math.round(rawZ * 10) / 10;
          scaleX = Math.max(0.1, Math.round(scaleX * 10) / 10);
          scaleY = Math.max(0.1, Math.round(scaleY * 10) / 10);
          scaleZ = Math.max(0.1, Math.round(scaleZ * 10) / 10);
        }

        updated[i] = {
          ...b,
          x: rawX,
          y: rawY,
          z: rawZ,
          scale: [scaleX, scaleY, scaleZ]
        };
      } else {
        updated[i] = b;
      }
    }

    onUpdateBlocksBatch(updated);
  };

  useEffect(() => {
    const controls = transformRef.current;
    if (!controls) return;

    const handleDragging = (e: any) => {
      const isDragging = e.value;
      if (isDragging) {
        isDraggingRef.current = true;
        if (pivotGroupRef.current) {
          initialPivotPosRef.current.copy(pivotGroupRef.current.position);
        }
        const map = new Map<string, {
          id: string;
          pos: THREE.Vector3;
          scale: [number, number, number];
          rotation: [number, number, number];
        }>();
        for (let i = 0; i < selectedBlocks.length; i++) {
          const b = selectedBlocks[i];
          map.set(b.id, {
            id: b.id,
            pos: new THREE.Vector3(studsToUnits(b.x), studsToUnits(b.y), studsToUnits(b.z)),
            scale: b.scale ? [...b.scale] : [1, 1, 1],
            rotation: b.rotation ? [...b.rotation] : [0, 0, 0]
          });
        }
        initialStateMapRef.current = map;
      } else {
        isDraggingRef.current = false;
        updateBlocksFromPivot(true);

        if (pivotGroupRef.current) {
          pivotGroupRef.current.position.set(...pivotPosition);
          pivotGroupRef.current.rotation.set(0, 0, 0);
          pivotGroupRef.current.scale.set(1, 1, 1);
        }
      }
    };

    const handleObjectChange = () => {
      if (isDraggingRef.current) {
        updateBlocksFromPivot(false);
      }
    };

    controls.addEventListener('dragging-changed', handleDragging);
    controls.addEventListener('change', handleObjectChange);
    return () => {
      controls.removeEventListener('dragging-changed', handleDragging);
      controls.removeEventListener('change', handleObjectChange);
    };
  }, [selectedBlocks, activeTool, pivotPosition, onUpdateBlocksBatch]);

  if (selectedBlocks.length === 0) return null;

  return (
    <>
      <group ref={pivotGroupRef} position={pivotPosition} />
      <TransformControls
        ref={transformRef}
        object={pivotGroupRef}
        mode={activeTool === 'move' ? 'translate' : activeTool === 'grow' ? 'scale' : 'rotate'}
        size={1.5}
        translationSnap={STUD_TO_UNITS / 2}
        rotationSnap={Math.PI / 4}
        scaleSnap={STUD_TO_UNITS / 2}
      />
    </>
  );
}


// React Safe Error Boundary for Texture Loading
class TextureErrorBoundary extends React.Component<{ fallback?: React.ReactNode; children: React.ReactNode }, { hasError: boolean }> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: any) {
    console.warn("Gracefully caught texture load error:", error);
  }
  componentDidUpdate(prevProps: any) {
    if (prevProps.children !== this.props.children && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return this.props.fallback || null;
    }
    return this.props.children;
  }
}

function DecalMesh({ url, face }: { url: string; face: string }) {
  const texture = useTexture(url);
  let pos: [number, number, number] = [0, 0, 0];
  let rot: [number, number, number] = [0, 0, 0];
  let planeArgs: [number, number] = [1, 1];

  if (face === 'Front') {
    pos = [0, 0, 0.501];
    rot = [0, 0, 0];
  } else if (face === 'Back') {
    pos = [0, 0, -0.501];
    rot = [0, Math.PI, 0];
  } else if (face === 'Left') {
    pos = [-0.501, 0, 0];
    rot = [0, -Math.PI / 2, 0];
  } else if (face === 'Right') {
    pos = [0.501, 0, 0];
    rot = [0, Math.PI / 2, 0];
  } else if (face === 'Top') {
    pos = [0, 0.501, 0];
    rot = [-Math.PI / 2, 0, 0];
  } else if (face === 'Bottom') {
    pos = [0, -0.501, 0];
    rot = [Math.PI / 2, 0, 0];
  }

  return (
    <mesh position={pos} rotation={rot}>
      <planeGeometry args={planeArgs} />
      <meshStandardMaterial map={texture} transparent alphaTest={0.05} />
    </mesh>
  );
}

function ImageRenderer({ imageBlock, scale: _scale }: { imageBlock: Block, scale: [number, number, number] }) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const rawRef = (imageBlock.textureId || imageBlock.textureUrl || '').trim();

  useEffect(() => {
    let active = true;
    if (!rawRef) {
      setResolvedUrl(null);
      return;
    }

    // Ignore direct URLs - only accept pure Asset IDs
    if (rawRef.startsWith('http://') || rawRef.startsWith('https://') || rawRef.includes('://')) {
      setResolvedUrl(null);
      return;
    }

    const cleanId = rawRef.replace(/\D/g, '').trim();
    if (!cleanId) {
      setResolvedUrl(null);
      return;
    }

    // Helper to check if URL is an image file and not a 3D model/sound
    const isValidImage = (url?: string) => {
      if (!url) return false;
      const lower = url.toLowerCase();
      if (lower.endsWith('.glb') || lower.endsWith('.gltf') || lower.endsWith('.obj') || lower.endsWith('.mp3') || lower.endsWith('.wav') || lower.endsWith('.ogg')) {
        return false;
      }
      return true;
    };

    // 1. Resolve from uploaded_assets (Decals, community media)
    resolveUploadedAssetById(cleanId)
      .then((res) => {
        if (active) {
          if (res && ((res.fileType as string) === 'image' || (res.fileType as string) === 'decal') && isValidImage(res.url)) {
            setResolvedUrl(res.url);
            return;
          }
        }
        // 2. Resolve from assets catalog
        getAssetById(cleanId).then((catRes) => {
          if (active && catRes) {
            const typeStr = (catRes.type || '').toLowerCase();
            const fType = ((catRes as any).fileType || '').toLowerCase();
            const isImg = (typeStr === 'decal' || typeStr === 'image' || typeStr === 'face' || typeStr === 'shirt' || typeStr === 'other' || fType === 'image') && isValidImage(catRes.imageUrl);
            if (isImg && catRes.imageUrl) {
              setResolvedUrl(catRes.imageUrl);
            } else {
              setResolvedUrl(null);
            }
          } else if (active) {
            setResolvedUrl(null);
          }
        }).catch(() => {
          if (active) setResolvedUrl(null);
        });
      })
      .catch(() => {
        if (active) setResolvedUrl(null);
      });

    return () => {
      active = false;
    };
  }, [rawRef]);

  const targetUrl =
    resolvedUrl ||
    'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png';
  const face = imageBlock.face || 'Front';

  return (
    <TextureErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <DecalMesh key={targetUrl} url={targetUrl} face={face} />
      </Suspense>
    </TextureErrorBoundary>
  );
}

// 3D GLTF/GLB/OBJ Model renderer for Model blocks
export class ModelErrorBoundary extends React.Component<
  { children: React.ReactNode; fallback?: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.warn("3D Model load error caught by ErrorBoundary:", error);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback !== undefined ? this.props.fallback : null;
    }
    return this.props.children;
  }
}

function OBJModelMesh({
  url,
  color: _color,
  transparency
}: {
  url: string;
  color?: string;
  transparency?: number;
  materialType?: string;
}) {
  const obj = useLoader(OBJLoader, url);
  const { scene: cloned, clonedMaterials } = useMemo(() => {
    const s = obj.clone(true);
    const matsToDispose: THREE.Material[] = [];
    const isTransp = transparency !== undefined && transparency > 0;
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (isTransp && node.material) {
          if (Array.isArray(node.material)) {
            node.material = node.material.map((m: THREE.Material) => {
              const cm = m.clone();
              cm.transparent = true;
              cm.opacity = 1 - transparency!;
              matsToDispose.push(cm);
              return cm;
            });
          } else {
            const cm = (node.material as THREE.Material).clone();
            cm.transparent = true;
            cm.opacity = 1 - transparency!;
            matsToDispose.push(cm);
            node.material = cm;
          }
        }
      }
    });
    return { scene: s, clonedMaterials: matsToDispose };
  }, [obj, transparency]);

  useEffect(() => {
    return () => {
      clonedMaterials.forEach(m => m.dispose());
    };
  }, [clonedMaterials]);

  return <primitive object={cloned} dispose={null} />;
}

function GLTFModelMesh({
  url,
  color: _color,
  transparency
}: {
  url: string;
  color?: string;
  transparency?: number;
  materialType?: string;
}) {
  const { scene } = useGLTF(url);
  const { scene: cloned, clonedMaterials } = useMemo(() => {
    const s = scene.clone();
    const matsToDispose: THREE.Material[] = [];
    const isTransp = transparency !== undefined && transparency > 0;
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (isTransp && node.material) {
          if (Array.isArray(node.material)) {
            node.material = node.material.map((m: THREE.Material) => {
              const cm = m.clone();
              cm.transparent = true;
              cm.opacity = 1 - transparency!;
              matsToDispose.push(cm);
              return cm;
            });
          } else {
            const cm = (node.material as THREE.Material).clone();
            cm.transparent = true;
            cm.opacity = 1 - transparency!;
            matsToDispose.push(cm);
            node.material = cm;
          }
        }
      }
    });
    return { scene: s, clonedMaterials: matsToDispose };
  }, [scene, transparency]);

  useEffect(() => {
    return () => {
      clonedMaterials.forEach(m => m.dispose());
    };
  }, [clonedMaterials]);

  return <primitive object={cloned} dispose={null} />;
}

function UniversalModelMesh({
  url,
  color,
  transparency,
  materialType
}: {
  url: string;
  color?: string;
  transparency?: number;
  materialType?: string;
}) {
  const cleanUrl = (url || '').split('?')[0].toLowerCase();
  const isObj = cleanUrl.endsWith('.obj') || url.toLowerCase().includes('.obj');

  if (isObj) {
    return <OBJModelMesh url={url} color={color} transparency={transparency} materialType={materialType} />;
  }
  return <GLTFModelMesh url={url} color={color} transparency={transparency} materialType={materialType} />;
}

// Sound Manager for ambient, spatial, or looped Sound blocks
function GameSoundManager({ blocks, isGameActive }: { blocks: Block[]; isGameActive: boolean }) {
  const audioMapRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  useEffect(() => {
    let effectCancelled = false;
    const soundBlocks = blocks.filter(b => b.type === 'Sound' && b.soundId && !(b as any)._scriptControlledAudio);
    const audioMap = audioMapRef.current;
    const currentBlockIds = new Set(soundBlocks.map(b => b.id));

    // Remove stopped or script-controlled sounds
    audioMap.forEach((audio, id) => {
      if (!currentBlockIds.has(id)) {
        cancelPendingAudio(audio);
        audio.pause();
        audio.src = '';
        audioMap.delete(id);
      }
    });

    if (!isGameActive) {
      audioMap.forEach((audio) => {
        cancelPendingAudio(audio);
        audio.pause();
        try { audio.currentTime = 0; } catch {}
        audio.removeAttribute('src');
        audio.dataset.soundId = '';
      });
      cancelAllPendingAudio();
      return () => {
        effectCancelled = true;
      };
    }

    // Update or play active ambient/looped Studio Sound blocks
    soundBlocks.forEach(async (sb) => {
      const rawId = String(sb.soundId || '').trim();
      if (!rawId || effectCancelled || !isGameActive) return;

      let audio = audioMap.get(sb.id);
      if (!audio) {
        audio = new Audio();
        audioMap.set(sb.id, audio);
      }

      audio.volume = Math.max(0, Math.min(1, (sb.volume !== undefined ? sb.volume : 1) * (activeSession.masterVolume ?? 1)));
      audio.playbackRate = Math.max(0.25, Math.min(4, sb.pitch !== undefined ? sb.pitch : 1));
      audio.loop = sb.looped !== undefined ? sb.looped : false;

      const shouldPlay = isGameActive && (sb.playing || sb.looped);
      if (shouldPlay) {
        try {
          if (!audio.src || audio.dataset.soundId !== rawId) {
            const url = await resolveBricklaAsset(rawId);
            if (effectCancelled || !isGameActive || activeSession.isRuntimeActive === false) return;
            if (url && audioMapRef.current.get(sb.id) === audio) {
              audio.src = url;
              audio.dataset.soundId = rawId;
            }
          }
          if (!effectCancelled && isGameActive && activeSession.isRuntimeActive !== false && audio.src && audio.paused) {
            playAudioWithUnlock(audio);
          }
        } catch (e) {
          console.warn('Sound playback error:', e);
        }
      } else {
        cancelPendingAudio(audio);
        if (!audio.paused) {
          audio.pause();
        }
      }
    });

    return () => {
      effectCancelled = true;
      if (!isGameActive) {
        audioMap.forEach(a => {
          cancelPendingAudio(a);
          a.pause();
          try { a.currentTime = 0; } catch {}
          a.removeAttribute('src');
        });
      }
    };
  }, [blocks, isGameActive]);

  useEffect(() => {
    const audioMap = audioMapRef.current;
    return () => {
      audioMap.forEach(a => {
        cancelPendingAudio(a);
        a.pause();
        a.src = '';
      });
      audioMap.clear();
    };
  }, []);

  return null;
}

const _pmTouchPos = new THREE.Vector3();
const _pmTouchPlayerPos = new THREE.Vector3();
const _pmTouchQuat = new THREE.Quaternion();
const _pmTouchInvQuat = new THREE.Quaternion();
const _pmTouchEuler = new THREE.Euler();
const _pmTouchLocal = new THREE.Vector3();

// Cannon-es Physics World Manager component for interactive 3D physics simulation
function PhysicsWorldManager({
  blocks,
  baseplate,
  activePlayMode,
  meshRefsMap,
  instancedBatcherRef,
  remotePlayers,
  p2pRef
}: {
  blocks: Block[];
  baseplate: { visible: boolean; size: [number, number, number] };
  activePlayMode: boolean;
  meshRefsMap: React.MutableRefObject<Map<string, THREE.Group>>;
  instancedBatcherRef: React.RefObject<InstancedBlockBatcherHandle | null>;
  remotePlayers: RemotePlayerState[];
  p2pRef: React.MutableRefObject<P2PManager | null>;
}) {
  const physicsRef = useRef<PhysicsEngine | null>(null);
  const lastSyncBroadcastRef = useRef<number>(0);
  const lastKeyframeTimeRef = useRef<number>(0);
  const lastRenderFrameAtRef = useRef<number>(0);
  const lastBgTickAtRef = useRef<number>(Date.now());
  const stepSimulationRef = useRef<(delta: number) => void>(() => {});
  const lastDynamicSnapshotRef = useRef<Map<string, { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; sleeping: boolean }>>(new Map());
  const touchCacheRef = useRef<{
    touchEntities: any[];
    touchCapableSet: Set<string>;
    builtAt: number;
    lastEntCount: number;
    lastTouchVersion: number;
  }>({ touchEntities: [], touchCapableSet: new Set(), builtAt: 0, lastEntCount: -1, lastTouchVersion: -1 });

  useEffect(() => {
    touchCacheRef.current.builtAt = 0;
    if (activePlayMode) {
      if (!physicsRef.current) {
        const engine = new PhysicsEngine();
        engine.setIsHost(computeHostAuthority());
        engine.init(blocks, baseplate);
        physicsRef.current = engine;
        activeSession.physicsEngine = engine;
      } else {
        physicsRef.current.syncBaseplate(baseplate);
        physicsRef.current.syncBlocks(blocks);
      }
    } else {
      if (physicsRef.current) {
        physicsRef.current.cleanup();
        physicsRef.current = null;
      }
      activeSession.physicsEngine = undefined;
    }

    return () => {
      if (!activePlayMode && physicsRef.current) {
        physicsRef.current.cleanup();
        physicsRef.current = null;
        activeSession.physicsEngine = undefined;
      }
    };
  }, [activePlayMode, blocks, baseplate]);

  // Sync remote players kinematic collision bodies in physics world
  useEffect(() => {
    if (!physicsRef.current || !activePlayMode) return;
    const engine = physicsRef.current;
    const currentUids: string[] = [];

    remotePlayers.forEach(rp => {
      currentUids.push(rp.uid);
      // rp.x, rp.y, rp.z are already in world units
      engine.updateRemotePlayer(
        rp.uid,
        {
          x: rp.x,
          y: rp.y,
          z: rp.z
        },
        rp.vx !== undefined && rp.vz !== undefined ? { x: rp.vx, y: rp.vy || 0, z: rp.vz } : undefined,
        rp.receivedAt
      );
    });

    engine.pruneRemotePlayers(currentUids);
  }, [remotePlayers, activePlayMode]);

  stepSimulationRef.current = (delta: number) => {
    if (!activePlayMode || !physicsRef.current) return;
    const engine = physicsRef.current;
    const p2p = p2pRef.current;
    const isHost = computeHostAuthority();
    engine.setIsHost(isHost);

    // Keep remote player colliders synced directly from live P2P map
    if (p2p && p2p.remotePlayers.size > 0) {
      p2p.remotePlayers.forEach((rp, uid) => {
        engine.updateRemotePlayer(
          uid,
          { x: rp.x, y: rp.y, z: rp.z },
          rp.vx !== undefined && rp.vz !== undefined ? { x: rp.vx, y: rp.vy || 0, z: rp.vz } : undefined,
          rp.receivedAt
        );
      });
    }

    const transforms = engine.step(delta);

    for (const [id, tf] of transforms.entries()) {
      const group = meshRefsMap.current.get(id);
      if (group) {
        group.position.set(tf.position[0], tf.position[1], tf.position[2]);
        group.rotation.set(
          THREE.MathUtils.degToRad(tf.rotation[0]),
          THREE.MathUtils.degToRad(tf.rotation[1]),
          THREE.MathUtils.degToRad(tf.rotation[2])
        );
      } else {
        instancedBatcherRef.current?.updateTransform(id, tf.position, tf.rotation);
      }
    }

    // Non-host Client: collect player-to-dynamic-block push impulses and transmit to Host
    if (!isHost && p2p && p2p.serverId) {
      const pushes = engine.collectLocalPlayerPushImpulses();
      for (const p of pushes) {
        p2p.sendPhysicsImpulse(p.blockId, p.impulse);
      }
    }

    // Host authoritative touch detection for remote players (physical contacts + OBB/sphere trigger overlap)
    if (isHost && p2p && p2p.remotePlayers.size > 0) {
      const liveEnts = activeSession.activeWrappedBlocks || [];
      const cache = touchCacheRef.current;
      const nowTouchMs = Date.now();
      const touchVersion = activeSession._touchCandidatesVersion || 0;
      if (
        cache.builtAt === 0 ||
        cache.lastEntCount !== liveEnts.length ||
        cache.lastTouchVersion !== touchVersion ||
        nowTouchMs - cache.builtAt > 80
      ) {
        const liveRawBlocks: Block[] = [];
        for (let i = 0; i < liveEnts.length; i++) {
          const w = liveEnts[i];
          if (!w._isDestroyed && w._raw) liveRawBlocks.push(w._raw);
        }
        const rawById = new Map<string, Block>();
        for (let i = 0; i < liveRawBlocks.length; i++) {
          rawById.set(liveRawBlocks[i].id, liveRawBlocks[i]);
        }
        const childTouchParentIds = new Set<string>();
        for (let i = 0; i < liveRawBlocks.length; i++) {
          const b = liveRawBlocks[i];
          if (b.type === 'Script' && b.parentId && (b.source || (b as any).hasServerScript)) {
            let pid: string | undefined | null = b.parentId;
            let guard = 0;
            while (pid && guard < 12) {
              childTouchParentIds.add(pid);
              const parentBlk = rawById.get(pid);
              if (!parentBlk || parentBlk.type !== 'Folder') break;
              pid = parentBlk.parentId;
              guard++;
            }
          }
        }
        const isTouchCapableEntity = (ent: any): boolean => {
          let cur = ent;
          let depth = 0;
          while (cur && depth < 12) {
            if ((cur._events?.['touch']?.length || 0) > 0) return true;
            if (cur._raw?.source || (cur._raw as any)?.hasServerScript) return true;
            if (cur._id && childTouchParentIds.has(cur._id)) return true;
            cur = cur.parent;
            depth++;
          }
          return false;
        };

        const nextTouchEntities: any[] = [];
        const nextTouchCapableSet = new Set<string>();
        for (let i = 0; i < liveEnts.length; i++) {
          const ent = liveEnts[i];
          if (ent._isDestroyed || !ent._raw) continue;
          const b = ent._raw as Block;
          if (
            b.type === 'Script' ||
            b.type === 'Folder' ||
            b.type === 'Sound' ||
            b.parentId === 'InitialItems' ||
            b.parentId === 'GuiScripts' ||
            b.parentId === 'InitialScripts'
          ) {
            continue;
          }
          if (isTouchCapableEntity(ent)) {
            nextTouchEntities.push(ent);
            nextTouchCapableSet.add(ent._id);
          }
        }
        cache.touchEntities = nextTouchEntities;
        cache.touchCapableSet = nextTouchCapableSet;
        cache.lastEntCount = liveEnts.length;
        cache.lastTouchVersion = touchVersion;
        cache.builtAt = nowTouchMs;
      }

      const touchEntities = cache.touchEntities;
      const touchCapableSet = cache.touchCapableSet;

      // 1. Cannon-es contact equations between remote player bodies and solid blocks (catches moving balls/hazards)
      for (const [uid, rBody] of engine.remotePlayerBodies.entries()) {
        const rp = p2p.remotePlayers.get(uid);
        if (!rp || (rp.health !== undefined && rp.health <= 0)) continue;
        let proxy: any = null;
        for (let i = 0; i < engine.world.contacts.length; i++) {
          const c = engine.world.contacts[i];
          const other = c.bi === rBody ? c.bj : (c.bj === rBody ? c.bi : null);
          if (!other) continue;
          const blockId = engine.getBlockIdForBody(other);
          if (blockId && touchCapableSet.has(blockId)) {
            if (!proxy) proxy = createRemotePlayerProxy(rp);
            dispatchEntityTouched(blockId, proxy);
          }
        }
      }

      // 2. Non-solid, dynamic, or rotated OBB/sphere overlap fallback for touch-capable entities
      if (touchEntities.length > 0) {
        p2p.remotePlayers.forEach((rp) => {
          if (rp.health !== undefined && rp.health <= 0) return;
          const rScale = rp.scale ?? 1.0;
          const pRadius = 0.25 * rScale;
          const pHalfH = 0.48 * rScale;
          const proxy = createRemotePlayerProxy(rp);
          _pmTouchPlayerPos.set(rp.x, rp.y, rp.z);

          for (let i = 0; i < touchEntities.length; i++) {
            const ent = touchEntities[i];
            const b = ent._raw as Block;
            const bScale = b.scale || [1, 1, 1];
            const physBody = engine.bodies.get(ent._id);
            const bState = engine.blockStates.get(ent._id);
            const isDynamicBody = Boolean(physBody && bState && !bState.isPinned);

            const bx = isDynamicBody ? physBody!.position.x : studsToUnits(b.x || 0);
            const by = isDynamicBody ? physBody!.position.y : studsToUnits(b.y || 0);
            const bz = isDynamicBody ? physBody!.position.z : studsToUnits(b.z || 0);

            const hx = studsToUnits(bScale[0]) / 2;
            const hy = studsToUnits(bScale[1]) / 2;
            const hz = studsToUnits(bScale[2]) / 2;
            const maxDim = Math.max(hx, hy, hz);
            if (
              Math.abs(rp.x - bx) > maxDim + pRadius + 1.5 ||
              Math.abs(rp.y - by) > maxDim + pHalfH + 1.5 ||
              Math.abs(rp.z - bz) > maxDim + pRadius + 1.5
            ) {
              continue;
            }

            if (isDynamicBody && physBody) {
              _pmTouchQuat.set(physBody.quaternion.x, physBody.quaternion.y, physBody.quaternion.z, physBody.quaternion.w);
            } else {
              const rotX = b.rotation ? THREE.MathUtils.degToRad(b.rotation[0]) : 0;
              const rotY = b.rotation ? THREE.MathUtils.degToRad(b.rotation[1]) : 0;
              const rotZ = b.rotation ? THREE.MathUtils.degToRad(b.rotation[2]) : 0;
              _pmTouchEuler.set(rotX, rotY, rotZ, 'XYZ');
              _pmTouchQuat.setFromEuler(_pmTouchEuler);
            }

            _pmTouchPos.set(bx, by, bz);
            _pmTouchInvQuat.copy(_pmTouchQuat).conjugate();
            _pmTouchLocal.subVectors(_pmTouchPlayerPos, _pmTouchPos).applyQuaternion(_pmTouchInvQuat);

            let isTouching = false;
            if (b.shape === 'sphere') {
              const r = Math.max(hx, hy, hz) + pRadius + 0.22;
              isTouching =
                _pmTouchLocal.x * _pmTouchLocal.x +
                _pmTouchLocal.y * _pmTouchLocal.y +
                _pmTouchLocal.z * _pmTouchLocal.z <= r * r;
            } else {
              const cx = Math.max(-hx, Math.min(hx, _pmTouchLocal.x));
              const cy = Math.max(-hy, Math.min(hy, _pmTouchLocal.y));
              const cz = Math.max(-hz, Math.min(hz, _pmTouchLocal.z));
              const distSq =
                (_pmTouchLocal.x - cx) ** 2 +
                (_pmTouchLocal.y - cy) ** 2 +
                (_pmTouchLocal.z - cz) ** 2;
              const touchThreshold = (pRadius + 0.25) * (pRadius + 0.25);
              isTouching =
                distSq <= touchThreshold ||
                (Math.abs(_pmTouchLocal.x) <= hx + pRadius + 0.1 &&
                  Math.abs(_pmTouchLocal.z) <= hz + pRadius + 0.1 &&
                  _pmTouchLocal.y + pHalfH > -hy - 0.1 &&
                  _pmTouchLocal.y - pHalfH < hy + 0.1);
            }

            if (isTouching) {
              dispatchEntityTouched(ent._id, proxy);
            }
          }
        });
      }
    }

    // Host periodic physics sync broadcast (20 Hz delta + 0.5 Hz full keyframe), skipping unchanged sleeping bodies
    const now = Date.now();
    if (isHost && p2p && p2p.serverId && now - lastSyncBroadcastRef.current > 50) {
      lastSyncBroadcastRef.current = now;
      const dynamicStates = engine.getDynamicStates();
      if (dynamicStates.length > 0) {
        const isKeyframe = now - lastKeyframeTimeRef.current >= 2000;
        if (isKeyframe) {
          lastKeyframeTimeRef.current = now;
        }
        const r3 = (n: number) => Math.round(n * 1000) / 1000;
        const r2 = (n: number) => Math.round(n * 100) / 100;
        const toSend: any[] = [];
        const liveIds = new Set<string>();

        for (let i = 0; i < dynamicStates.length; i++) {
          const s = dynamicStates[i];
          liveIds.add(s.id);
          const qx = r3(s.x);
          const qy = r3(s.y);
          const qz = r3(s.z);
          const rqx = r3(s.qx);
          const rqy = r3(s.qy);
          const rqz = r3(s.qz);
          const rqw = r3(s.qw);
          const sleeping = Boolean(s.sleeping);
          const prev = lastDynamicSnapshotRef.current.get(s.id);

          const moved = !prev ||
            Math.abs(prev.x - qx) > 0.002 ||
            Math.abs(prev.y - qy) > 0.002 ||
            Math.abs(prev.z - qz) > 0.002 ||
            Math.abs(prev.qx - rqx) > 0.002 ||
            Math.abs(prev.qy - rqy) > 0.002 ||
            Math.abs(prev.qz - rqz) > 0.002 ||
            Math.abs(prev.qw - rqw) > 0.002;
          const sleepTransition = prev ? prev.sleeping !== sleeping : true;

          if (isKeyframe || !sleeping || sleepTransition || moved) {
            lastDynamicSnapshotRef.current.set(s.id, {
              x: qx, y: qy, z: qz, qx: rqx, qy: rqy, qz: rqz, qw: rqw, sleeping
            });
            toSend.push({
              id: s.id,
              x: qx,
              y: qy,
              z: qz,
              qx: rqx,
              qy: rqy,
              qz: rqz,
              qw: rqw,
              vx: sleeping ? 0 : r2(s.vx),
              vy: sleeping ? 0 : r2(s.vy),
              vz: sleeping ? 0 : r2(s.vz),
              avx: sleeping ? 0 : r2(s.avx),
              avy: sleeping ? 0 : r2(s.avy),
              avz: sleeping ? 0 : r2(s.avz),
              sleeping
            });
          }
        }

        for (const cachedId of Array.from(lastDynamicSnapshotRef.current.keys())) {
          if (!liveIds.has(cachedId)) {
            lastDynamicSnapshotRef.current.delete(cachedId);
          }
        }

        if (toSend.length > 0) {
          p2p.sendPhysicsSync(toSend);
        }
      }
    }
  };

  useFrame((_, delta) => {
    if (!activePlayMode || !physicsRef.current) return;
    lastRenderFrameAtRef.current = Date.now();
    const clampedDelta = Math.min(Math.max(0, delta), 0.1);
    try {
      activeSession.prePhysicsPlayerTick?.(clampedDelta);
    } catch (err) {
      console.error('[PhysicsWorldManager:prePhysics]', err);
    }
    try {
      stepSimulationRef.current(delta);
    } catch (err) {
      console.error('[PhysicsWorldManager:step]', err);
    }
  });

  // Host background-tab fixed simulation fallback so server scripts & physics keep stepping when rAF pauses
  useEffect(() => {
    if (!activePlayMode) return;
    lastBgTickAtRef.current = Date.now();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) return;
      if (!computeHostAuthority()) return;
      const now = Date.now();
      if (now - lastRenderFrameAtRef.current < 80) return;
      const dt = Math.min(0.1, Math.max(0.016, (now - lastBgTickAtRef.current) / 1000));
      lastBgTickAtRef.current = now;
      try {
        stepSimulationRef.current(dt);
      } catch (err) {
        console.error('[PhysicsWorldManager:bgStep]', err);
      }
      try {
        dispatchFrameUpdate(dt);
      } catch (err) {
        console.error('[PhysicsWorldManager:bgUpdate]', err);
      }
    }, 33);
    return () => clearInterval(timer);
  }, [activePlayMode]);

  return null;
}

// Tracks when the 3D world meshes, physics, and rendered WebGL frames are truly ready
function WorldLoadTracker({
  worldAssetsReady,
  p2pReady,
  activePlayMode,
  expectedBlockCount,
  instancedReady,
  meshRefsMap,
  onWorldReady,
}: {
  worldAssetsReady: boolean;
  p2pReady: boolean;
  activePlayMode: boolean;
  expectedBlockCount: number;
  instancedReady: boolean;
  meshRefsMap: React.MutableRefObject<Map<string, THREE.Group>>;
  onWorldReady: () => void;
}) {
  const readyFiredRef = useRef(false);
  const stableFramesRef = useRef(0);

  useFrame(() => {
    if (readyFiredRef.current) return;

    // Wait for avatar Firestore assets and P2P multiplayer connection (if any)
    if (!worldAssetsReady || !p2pReady || !instancedReady) {
      stableFramesRef.current = 0;
      return;
    }

    // Wait for PhysicsEngine to be initialized in play mode
    if (activePlayMode && !activeSession.physicsEngine) {
      stableFramesRef.current = 0;
      return;
    }

    // Wait for all remaining individual 3D blocks in the map to mount and register their meshes
    if (expectedBlockCount > 0 && meshRefsMap.current.size < expectedBlockCount) {
      stableFramesRef.current = 0;
      return;
    }

    // Require at least 15 consecutive rendered WebGL frames after all meshes and physics are active
    stableFramesRef.current += 1;
    if (stableFramesRef.current >= 15) {
      readyFiredRef.current = true;
      onWorldReady();
    }
  });

  return null;
}

// Interactive 3D Block renderer
function BlockMeshComponent({ 
  block, 
  isEditing, 
  isSelected, 
  onSelect, 
  activeTool,
  onUpdateBlock,
  onDeleteBlock,
  childImages,
  onRegisterMeshRef
}: { 
  block: Block; 
  isEditing: boolean; 
  isSelected: boolean; 
  onSelect: (block: Block, isMulti?: boolean) => void;
  activeTool: 'select' | 'move' | 'grow' | 'rotate' | 'script' | 'build' | 'delete';
  onUpdateBlock: (updated: Block) => void;
  onDeleteBlock: (id: string) => void;
  childImages?: Block[];
  onRegisterMeshRef?: (id: string, group: THREE.Group | null) => void;
}) {
  const studsTexture = useTexture(appConfig.assets.studsTexture);
  const objectRef = useRef<THREE.Group>(null);
  
  const pos = useMemo<[number, number, number]>(() => [
    studsToUnits(block.x),
    studsToUnits(block.y),
    studsToUnits(block.z)
  ], [block.x, block.y, block.z]);
  
  const rawScale = block.scale || [1, 1, 1];
  const scale = useMemo<[number, number, number]>(() => [
    studsToUnits(rawScale[0]),
    studsToUnits(rawScale[1]),
    studsToUnits(rawScale[2])
  ], [rawScale[0], rawScale[1], rawScale[2]]);

  const rot = useMemo<[number, number, number]>(() => {
    return block.rotation ? [
      block.rotation[0] * Math.PI / 180, 
      block.rotation[1] * Math.PI / 180, 
      block.rotation[2] * Math.PI / 180
    ] : [0, 0, 0];
  }, [block.rotation?.[0], block.rotation?.[1], block.rotation?.[2]]);

  const [resolvedModelUrl, setResolvedModelUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const raw = (block.modelAssetId || block.modelUrl || '').trim();
    if (!raw) {
      setResolvedModelUrl(null);
      return;
    }
    if (raw.startsWith('http://') || raw.startsWith('https://') || raw.includes('://')) {
      setResolvedModelUrl(isValidUrl(raw) ? raw : null);
      return;
    }
    const cleanId = raw.replace(/\D/g, '');
    if (!cleanId) return;

    resolveUploadedAssetById(cleanId)
      .then(asset => {
        if (active && asset?.url) {
          setResolvedModelUrl(asset.url);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [block.modelAssetId, block.modelUrl]);

  useEffect(() => {
    if (onRegisterMeshRef && objectRef.current) {
      onRegisterMeshRef(block.id, objectRef.current);
      return () => {
        onRegisterMeshRef(block.id, null);
      };
    }
  }, [block.id, onRegisterMeshRef]);

  useEffect(() => {
    if (objectRef.current) {
      const bState = activeSession.physicsEngine?.blockStates?.get(block.id);
      if (isEditing || !bState || bState.isPinned) {
        objectRef.current.position.set(pos[0], pos[1], pos[2]);
        objectRef.current.rotation.set(rot[0], rot[1], rot[2]);
      }
    }
  }, [isEditing, pos, rot, block.id]);

  const blockStuds = useMemo(() => {
    return getSharedStudsTexture(studsTexture, rawScale[0], rawScale[2]);
  }, [studsTexture, rawScale[0], rawScale[2]]);

  const [resolvedPartTextureUrl, setResolvedPartTextureUrl] = useState<string | null>(null);
  const textureRefStr = block.textureUrl || block.textureId;

  useEffect(() => {
    let active = true;
    const refStr = (textureRefStr || '').trim();
    if (!refStr) {
      setResolvedPartTextureUrl(null);
      return;
    }
    if (refStr.startsWith('http://') || refStr.startsWith('https://') || refStr.includes('://')) {
      setResolvedPartTextureUrl(isValidUrl(refStr) ? refStr : null);
      return;
    }
    const cleanId = refStr.replace(/\D/g, '').trim();
    if (!cleanId) {
      setResolvedPartTextureUrl(null);
      return;
    }

    resolveUploadedAssetById(cleanId)
      .then((res) => {
        if (active && res?.url) {
          setResolvedPartTextureUrl(res.url);
          return;
        }
        getAssetById(cleanId).then((catRes) => {
          if (active && catRes?.imageUrl) {
            setResolvedPartTextureUrl(catRes.imageUrl);
          } else if (active) {
            setResolvedPartTextureUrl(null);
          }
        }).catch(() => {
          if (active) setResolvedPartTextureUrl(null);
        });
      })
      .catch(() => {
        if (active) setResolvedPartTextureUrl(null);
      });

    return () => {
      active = false;
    };
  }, [textureRefStr]);

  const [customTex, setCustomTex] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!resolvedPartTextureUrl || !isValidUrl(resolvedPartTextureUrl)) {
      setCustomTex(null);
      return;
    }

    const cached = blockTextureCache.get(resolvedPartTextureUrl);
    if (cached) {
      setCustomTex(cached);
      return;
    }

    let active = true;
    const loader = new THREE.TextureLoader();
    loader.load(
      resolvedPartTextureUrl,
      (tex) => {
        if (!active) {
          tex.dispose();
          return;
        }
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        if (blockTextureCache.size > 150) {
          const oldestKey = blockTextureCache.keys().next().value;
          if (oldestKey) {
            const oldTex = blockTextureCache.get(oldestKey);
            blockTextureCache.delete(oldestKey);
            oldTex?.dispose();
          }
        }
        blockTextureCache.set(resolvedPartTextureUrl, tex);
        setCustomTex(tex);
      },
      undefined,
      (err) => {
        console.warn(`[BlockMesh] Could not load texture from ${resolvedPartTextureUrl}:`, err);
        if (active) setCustomTex(null);
      }
    );

    return () => {
      active = false;
    };
  }, [resolvedPartTextureUrl]);

  const activeTexture = useMemo(() => {
    if (!resolvedPartTextureUrl || !customTex) return null;
    return getSharedCustomTexture(
      customTex,
      block.shape || 'cube',
      rawScale[0],
      rawScale[1],
      rawScale[2],
      resolvedPartTextureUrl
    );
  }, [customTex, block.shape, rawScale[0], rawScale[1], rawScale[2], resolvedPartTextureUrl]);

  const pointerDownInfoRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const lastDispatchedClickAtRef = useRef<number>(0);

  const handleClick = (e: any) => {
    e.stopPropagation();
    if (!isEditing) {
      if (document.pointerLockElement) return;
      const now = Date.now();
      if (now - lastDispatchedClickAtRef.current < 100) return;
      lastDispatchedClickAtRef.current = now;
      const hitPoint = e.point
        ? { x: unitsToStuds(e.point.x), y: unitsToStuds(e.point.y), z: unitsToStuds(e.point.z) }
        : undefined;
      dispatchEntityClick(block.id, hitPoint, e.button ?? 0);
      return;
    }

    const isMulti = e.ctrlKey || e.shiftKey;

    if (activeTool === 'select' || activeTool === 'move' || activeTool === 'grow' || activeTool === 'script') {
      onSelect(block, isMulti);
    } else if (activeTool === 'rotate') {
      onSelect(block, isMulti);
      const currentRot = block.rotation ? [...block.rotation] : [0, 0, 0];
      currentRot[1] = (currentRot[1] + 45) % 360;
      onUpdateBlock({ ...block, rotation: currentRot as [number, number, number] });
    } else if (activeTool === 'delete') {
      onDeleteBlock(block.id);
    }
  };

  const handlePointerDown = (e: any) => {
    if (!isEditing) {
      e.stopPropagation();
      if (document.pointerLockElement) return;
      const cx = e.clientX ?? e.nativeEvent?.changedTouches?.[0]?.clientX ?? 0;
      const cy = e.clientY ?? e.nativeEvent?.changedTouches?.[0]?.clientY ?? 0;
      pointerDownInfoRef.current = { time: Date.now(), x: cx, y: cy };
      const hitPoint = e.point
        ? { x: unitsToStuds(e.point.x), y: unitsToStuds(e.point.y), z: unitsToStuds(e.point.z) }
        : undefined;
      dispatchEntityMouseDown(block.id, hitPoint, e.button ?? 0);
      return;
    }
    // Select the block on right-click context menu event if not already selected
    if (e.button === 2 && isEditing) {
      e.stopPropagation();
      if (!isSelected) {
        onSelect(block);
      }
    }
  };

  const handlePointerUp = (e: any) => {
    if (!isEditing) {
      e.stopPropagation();
      if (document.pointerLockElement) {
        pointerDownInfoRef.current = null;
        return;
      }
      const hitPoint = e.point
        ? { x: unitsToStuds(e.point.x), y: unitsToStuds(e.point.y), z: unitsToStuds(e.point.z) }
        : undefined;
      dispatchEntityMouseUp(block.id, hitPoint, e.button ?? 0);

      // If R3F suppressed onClick due to minor movement or camera rotation, ensure click/tap is still dispatched
      if (pointerDownInfoRef.current && (e.button ?? 0) === 0) {
        const elapsed = Date.now() - pointerDownInfoRef.current.time;
        const cx = e.clientX ?? e.nativeEvent?.changedTouches?.[0]?.clientX ?? pointerDownInfoRef.current.x;
        const cy = e.clientY ?? e.nativeEvent?.changedTouches?.[0]?.clientY ?? pointerDownInfoRef.current.y;
        const dx = cx - pointerDownInfoRef.current.x;
        const dy = cy - pointerDownInfoRef.current.y;
        if (elapsed < 600 && (dx * dx + dy * dy) < 400) {
          const now = Date.now();
          if (now - lastDispatchedClickAtRef.current >= 100) {
            lastDispatchedClickAtRef.current = now;
            dispatchEntityClick(block.id, hitPoint, e.button ?? 0);
          }
        }
      }
      pointerDownInfoRef.current = null;
    }
  };


  const blockTransparency = useMemo(() => {
    if (block.visible === false) return 1;
    if (block.transparency !== undefined) return Math.max(0, Math.min(1, Number(block.transparency)));
    if (block.opacity !== undefined) return Math.max(0, Math.min(1, 1 - Number(block.opacity)));
    if (block.material === 'glass') return 0.5;
    if (block.material === 'ice') return 0.2;
    return 0;
  }, [block.transparency, block.opacity, block.material, block.visible]);

  const blockOpacity = Math.max(0, Math.min(1, 1 - blockTransparency));
  const isTransparent = blockTransparency > 0.001;
  const volume = rawScale[0] * rawScale[1] * rawScale[2];
  const shouldCastShadow = blockOpacity > 0.5 && volume >= 0.01;
  const shouldReceiveShadow = !isTransparent;
  const matKey = `${isTransparent ? 'transp' : 'opaque'}_${block.material || 'plastic'}`;

  useEffect(() => {
    if (!objectRef.current) return;
    objectRef.current.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        if (child.userData?.customRenderOrder !== undefined) {
          child.renderOrder = child.userData.customRenderOrder;
        } else {
          child.renderOrder = isTransparent ? 10 : 0;
        }
      }
    });
  }, [isTransparent, block.shape, blockOpacity, childImages?.length]);

  const materialRoughness = useMemo(() => {
    switch (block.material) {
      case 'ice': return 0.05;
      case 'glass': return 0.08;
      case 'metal': return 0.20;
      case 'neon': return 0.20;
      case 'wood': return 0.85;
      case 'rubber': return 0.95;
      default: return 0.40;
    }
  }, [block.material]);

  const materialMetalness = useMemo(() => {
    switch (block.material) {
      case 'metal': return 0.85;
      case 'glass': return 0.20;
      case 'ice': return 0.15;
      default: return 0.05;
    }
  }, [block.material]);

  const isLightSource = Boolean(block.lightEnabled) || block.material === 'neon' || block.shape === 'light' || block.shape === 'lamp';
  const activeLightColor = block.lightColor || block.color || (block.material === 'neon' ? (block.color || '#cccccc') : '#facc15');
  const materialEmissive = isLightSource
    ? activeLightColor
    : (isSelected ? '#3b82f6' : '#000000');
  const materialEmissiveIntensity = isLightSource
    ? (block.material === 'neon' ? 0.85 : 0.65)
    : (isSelected ? 0.25 : 0);

  const material = (
    <meshStandardMaterial 
      key={matKey}
      color={block.color || '#cccccc'} 
      roughness={materialRoughness}
      metalness={materialMetalness}
      transparent={isTransparent}
      opacity={blockOpacity}
      depthWrite={!isTransparent}
      map={activeTexture}
      emissive={materialEmissive}
      emissiveIntensity={materialEmissiveIntensity}
    />
  );

  const meshContent = (() => {
    if (block.type === 'Model' || block.modelAssetId || resolvedModelUrl) {
      if (resolvedModelUrl) {
        const fallbackBox = (
          <mesh onClick={handleClick} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color={block.color || "#94a3b8"} wireframe transparent opacity={0.3} />
          </mesh>
        );

        return (
          <ModelErrorBoundary fallback={fallbackBox} key={resolvedModelUrl}>
            <Suspense fallback={fallbackBox}>
              <group onClick={handleClick}>
                <UniversalModelMesh url={resolvedModelUrl} color={block.color} transparency={isTransparent ? 1 - blockOpacity : 0} materialType={block.material} />
              </group>
            </Suspense>
          </ModelErrorBoundary>
        );
      }
      return (
        <mesh onClick={handleClick} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color={block.color || '#3b82f6'} wireframe transparent opacity={0.4} />
        </mesh>
      );
    }

    if (block.shape === 'ramp') {
      return (
        <mesh onClick={handleClick} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
          <WedgeGeometry />
          {material}
        </mesh>
      );
    }

    if (block.shape === 'wedge_corner') {
      return (
        <mesh onClick={handleClick} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
          <CornerWedgeGeometry />
          {material}
        </mesh>
      );
    }

    if (block.shape === 'cone') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedConeGeometry}>
          {material}
        </mesh>
      );
    }

    if (block.shape === 'truncated_cone') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedTruncatedConeGeometry}>
          {material}
        </mesh>
      );
    }

    if (block.shape === 'tube') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
          <TubeGeometry />
          {material}
        </mesh>
      );
    }

    if (block.shape === 'stair') {
      return (
        <group>
          <mesh position={[0, -0.25, 0.25]} scale={[1, 0.5, 0.5]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
            {material}
          </mesh>
          <mesh position={[0, 0.25, -0.25]} scale={[1, 0.5, 0.5]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
            {material}
          </mesh>
          <mesh position={[0, 0, 0]} scale={[1, 1, 0.5]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
            {material}
          </mesh>
        </group>
      );
    }

    if (block.shape === 'sphere') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedSphereGeometry}>
          {material}
        </mesh>
      );
    }

    if (block.shape === 'cylinder') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedCylinderGeometry}>
          {material}
        </mesh>
      );
    }

    if (block.shape === 'door') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, 0, 0]} scale={[1, 1, 0.1]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <boxGeometry />
            {material}
          </mesh>
          <mesh position={[0.35, 0, 0.1]} scale={[0.08, 0.08, 0.15]}>
            <sphereGeometry args={[0.5, 16, 16]} />
            <meshStandardMaterial key={matKey} color="#ffd700" metalness={0.8} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'window') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, 0, 0]} scale={[1, 1, 0.1]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <boxGeometry />
            {material}
          </mesh>
          <mesh position={[0, 0, 0]} scale={[0.85, 0.85, 0.05]} renderOrder={10} userData={{ customRenderOrder: 10 }}>
            <boxGeometry />
            <meshStandardMaterial color="#38bdf8" transparent opacity={0.4 * blockOpacity} depthWrite={false} roughness={0.1} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'fence') {
      return (
        <group onClick={handleClick}>
          <mesh position={[-0.45, 0, 0]} scale={[0.1, 1, 0.1]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0.45, 0, 0]} scale={[0.1, 1, 0.1]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0, 0.25, 0]} scale={[1, 0.08, 0.08]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0, -0.25, 0]} scale={[1, 0.08, 0.08]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
        </group>
      );
    }

    if (block.shape === 'arch') {
      return (
        <group onClick={handleClick}>
          <mesh position={[-0.35, 0, 0]} scale={[0.2, 1, 0.3]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0.35, 0, 0]} scale={[0.2, 1, 0.3]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0, 0.4, 0]} scale={[0.9, 0.2, 0.3]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
        </group>
      );
    }

    if (block.shape === 'truss') {
      return (
        <group onClick={handleClick}>
          <mesh position={[-0.4, 0, 0]} scale={[0.08, 1, 0.08]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0.4, 0, 0]} scale={[0.08, 1, 0.08]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0, 0.3, 0]} scale={[0.8, 0.05, 0.05]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0, 0, 0]} scale={[0.8, 0.05, 0.05]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0, -0.3, 0]} scale={[0.8, 0.05, 0.05]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
        </group>
      );
    }

    if (block.shape === 'tree') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, -0.25, 0]} scale={[0.3, 0.5, 0.3]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <cylinderGeometry args={[0.5, 0.5, 1, 16]} />
            <meshStandardMaterial key={matKey} color="#78350f" roughness={0.9} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          <mesh position={[0, 0.25, 0]} scale={[0.8, 0.8, 0.8]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <sphereGeometry args={[0.5, 16, 16]} />
            <meshStandardMaterial key={matKey} color={block.color || "#16a34a"} roughness={0.6} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'castle_tower') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, 0, 0]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <cylinderGeometry args={[0.5, 0.5, 1, 24]} />
            <meshStandardMaterial key={matKey} color="#a1a1aa" roughness={0.7} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          <mesh position={[0, 0.5, 0]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <cylinderGeometry args={[0.6, 0.55, 0.15, 24]} />
            <meshStandardMaterial key={matKey} color="#71717a" roughness={0.8} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'house') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, -0.15, 0]} scale={[1, 0.7, 1]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <boxGeometry />
            <meshStandardMaterial key={matKey} color="#e2e8f0" transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          <mesh position={[0, 0.35, 0]} scale={[1, 0.4, 1]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <WedgeGeometry />
            <meshStandardMaterial key={matKey} color="#b91c1c" transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'car') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, 0, 0]} scale={[1, 0.4, 1.5]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <boxGeometry />
            <meshStandardMaterial key={matKey} color={block.color || "#ef4444"} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          <mesh position={[0, 0.3, -0.1]} scale={[0.8, 0.35, 0.7]} renderOrder={10} userData={{ customRenderOrder: 10 }}>
            <boxGeometry />
            <meshStandardMaterial color="#38bdf8" transparent opacity={0.7 * blockOpacity} depthWrite={false} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'lamp') {
      const lampOn = block.lightEnabled !== false;
      const lampColor = block.lightColor || block.color || '#facc15';
      const metalColor = '#1e293b';
      return (
        <group onClick={handleClick}>
          {/* Base pedestal plate */}
          <mesh position={[0, -0.47, 0]} scale={[0.38, 0.06, 0.38]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <boxGeometry />
            <meshStandardMaterial key={matKey} color={metalColor} metalness={0.8} roughness={0.3} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          {/* Base bevel collar */}
          <mesh position={[0, -0.42, 0]} scale={[0.26, 0.06, 0.26]} castShadow={shouldCastShadow}>
            <cylinderGeometry args={[0.5, 0.75, 1, 8]} />
            <meshStandardMaterial key={matKey} color={metalColor} metalness={0.8} roughness={0.3} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          {/* Lamp post pole */}
          <mesh position={[0, -0.06, 0]} scale={[0.07, 0.72, 0.07]} castShadow={shouldCastShadow}>
            <cylinderGeometry args={[0.5, 0.5, 1, 12]} />
            <meshStandardMaterial key={matKey} color={metalColor} metalness={0.8} roughness={0.3} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          {/* Lantern neck bracket */}
          <mesh position={[0, 0.31, 0]} scale={[0.22, 0.05, 0.22]} castShadow={shouldCastShadow}>
            <cylinderGeometry args={[0.7, 0.35, 1, 8]} />
            <meshStandardMaterial key={matKey} color={metalColor} metalness={0.8} roughness={0.3} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          {/* Lantern glass frame cage */}
          <mesh position={[0, 0.42, 0]} scale={[0.26, 0.22, 0.26]}>
            <cylinderGeometry args={[0.65, 0.45, 1, 4]} />
            <meshStandardMaterial key={matKey} color={metalColor} metalness={0.85} roughness={0.2} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          {/* Glowing lamp core bulb */}
          <mesh position={[0, 0.42, 0]} scale={[0.16, 0.18, 0.16]}>
            <sphereGeometry args={[0.5, 16, 16]} />
            <meshStandardMaterial 
              key={matKey} 
              color={lampOn ? lampColor : '#475569'} 
              emissive={lampOn ? lampColor : '#000000'} 
              emissiveIntensity={lampOn ? 1.2 : 0} 
              roughness={0.2}
              transparent={isTransparent} 
              opacity={blockOpacity} 
              depthWrite={!isTransparent} 
            />
          </mesh>
          {/* Lantern pyramidal roof cap */}
          <mesh position={[0, 0.55, 0]} scale={[0.32, 0.09, 0.32]} castShadow={shouldCastShadow}>
            <cylinderGeometry args={[0.1, 0.7, 1, 4]} />
            <meshStandardMaterial key={matKey} color={metalColor} metalness={0.8} roughness={0.3} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          {/* Top finial sphere */}
          <mesh position={[0, 0.61, 0]} scale={[0.06, 0.07, 0.06]}>
            <sphereGeometry args={[0.5, 8, 8]} />
            <meshStandardMaterial key={matKey} color={metalColor} metalness={0.8} roughness={0.3} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'chest') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, -0.1, 0]} scale={[1, 0.6, 0.7]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <boxGeometry />
            <meshStandardMaterial key={matKey} color="#78350f" roughness={0.8} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          <mesh position={[0, 0.25, 0]} scale={[1, 0.2, 0.7]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
            <cylinderGeometry args={[0.35, 0.35, 1, 16]} />
            <meshStandardMaterial key={matKey} color="#a16207" roughness={0.7} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'chair') {
      return (
        <group onClick={handleClick}>
          <mesh position={[0, 0, 0]} scale={[0.8, 0.1, 0.8]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0, 0.4, -0.35]} scale={[0.8, 0.7, 0.1]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}><boxGeometry />{material}</mesh>
          <mesh position={[-0.3, -0.25, -0.3]} scale={[0.1, 0.4, 0.1]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0.3, -0.25, -0.3]} scale={[0.1, 0.4, 0.1]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
          <mesh position={[-0.3, -0.25, 0.3]} scale={[0.1, 0.4, 0.1]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
          <mesh position={[0.3, -0.25, 0.3]} scale={[0.1, 0.4, 0.1]} castShadow={shouldCastShadow}><boxGeometry />{material}</mesh>
        </group>
      );
    }

    if (block.shape === 'spawn') {
      return (
        <mesh receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
          <meshStandardMaterial 
            key={matKey}
            color={block.color || '#3b82f6'} 
            roughness={0.5} 
            opacity={blockOpacity} 
            transparent={isTransparent} 
            depthWrite={!isTransparent}
            emissive={isSelected ? '#3b82f6' : '#1d4ed8'}
            emissiveIntensity={isSelected ? 0.4 : 0.1}
          />
        </mesh>
      );
    }

    if (block.shape === 'checkpoint') {
      return (
        <group>
          <mesh receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
            <meshStandardMaterial key={matKey} color={block.color || '#22c55e'} roughness={0.5} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
          <mesh position={[0, 0.6, 0]} scale={[0.08, 1, 0.08]} castShadow={shouldCastShadow} geometry={sharedCylinderGeometry}>
            <meshStandardMaterial key={matKey} color="#ffffff" transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
          </mesh>
        </group>
      );
    }

    if (block.shape === 'lava' || block.action === 'lava') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
          <meshStandardMaterial 
            key={matKey}
            color={block.color || "#ef4444"} 
            emissive={block.color || "#ef4444"} 
            emissiveIntensity={0.8} 
            roughness={0.2}
            transparent={isTransparent}
            opacity={blockOpacity}
            depthWrite={!isTransparent}
          />
        </mesh>
      );
    }

    if (block.shape === 'bounce' || block.action === 'bounce') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
          <meshStandardMaterial 
            key={matKey}
            color={block.color || "#eab308"} 
            emissive={block.color || "#eab308"} 
            emissiveIntensity={0.5} 
            roughness={0.3}
            transparent={isTransparent}
            opacity={blockOpacity}
            depthWrite={!isTransparent}
          />
        </mesh>
      );
    }

    if (block.shape === 'speed' || block.action === 'speed_boost') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
          <meshStandardMaterial 
            key={matKey}
            color={block.color || "#06b6d4"} 
            emissive={block.color || "#06b6d4"} 
            emissiveIntensity={0.6} 
            roughness={0.3}
            transparent={isTransparent}
            opacity={blockOpacity}
            depthWrite={!isTransparent}
          />
        </mesh>
      );
    }

    if (block.shape === 'teleport' || block.action === 'teleport') {
      return (
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
          <meshStandardMaterial 
            key={matKey}
            color={block.color || "#a855f7"} 
            emissive={block.color || "#a855f7"} 
            emissiveIntensity={0.7} 
            roughness={0.2}
            transparent={isTransparent}
            opacity={blockOpacity}
            depthWrite={!isTransparent}
          />
        </mesh>
      );
    }

    if (block.shape === 'light') {
      const lightOn = block.lightEnabled !== false;
      const lightCol = block.lightColor || block.color || '#facc15';
      const showMesh = isEditing || blockOpacity > 0.001;
      const metalColor = '#1e293b';
      return (
        <group onClick={handleClick}>
          {showMesh && (
            <group>
              {/* Backing mounting baseplate */}
              <mesh position={[0, -0.22, 0]} scale={[0.72, 0.12, 0.72]} castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow}>
                <cylinderGeometry args={[0.5, 0.55, 1, 24]} />
                <meshStandardMaterial key={matKey} color={metalColor} metalness={0.85} roughness={0.25} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
              </mesh>
              {/* Beveled trim ring */}
              <mesh position={[0, -0.12, 0]} scale={[0.62, 0.08, 0.62]}>
                <cylinderGeometry args={[0.5, 0.52, 1, 24]} />
                <meshStandardMaterial key={matKey} color="#475569" metalness={0.9} roughness={0.2} transparent={isTransparent} opacity={blockOpacity} depthWrite={!isTransparent} />
              </mesh>
              {/* Glowing frosted diffuser dome */}
              <mesh position={[0, 0.06, 0]} scale={[0.52, 0.34, 0.52]}>
                <sphereGeometry args={[0.5, 24, 16]} />
                <meshStandardMaterial 
                  key={matKey}
                  color={lightOn ? lightCol : '#475569'} 
                  emissive={lightOn ? lightCol : '#000000'} 
                  emissiveIntensity={lightOn ? 1.2 : 0}
                  roughness={0.15}
                  metalness={0.1}
                  transparent={isTransparent}
                  opacity={blockOpacity}
                  depthWrite={!isTransparent}
                />
              </mesh>
              {/* Radiant center core accent */}
              <mesh position={[0, 0.22, 0]} scale={[0.18, 0.07, 0.18]}>
                <sphereGeometry args={[0.5, 16, 12]} />
                <meshStandardMaterial 
                  key={matKey}
                  color={lightOn ? lightCol : '#334155'} 
                  emissive={lightOn ? lightCol : '#000000'} 
                  emissiveIntensity={lightOn ? 1.5 : 0}
                  transparent={isTransparent}
                  opacity={blockOpacity}
                  depthWrite={!isTransparent}
                />
              </mesh>
            </group>
          )}
        </group>
      );
    }

    if (block.shape === 'zombie') {
      const charScale = 1 / 4.725;
      const npcYOffset = -scale[1] / 2;
      return (
        <group onClick={handleClick}>
          <group position={[0, npcYOffset, 0]} scale={charScale}>
            <Character 
              avatar={{
                headColor: '#15803d',
                torsoColor: '#6b21a8',
                legsColor: '#1d4ed8',
                hat: 'none'
              }}
            />
          </group>
        </group>
      );
    }

    if (block.shape === 'soldier') {
      const charScale = 1 / 4.725;
      const npcYOffset = -scale[1] / 2;
      return (
        <group onClick={handleClick}>
          <group position={[0, npcYOffset, 0]} scale={charScale}>
            <Character 
              avatar={{
                headColor: '#facc15',
                torsoColor: '#334155',
                legsColor: '#1e293b',
                hat: 'none'
              }}
            />
          </group>
        </group>
      );
    }

    if (block.shape === 'npc') {
      const charScale = 1 / 4.725;
      const npcYOffset = -scale[1] / 2;
      const npcAv = block.npcAvatar || {
        headColor: '#FFD700',
        torsoColor: block.color || '#ef4444',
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
      return (
        <group onClick={handleClick}>
          <group position={[0, npcYOffset, 0]} scale={charScale}>
            <Character avatar={npcAv} />
          </group>
        </group>
      );
    }

    // Default block (cube) with Studs Texture Overlay
    const studsRenderOrder = isTransparent ? 11 : 1;
    return (
      <group>
        <mesh castShadow={shouldCastShadow} receiveShadow={shouldReceiveShadow} geometry={sharedBoxGeometry}>
          {material}
        </mesh>
        {blockStuds && blockOpacity > 0.01 && (
          <mesh 
            position={[0, 0.5 + 0.002, 0]} 
            rotation={[-Math.PI / 2, 0, 0]} 
            renderOrder={studsRenderOrder}
            userData={{ customRenderOrder: studsRenderOrder }}
            geometry={sharedPlaneGeometry}
          >
            <meshStandardMaterial 
              map={blockStuds} 
              color={block.color || '#cccccc'} 
              roughness={0.4}
              transparent={true}
              opacity={0.7 * blockOpacity}
              depthWrite={false}
              polygonOffset={true}
              polygonOffsetFactor={-1}
              polygonOffsetUnits={-1}
            />
          </mesh>
        )}
        {childImages && childImages.map(imageBlock => (
          <React.Suspense fallback={null} key={imageBlock.id}>
            <ImageRenderer imageBlock={imageBlock} scale={scale} />
          </React.Suspense>
        ))}
      </group>
    );
  })();

  const isLightEmitter = block.shape === 'light' || block.shape === 'lamp' || Boolean(block.lightEnabled);
  const lightActive = block.shape === 'lamp' || block.shape === 'light'
    ? block.lightEnabled !== false
    : Boolean(block.lightEnabled);
  const lightColor = block.lightColor || block.color || '#facc15';
  const defaultBrightness = block.shape === 'lamp' ? 2.5 : 3.0;
  const defaultRange = block.shape === 'lamp' ? 20 : 25;
  const userBrightness = Number(block.lightBrightness ?? defaultBrightness);
  const userRange = Number(block.lightRange ?? defaultRange);
  // Room-filling ambient illumination: decay={0.15} ensures light actually reaches all walls/corners of an enclosed room
  const lightBrightness = Math.max(1.8, userBrightness * 2.8);
  const lightDistance = Math.max(14, studsToUnits(userRange) * 2.6);
  const lightPos: [number, number, number] = block.shape === 'lamp' 
    ? [0, 0.42 * scale[1], 0] 
    : (block.shape === 'light' ? [0, 0.08 * scale[1], 0] : [0, 0.5 * scale[1] + 0.05, 0]);

  const meshScale: [number, number, number] = (block.shape === 'npc' || block.shape === 'zombie' || block.shape === 'soldier') ? [1, 1, 1] : scale;

  return (
    <group 
      ref={objectRef} 
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      userData={{ blockId: block.id }}
    >
      <group scale={meshScale}>
        {meshContent}
      </group>
      {isLightEmitter && lightActive && (
        <pointLight
          position={lightPos}
          intensity={lightBrightness}
          distance={lightDistance}
          decay={0.15}
          color={lightColor}
          castShadow={true}
          shadow-mapSize={[512, 512]}
          shadow-bias={-0.002}
          shadow-camera-near={0.1}
          shadow-camera-far={lightDistance}
        />
      )}
    </group>
  );
}

const BlockMesh = React.memo(BlockMeshComponent, (prev, next) => {
  if (prev.isEditing !== next.isEditing) return false;
  if (prev.isSelected !== next.isSelected) return false;
  if (prev.activeTool !== next.activeTool) return false;
  if (prev.childImages !== next.childImages) return false;
  if (prev.block !== next.block) return false;
  return true;
});

// 3D Grid helper for Building/Studio mode placement
function BaseplateGrid({ 
  visible, 
  color, 
  size,
  transparency = 0,
  isEditing,
  onClickBaseplate 
}: { 
  visible: boolean; 
  color: string; 
  size: [number, number, number];
  transparency?: number;
  isEditing: boolean;
  onClickBaseplate: (x: number, y: number, z: number) => void;
}) {
  const studsTexture = useTexture(appConfig.assets.studsTexture);
  const baseplateStuds = useMemo(() => {
    return getSharedStudsTexture(studsTexture, size[0], size[2]);
  }, [studsTexture, size[0], size[2]]);

  const w = studsToUnits(size[0]);
  const h = studsToUnits(size[1]);
  const d = studsToUnits(size[2]);

  const bpTransparency = Math.max(0, Math.min(1, Number(transparency || 0)));
  const bpOpacity = 1 - bpTransparency;
  const isBpTransparent = bpTransparency > 0.001;

  const handleBaseplateClick = (e: any) => {
    if (!isEditing) return;
    e.stopPropagation();
    onClickBaseplate(0, 0, 0);
  };

  if (!visible || bpOpacity <= 0.001) return null;

  return (
    <group>
      {/* Visual baseplate mesh */}
      <mesh 
        position={[0, -h / 2, 0]} 
        onClick={handleBaseplateClick} 
        receiveShadow={!isBpTransparent}
        renderOrder={isBpTransparent ? 4 : 0}
      >
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial 
          key={isBpTransparent ? 'bp-transp' : 'bp-opaque'}
          color={color || '#55cc55'} 
          roughness={0.8} 
          transparent={isBpTransparent}
          opacity={bpOpacity}
          depthWrite={!isBpTransparent}
        />
      </mesh>
      {/* Studs Texture Overlay on top of the baseplate */}
      {baseplateStuds && (
        <mesh 
          position={[0, 0.004, 0]} 
          rotation={[-Math.PI / 2, 0, 0]} 
          receiveShadow={false}
          renderOrder={isBpTransparent ? 5 : 1}
        >
          <planeGeometry args={[w, d]} />
          <meshStandardMaterial 
            map={baseplateStuds} 
            color={color || '#55cc55'} 
            roughness={0.5} 
            transparent={true}
            opacity={0.8 * bpOpacity}
            depthWrite={false}
            polygonOffset={true}
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
      )}
    </group>
  );
}

// Scoreboard list helper
interface ChatMsg {
  sender: string;
  text: string;
  time: string;
  isSystem?: boolean;
  color?: string;
  senderColor?: string;
}

interface WorldChatBubble {
  id: string;
  text: string;
  position: [number, number, number];
  timestamp: number;
  color?: string;
}

const _remoteScratchTarget = new THREE.Vector3();

function RemotePlayer3D({ player, chatBubbles }: { player: RemotePlayerState, chatBubbles: ChatBubble[] }) {
  const groupRef = useRef<THREE.Group>(null);
  const snapshotsRef = useRef<Array<{ x: number; y: number; z: number; rotY: number; t: number }>>([]);
  const lastRecordedSampleAtRef = useRef<number>(0);

  // Set initial position when remote player mounts to avoid lerp from [0, 0, 0]
  useEffect(() => {
    if (groupRef.current) {
      groupRef.current.position.set(player.x, player.y, player.z);
      groupRef.current.rotation.y = player.rotY;
    }
    const t0 = player.receivedAt || Date.now();
    snapshotsRef.current = [{ x: player.x, y: player.y, z: player.z, rotY: player.rotY, t: t0 }];
    lastRecordedSampleAtRef.current = t0;
  }, []);

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    if (isNaN(player.x) || isNaN(player.y) || isNaN(player.z)) return;

    const now = Date.now();
    const packetTime = player.receivedAt || now;
    const buf = snapshotsRef.current;
    const lastSnap = buf[buf.length - 1];

    if (
      !lastSnap ||
      packetTime > lastRecordedSampleAtRef.current ||
      Math.abs(lastSnap.x - player.x) > 0.001 ||
      Math.abs(lastSnap.y - player.y) > 0.001 ||
      Math.abs(lastSnap.z - player.z) > 0.001 ||
      Math.abs(lastSnap.rotY - player.rotY) > 0.001
    ) {
      const sampleT = lastSnap && packetTime <= lastSnap.t ? now : packetTime;
      lastRecordedSampleAtRef.current = sampleT;
      if (lastSnap) {
        const jumpSq = (player.x - lastSnap.x) ** 2 + (player.y - lastSnap.y) ** 2 + (player.z - lastSnap.z) ** 2;
        if (jumpSq > 36) {
          buf.length = 0;
        }
      }
      buf.push({ x: player.x, y: player.y, z: player.z, rotY: player.rotY, t: sampleT });
      while (buf.length > 10) buf.shift();
    }

    const INTERP_DELAY_MS = 100;
    const renderTime = now - INTERP_DELAY_MS;
    let targetX = player.x;
    let targetY = player.y;
    let targetZ = player.z;
    let targetRotY = player.rotY;

    if (buf.length >= 2) {
      // Drop snapshots older than needed while preserving at least one before renderTime
      while (buf.length > 2 && buf[1].t <= renderTime) {
        buf.shift();
      }
      const a = buf[0];
      const b = buf[1];
      if (renderTime <= a.t) {
        targetX = a.x;
        targetY = a.y;
        targetZ = a.z;
        targetRotY = a.rotY;
      } else if (renderTime <= b.t && b.t > a.t) {
        const frac = (renderTime - a.t) / (b.t - a.t);
        targetX = THREE.MathUtils.lerp(a.x, b.x, frac);
        targetY = THREE.MathUtils.lerp(a.y, b.y, frac);
        targetZ = THREE.MathUtils.lerp(a.z, b.z, frac);
        const rDiff = Math.atan2(Math.sin(b.rotY - a.rotY), Math.cos(b.rotY - a.rotY));
        targetRotY = a.rotY + rDiff * frac;
      } else {
        const latest = buf[buf.length - 1];
        const extrapSec = Math.min(0.06, Math.max(0, (renderTime - latest.t) / 1000));
        const isIdle = player.anim === 'idle';
        const hasVel = player.vx !== undefined && player.vy !== undefined && player.vz !== undefined;
        if (!isIdle && hasVel) {
          targetX = latest.x + player.vx! * extrapSec;
          targetY = latest.y + player.vy! * extrapSec;
          targetZ = latest.z + player.vz! * extrapSec;
        } else {
          targetX = latest.x;
          targetY = latest.y;
          targetZ = latest.z;
        }
        targetRotY = latest.rotY;
      }
    }

    _remoteScratchTarget.set(targetX, targetY, targetZ);
    const distSq = groupRef.current.position.distanceToSquared(_remoteScratchTarget);
    if (distSq > 36) {
      groupRef.current.position.copy(_remoteScratchTarget);
    } else {
      const alpha = Math.min(1, delta * 24);
      groupRef.current.position.x = THREE.MathUtils.lerp(groupRef.current.position.x, targetX, alpha);
      groupRef.current.position.y = THREE.MathUtils.lerp(groupRef.current.position.y, targetY, alpha);
      groupRef.current.position.z = THREE.MathUtils.lerp(groupRef.current.position.z, targetZ, alpha);
    }

    let diff = targetRotY - groupRef.current.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    groupRef.current.rotation.y += THREE.MathUtils.damp(0, diff, 18, delta);
  });

  const characterScaleInUnits = (1 / 5.0) * (player.scale || 1);
  const isRemoteDead = player.health !== undefined && player.health <= 0;

  return (
    <group ref={groupRef}>
      <group scale={characterScaleInUnits}>
        <group position={[0, 0.0375, 0]}>
          <Character 
            avatar={player.avatar} 
            animation={player.anim} 
            isDead={isRemoteDead} 
            chatBubbles={chatBubbles} 
            equippedTool={(player.equippedTool || player.equippedToolVisual || undefined) as Block | undefined} 
            lastToolSwing={player.lastToolSwing}
            forceField={Boolean(player.forceField) && !isRemoteDead}
          />
        </group>
      </group>
    </group>
  );
}

function DynamicGameLighting() {
  const [lighting, setLighting] = useState(() => ({ ...activeSession.lighting }));
  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const { camera, scene, controls } = useThree();

  useEffect(() => {
    const update = () => setLighting({ ...activeSession.lighting });
    if (!activeSession.lighting.onChangeCallbacks) {
      activeSession.lighting.onChangeCallbacks = [];
    }
    activeSession.lighting.onChangeCallbacks.push(update);
    return () => {
      const idx = activeSession.lighting.onChangeCallbacks?.indexOf(update);
      if (idx !== undefined && idx !== -1) {
        activeSession.lighting.onChangeCallbacks?.splice(idx, 1);
      }
    };
  }, []);

  useEffect(() => {
    if (dirLightRef.current) {
      scene.add(dirLightRef.current.target);
    }
    return () => {
      if (dirLightRef.current?.target) {
        scene.remove(dirLightRef.current.target);
      }
    };
  }, [scene]);

  const angle = (((lighting.time ?? 14) - 6) / 24) * Math.PI * 2;
  const sunDistance = 80;
  const sunX = Math.cos(angle) * sunDistance;
  const sunY = Math.sin(angle) * sunDistance;
  const sunZ = 35;
  const isDay = sunY > -5;
  const sunIntensity = isDay ? Math.max(0.1, (sunY / sunDistance) * (lighting.brightness ?? 1.0) * 1.85) : 0.05;

  useFrame(() => {
    if (!dirLightRef.current) return;
    const bodyPos = activeSession.physicsEngine?.playerBody?.position;
    const targetX = bodyPos ? bodyPos.x : camera.position.x;
    const targetZ = bodyPos ? bodyPos.z : camera.position.z;

    dirLightRef.current.target.position.set(targetX, 0, targetZ);
    dirLightRef.current.target.updateMatrixWorld();
    dirLightRef.current.position.set(targetX + sunX, Math.max(25, sunY), targetZ + sunZ);
    dirLightRef.current.updateMatrixWorld();
  });

  return (
    <>
      <ambientLight color={lighting.ambient || '#556070'} intensity={(lighting.brightness ?? 1.0) * 0.28} />
      <directionalLight
        ref={dirLightRef}
        position={[sunX, Math.max(25, sunY), sunZ]}
        intensity={sunIntensity}
        castShadow={isDay}
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.00015}
        shadow-normalBias={0.0012}
        shadow-camera-left={-75}
        shadow-camera-right={75}
        shadow-camera-top={75}
        shadow-camera-bottom={-75}
        shadow-camera-near={1}
        shadow-camera-far={260}
      />
      {lighting.fogColor && (
        <fog attach="fog" args={[lighting.fogColor, lighting.fogStart ?? 80, lighting.fogEnd ?? 500]} />
      )}
    </>
  );
}

export interface GameErrorState {
  type: 'idle_kick' | 'disconnected' | 'server_error' | 'server_full' | 'server_unreachable' | 'server_not_found' | 'crash' | 'moderator_kick' | 'offline' | 'kicked';
  message: string;
  isFatal?: boolean;
}

export function GameCanvas({ 
  game, 
  profile, 
  initialMode = 'play', 
  onLeave 
}: { 
  game: Game; 
  profile: UserProfile | null; 
  initialMode?: 'play' | 'edit';
  onLeave: () => void;
}) {
  const { language } = useLanguage();
  const { chatEnabled } = useSettings();
  const [gameError, setGameError] = useState<GameErrorState | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const lastActivityTimeRef = useRef<number>(Date.now());
  const isOwnerOrAdmin = !!(
    profile?.uid &&
    (
      (game?.creatorId && profile.uid === game.creatorId) ||
      profile.isAdmin === true ||
      profile.role === 'co' ||
      profile.role === 'dev' ||
      profile.role === 'mod'
    )
  );
  const isGuest = !profile || !profile.uid || profile.uid.startsWith('guest_') || Boolean(auth.currentUser?.isAnonymous);
  const [mode, setMode] = useState<'play' | 'edit'>(isOwnerOrAdmin ? initialMode : 'play');
  const hasManuallyChangedModeRef = useRef(false);
  useEffect(() => {
    if (!hasManuallyChangedModeRef.current && initialMode === 'edit' && isOwnerOrAdmin) {
      setMode('edit');
    }
  }, [initialMode, isOwnerOrAdmin]);
  const [loadingScreenVisible, setLoadingScreenVisible] = useState(true);
  const [loadingScreenFading, setLoadingScreenFading] = useState(false);

  const [searchParams] = useSearchParams();
  const serverId = searchParams.get("serverId");
  const isSoloMode =
    game.maxPlayers === 1 ||
    (!serverId && (mode === 'edit' || initialMode === 'edit'));
  const isMultiplayerSession = !isSoloMode;
  useEffect(() => {
    activeSession.isMultiplayerPlay = isMultiplayerSession;
  }, [isMultiplayerSession]);
  const guestName = useMemo(() => {
    const paramName = searchParams.get("guestName")?.trim();
    if (paramName) return paramName.slice(0, 24);
    try {
      const existing = sessionStorage.getItem('brickla_guest_name');
      if (existing) return existing;
      const generated = `Guest${Math.floor(Math.random() * 900) + 100}`;
      sessionStorage.setItem('brickla_guest_name', generated);
      return generated;
    } catch {
      return `Guest${Math.floor(Math.random() * 900) + 100}`;
    }
  }, [searchParams]);
  const resolvedDisplayName = profile?.displayName || guestName;
  const resolvedDisplayNameRef = useRef(resolvedDisplayName);
  resolvedDisplayNameRef.current = resolvedDisplayName;

  const [worldAssetsReady, setWorldAssetsReady] = useState(false);
  const [p2pReady, setP2pReady] = useState(() => !isMultiplayerSession);
  const [isWorldLoaded, setIsWorldLoaded] = useState(false);

  const [teleportState, setTeleportState] = useState<{
    active: boolean;
    targetId: number | string;
    spawnName?: string;
    destinationTitle?: string;
    destinationThumb?: string;
    customMessage?: string;
    targetGameDoc?: any;
    status: 'confirming' | 'started' | 'waiting_server' | 'teleporting' | 'failed';
    error?: string;
    closingPopup?: boolean;
  }>({
    active: false,
    targetId: 0,
    status: 'confirming'
  });
  const teleportAbortedRef = useRef(false);

  const [leaderstats, setLeaderstats] = useState<Record<string, string | number>>(() => ({ ...activeSession.leaderstats }));
  const [remoteLeaderstats, setRemoteLeaderstats] = useState<Record<string, Record<string, string | number>>>({});
  const [currentTeam, setCurrentTeam] = useState<any>(() => activeSession.localPlayerTeam);
  const [teamsList, setTeamsList] = useState<any[]>(() => Array.from(activeSession.teamsMap?.values() || []));
  const [remoteTeams, setRemoteTeams] = useState<Record<string, { teamName: string | null; teamColor?: string }>>({});

  // Classic 2012/2013 PlayerList UI states
  const [isLeaderboardMinimized, setIsLeaderboardMinimized] = useState(false);
  const [isLeaderboardMaximized, setIsLeaderboardMaximized] = useState(false);
  const [isLeaderboardTabified, setIsLeaderboardTabified] = useState(false);
  const [areStatNamesExpanded, setAreStatNamesExpanded] = useState(true);
  const [selectedLeaderboardPlayer, setSelectedLeaderboardPlayer] = useState<{
    uid: string;
    name: string;
    isLocal: boolean;
    rowIndex: number;
  } | null>(null);
  const [inGameNotifications, setInGameNotifications] = useState<Array<{
    id: string;
    title: string;
    text: string;
    image?: string;
    avatar?: any;
    onClick?: () => void;
    entering?: boolean;
    leaving?: boolean;
  }>>([]);

  const pushInGameNotification = useCallback((notif: {
    title: string;
    text: string;
    image?: string;
    avatar?: any;
    duration?: number;
    onClick?: () => void;
  }) => {
    const id = `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const durationSec = Math.max(1, Number(notif.duration ?? 5) || 5);

    setInGameNotifications(prev => {
      // maxNotifications = 4 (from NotificationScript.lua)
      const trimmed = prev.length >= 4 ? prev.slice(prev.length - 3) : prev;
      return [
        ...trimmed,
        {
          id,
          title: notif.title,
          text: notif.text,
          image: notif.image || '',
          avatar: notif.avatar,
          onClick: notif.onClick,
          entering: true,
          leaving: false
        }
      ];
    });

    // Slide in from right (UDim2.new(1, 10, ...) -> UDim2.new(1, -205, ...))
    setTimeout(() => {
      if (!isMountedRef.current) return;
      setInGameNotifications(prev =>
        prev.map(item => (item.id === id ? { ...item, entering: false } : item))
      );
    }, 25);

    // Slide out after duration
    setTimeout(() => {
      if (!isMountedRef.current) return;
      setInGameNotifications(prev =>
        prev.map(item => (item.id === id ? { ...item, leaving: true } : item))
      );
      setTimeout(() => {
        if (!isMountedRef.current) return;
        setInGameNotifications(prev => prev.filter(item => item.id !== id));
      }, 220);
    }, durationSec * 1000);
  }, []);

  const dismissInGameNotification = useCallback((id: string) => {
    if (!isMountedRef.current) return;
    setInGameNotifications(prev =>
      prev.map(item => (item.id === id ? { ...item, leaving: true } : item))
    );
    setTimeout(() => {
      if (!isMountedRef.current) return;
      setInGameNotifications(prev => prev.filter(item => item.id !== id));
    }, 220);
  }, []);

  useEffect(() => {
    activeSession.onSendNotification = pushInGameNotification;
    return () => {
      if (activeSession.onSendNotification === pushInGameNotification) {
        activeSession.onSendNotification = undefined;
      }
    };
  }, [pushInGameNotification]);

  const [friendPopupRequest, setFriendPopupRequest] = useState<{
    fromUid: string;
    fromName: string;
    fromAvatar?: any;
    closing?: boolean;
  } | null>(null);
  const [sessionFriends, setSessionFriends] = useState<string[]>(() => profile?.friends || []);
  const [sessionIncomingRequests, setSessionIncomingRequests] = useState<string[]>(() => profile?.friendRequests || []);
  const [sessionOutgoingRequests, setSessionOutgoingRequests] = useState<string[]>([]);

  useEffect(() => {
    if (profile?.friends) {
      setSessionFriends(profile.friends);
    }
    if (profile?.friendRequests) {
      setSessionIncomingRequests(profile.friendRequests);
    }
  }, [profile?.friends, profile?.friendRequests]);

  const lastTabTimeRef = useRef<number>(0);
  const lastLeaderboardClickRef = useRef<number>(0);

  useEffect(() => {
    const handleStats = (stats: Record<string, string | number>) => {
      setLeaderstats({ ...stats });
    };
    const handleTeam = (team: any) => {
      setCurrentTeam(team);
      setTeamsList(Array.from(activeSession.teamsMap?.values() || []));
    };
    const handleTeamsList = (teams: any[]) => {
      setTeamsList([...teams]);
    };
    if (!activeSession.onLeaderstatsChangeCallbacks) activeSession.onLeaderstatsChangeCallbacks = [];
    activeSession.onLeaderstatsChangeCallbacks.push(handleStats);

    if (!activeSession.onTeamChangeCallbacks) activeSession.onTeamChangeCallbacks = [];
    activeSession.onTeamChangeCallbacks.push(handleTeam);

    if (!activeSession.onTeamsListChangeCallbacks) activeSession.onTeamsListChangeCallbacks = [];
    activeSession.onTeamsListChangeCallbacks.push(handleTeamsList);

    return () => {
      const sIdx = activeSession.onLeaderstatsChangeCallbacks?.indexOf(handleStats);
      if (sIdx !== undefined && sIdx !== -1) activeSession.onLeaderstatsChangeCallbacks?.splice(sIdx, 1);
      const tIdx = activeSession.onTeamChangeCallbacks?.indexOf(handleTeam);
      if (tIdx !== undefined && tIdx !== -1) activeSession.onTeamChangeCallbacks?.splice(tIdx, 1);
      const tlIdx = activeSession.onTeamsListChangeCallbacks?.indexOf(handleTeamsList);
      if (tlIdx !== undefined && tlIdx !== -1) activeSession.onTeamsListChangeCallbacks?.splice(tlIdx, 1);
    };
  }, []);

  // Step 1: travelTo Confirmation Popup — Opens the 330x350 Popup asking the player to Leave or Stay
  const handleTravelTo = useCallback(async (mapIdentifier: number | string, spawnName?: string) => {
    teleportAbortedRef.current = false;
    const cleanId = String(mapIdentifier ?? '').trim();
    if (!cleanId) return;
    const cleanSpawn = spawnName ? String(spawnName).trim() : (activeSession.pendingSpawnName || undefined);

    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch {}
    }

    setTeleportState({
      active: true,
      targetId: cleanId,
      spawnName: cleanSpawn,
      status: 'confirming',
      destinationTitle: undefined,
      destinationThumb: undefined,
      targetGameDoc: undefined,
      error: undefined,
      closingPopup: false
    });

    try {
      const isNum = /^\d+$/.test(cleanId);
      let targetGameDoc: any = null;

      if (isNum) {
        const numVal = parseInt(cleanId, 10);
        const q = query(collection(db, 'games'), where('sequentialId', '==', numVal), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
          targetGameDoc = { id: snap.docs[0].id, ...snap.docs[0].data() };
        }
      }

      if (!targetGameDoc) {
        const qStr = query(collection(db, 'games'), where('sequentialId', '==', cleanId), limit(1));
        const snapStr = await getDocs(qStr);
        if (!snapStr.empty) {
          targetGameDoc = { id: snapStr.docs[0].id, ...snapStr.docs[0].data() };
        } else {
          const docSnap = await getDoc(doc(db, 'games', cleanId));
          if (docSnap.exists()) {
            targetGameDoc = { id: docSnap.id, ...docSnap.data() };
          } else {
            const qTitle = query(collection(db, 'games'), where('title', '==', cleanId), limit(1));
            const snapTitle = await getDocs(qTitle);
            if (!snapTitle.empty) {
              targetGameDoc = { id: snapTitle.docs[0].id, ...snapTitle.docs[0].data() };
            }
          }
        }
      }

      if (teleportAbortedRef.current) return;

      if (targetGameDoc) {
        setTeleportState(prev => prev.active ? ({
          ...prev,
          destinationTitle: targetGameDoc.title || `Place #${cleanId}`,
          destinationThumb: targetGameDoc.thumbnail || undefined,
          targetGameDoc
        }) : prev);
      }
    } catch (err) {
      console.warn("Error pre-fetching teleport destination:", err);
    }
  }, []);

  // Step 2: Cancel travel when player clicks "Stay"
  const handleCancelTeleport = useCallback(() => {
    teleportAbortedRef.current = true;
    setTeleportState(prev => ({ ...prev, closingPopup: true }));
    setTimeout(() => {
      setTeleportState(prev => ({ ...prev, active: false, closingPopup: false }));
    }, 300);
  }, []);

  // Step 3: Execute travel when player clicks "Leave"
  const handleConfirmTeleport = useCallback(async () => {
    teleportAbortedRef.current = false;
    const cleanId = String(teleportState.targetId ?? '').trim();
    if (!cleanId) return;
    const targetSpawn = teleportState.spawnName || activeSession.pendingSpawnName || '';

    // Tween popup closed and show onTeleport("Teleport started...", 0)
    setTeleportState(prev => ({
      ...prev,
      status: 'started',
      closingPopup: false,
      error: undefined
    }));

    try {
      let targetGameDoc = teleportState.targetGameDoc;

      if (!targetGameDoc) {
        const isNum = /^\d+$/.test(cleanId);
        if (isNum) {
          const numVal = parseInt(cleanId, 10);
          const q = query(collection(db, 'games'), where('sequentialId', '==', numVal), limit(1));
          const snap = await getDocs(q);
          if (!snap.empty) {
            targetGameDoc = { id: snap.docs[0].id, ...snap.docs[0].data() };
          }
        }

        if (!targetGameDoc) {
          const qStr = query(collection(db, 'games'), where('sequentialId', '==', cleanId), limit(1));
          const snapStr = await getDocs(qStr);
          if (!snapStr.empty) {
            targetGameDoc = { id: snapStr.docs[0].id, ...snapStr.docs[0].data() };
          } else {
            const docSnap = await getDoc(doc(db, 'games', cleanId));
            if (docSnap.exists()) {
              targetGameDoc = { id: docSnap.id, ...docSnap.data() };
            } else {
              const qTitle = query(collection(db, 'games'), where('title', '==', cleanId), limit(1));
              const snapTitle = await getDocs(qTitle);
              if (!snapTitle.empty) {
                targetGameDoc = { id: snapTitle.docs[0].id, ...snapTitle.docs[0].data() };
              }
            }
          }
        }
      }

      if (teleportAbortedRef.current) return;

      if (!targetGameDoc) {
        setTeleportState(prev => ({
          ...prev,
          status: 'failed',
          error: language === 'pt'
            ? 'Falha no teletransporte. Permissão insuficiente ou o mapa de destino não existe.'
            : 'Teleport failed. Insufficient privileges or target place does not exist.'
        }));
        return;
      }

      setTeleportState(prev => ({
        ...prev,
        status: 'waiting_server',
        destinationTitle: targetGameDoc.title || `Place #${cleanId}`
      }));

      try {
        dispatchLeavingMap();
      } catch {}

      // If currently in a multiplayer game/server, leave and shutdown if empty
      if (p2pRef.current) {
        try {
          await Promise.race([
            p2pRef.current.leaveAndShutdownIfEmpty(),
            new Promise<void>(r => setTimeout(r, 1500))
          ]);
        } catch (err) {
          console.warn("Error leaving previous server:", err);
        }
        p2pRef.current = null;
      }

      if (teleportAbortedRef.current) return;

      const targetSeqOrId = targetGameDoc.sequentialId || targetGameDoc.id;
      const isMobile = window.location.pathname.startsWith('/m/');
      const prefix = isMobile ? '/m' : '';
      const maxP = targetGameDoc.maxPlayers || 6;

      let destinationUrl = `${prefix}/play/${targetSeqOrId}?mode=play${isMobile ? '&mobile=1' : ''}${targetSpawn ? `&spawn=${encodeURIComponent(targetSpawn)}` : ''}`;

      if (maxP > 1) {
        try {
          const allocatedServerId = await allocateOrFindServerId(targetGameDoc.id, maxP);
          destinationUrl += `&serverId=${encodeURIComponent(allocatedServerId)}`;
        } catch (serverErr) {
          console.warn("Failed allocating target server:", serverErr);
          destinationUrl += `&serverId=auto`;
        }
      }

      if (teleportAbortedRef.current) return;

      setTeleportState(prev => ({
        ...prev,
        status: 'teleporting'
      }));

      await new Promise(r => setTimeout(r, 500));
      if (teleportAbortedRef.current) return;

      window.location.href = destinationUrl;
    } catch (err: any) {
      if (teleportAbortedRef.current) return;
      setTeleportState(prev => ({
        ...prev,
        status: 'failed',
        error: err?.message || (language === 'pt'
          ? 'Falha no teletransporte. Permissão insuficiente ou o mapa de destino não existe.'
          : 'Teleport failed. Insufficient privileges or target place does not exist.')
      }));
    }
  }, [teleportState.targetId, teleportState.targetGameDoc, teleportState.spawnName, language, profile]);

  useEffect(() => {
    activeSession.travelToCallback = handleTravelTo;
    return () => {
      activeSession.travelToCallback = undefined;
    };
  }, [handleTravelTo]);

  useEffect(() => {
    activeSession.onCursorStateChange = ({ visible, locked }) => {
      if (viewportRef.current) {
        viewportRef.current.style.cursor = visible ? 'default' : 'none';
      }
      if (locked) {
        try {
          viewportRef.current?.requestPointerLock?.();
        } catch {}
      } else {
        if (document.pointerLockElement) {
          try {
            document.exitPointerLock?.();
          } catch {}
        }
      }
    };
    return () => {
      activeSession.onCursorStateChange = undefined;
    };
  }, []);

  // Resolve avatars (player + NPCs) with a bounded timeout before marking worldAssetsReady
  useEffect(() => {
    let cancelled = false;
    const timeout = setTimeout(() => {
      if (!cancelled) setWorldAssetsReady(true);
    }, 2500);

    const loadAllWorldAssets = async () => {
      try {
        const avatarPromises = [
          resolveAvatar(profile?.avatar || DEFAULT_GUEST_AVATAR),
          ...(game.mapData || [])
            .filter(b => b.shape === 'npc' && b.npcAvatar)
            .map(b => resolveAvatar(b.npcAvatar))
        ];
        await Promise.allSettled(avatarPromises);
      } catch (e) {
        // Ignore individual asset errors so world loading proceeds
      } finally {
        clearTimeout(timeout);
        if (!cancelled) {
          setWorldAssetsReady(true);
        }
      }
    };

    loadAllWorldAssets();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [game.id, profile?.uid]);

  // Safety fallback in case P2P or background tab stalls
  useEffect(() => {
    if (isWorldLoaded) return;
    const safetyTimer = setTimeout(() => {
      setIsWorldLoaded(true);
    }, 5000);
    return () => clearTimeout(safetyTimer);
  }, [isWorldLoaded]);

  // Once the world has genuinely finished loading, wait 2 extra seconds (+2000ms) and then fade out
  useEffect(() => {
    if (!isWorldLoaded) return;

    let removeTimer: ReturnType<typeof setTimeout> | null = null;
    const timer = setTimeout(() => {
      setLoadingScreenFading(true);
      removeTimer = setTimeout(() => {
        setLoadingScreenVisible(false);
      }, 500);
    }, 2000);

    return () => {
      clearTimeout(timer);
      if (removeTimer) clearTimeout(removeTimer);
    };
  }, [isWorldLoaded]);

  const [remotePlayers, setRemotePlayers] = useState<RemotePlayerState[]>([]);
  const remotePlayersRef = useRef<RemotePlayerState[]>([]);
  const p2pRef = useRef<P2PManager | null>(null);
  const lastPosSendTimeRef = useRef<number>(0);
  const pendingInitialGuiStateRef = useRef<{ htmlMounts?: Array<{ id: string; html: string }>; ops?: Array<{ op: string; args: any[] }> } | null>(null);
  const pendingInitialScriptReplicationRef = useRef<ScriptReplicationSnapshot | null>(null);
  const activePlayModeRef = useRef<boolean>(false);
  const clientScriptsReadyRef = useRef<boolean>(false);
  const pendingClientNetMsgsRef = useRef<Array<{ senderName: string; name: string; data: any; senderUid?: string }>>([]);
  const pendingClientSoundSyncRef = useRef<Array<any>>([]);
  const applySoundSyncRef = useRef<((data: any) => void) | null>(null);
  const preservedInitTeamsRef = useRef<any[] | null>(null);
  const preservedInitLightingRef = useRef<any | null>(null);
  const clientSyncedAudiosRef = useRef<Map<string, { audio: HTMLAudioElement; soundId: string; cancelPlay?: boolean }>>(new Map());
  const pendingXformBatchRef = useRef<Map<string, BlockXformEntry>>(new Map());
  const xformFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const xformTrackerRef = useRef<Map<string, { entry: BlockXformEntry; lastMovingAt: number; lastKeyframeAt: number; settled: boolean }>>(new Map());
  const clientCmdRateRef = useRef<Map<string, number>>(new Map());
  const speedBoostRestoreRef = useRef<Map<string, { timer: ReturnType<typeof setTimeout>; prevSpeed: number }>>(new Map());
  const remoteCoilPrevSpeedRef = useRef<Map<string, number>>(new Map());
  const respawnGraceUntilRef = useRef<Map<string, number>>(new Map());
  const remoteForceFieldTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const remoteOwnedToolsRef = useRef<Map<string, Set<string>>>(new Map());

  const blockApplierRef = useRef<ReturnType<typeof createBlockUpdateApplier> | null>(null);

  const queueXformEntry = useCallback((entry: BlockXformEntry) => {
    const stampedEntry: BlockXformEntry =
      entry.rev !== undefined
        ? entry
        : { ...entry, rev: blockApplierRef.current?.nextXformRev(entry.id) };
    const now = Date.now();
    const prevRec = xformTrackerRef.current.get(stampedEntry.id);
    xformTrackerRef.current.set(stampedEntry.id, {
      entry: stampedEntry,
      lastMovingAt: now,
      lastKeyframeAt: prevRec && !prevRec.settled ? prevRec.lastKeyframeAt : now,
      settled: false
    });

    pendingXformBatchRef.current.set(stampedEntry.id, stampedEntry);
    if (!xformFlushTimerRef.current) {
      xformFlushTimerRef.current = setTimeout(() => {
        xformFlushTimerRef.current = null;
        if (pendingXformBatchRef.current.size === 0) return;
        const entries = Array.from(pendingXformBatchRef.current.values());
        pendingXformBatchRef.current.clear();
        if (p2pRef.current && computeHostAuthority()) {
          p2pRef.current.sendBlockXformBatch(entries);
        }
      }, 33);
    }
  }, []);

  if (!blockApplierRef.current) {
    blockApplierRef.current = createBlockUpdateApplier({
      getBlocks: () => blocksRef.current,
      setBlocksArray: (next) => {
        blocksRef.current = next;
      },
      setReactBlocks: (updater) => setBlocks(updater),
      getWrapped: (id) => activeSession.wrappedBlocksMap.get(id),
      deleteWrapped: (id) => {
        const wrapped = activeSession.wrappedBlocksMap.get(id);
        if (wrapped) {
          wrapped._isDestroyed = true;
          activeSession.wrappedBlocksMap.delete(id);
          if (activeSession.activeWrappedBlocks) {
            activeSession.activeWrappedBlocks = activeSession.activeWrappedBlocks.filter(
              (e: any) => e !== wrapped && e._id !== id
            );
          }
        }
      },
      wrapEntity: (b) => (activeSession as any).wrapEntity?.(b),
      getMeshGroup: (id) => meshRefsMap.current.get(id),
      hasInstancedBlock: (id) => Boolean(instancedBatcherRef.current?.hasBlock(id)),
      updateInstancedTransform: (id, posUnits, rotDeg) =>
        Boolean(instancedBatcherRef.current?.updateTransform(id, posUnits, rotDeg)),
      getPhysicsEngine: () => activeSession.physicsEngine,
      shouldReplicate: (blk) =>
        Boolean(p2pRef.current && computeHostAuthority() && !isLocalOnlyBlock(blk)),
      sendFullBlockUpdate: (action, blk) => p2pRef.current?.sendBlockUpdate(action, blk),
      sendPatchUpdate: (patch) => p2pRef.current?.sendBlockPatch(patch),
      queueXformUpdate: queueXformEntry,
      requestMissingBlocks: (ids) => p2pRef.current?.requestBlocks(ids)
    });
  }

  useEffect(() => {
    remotePlayersRef.current = remotePlayers;
  }, [remotePlayers]);

  useEffect(() => {
    playerStateStore.configure({
      isAuthority: () => computeHostAuthority(),
      onEmitPatch: (patch) => {
        if (p2pRef.current && computeHostAuthority()) {
          p2pRef.current.sendPlayerStatePatch(patch);
        }
      }
    });

    activeSession.onForceFieldChange = (active: boolean) => {
      if (computeHostAuthority()) {
        const myUid = p2pRef.current?.getMyUid?.() || activeSession.p2pManager?.getMyUid?.() || 'local_host';
        if (playerStateStore.getState(myUid)) {
          playerStateStore.setForceField(myUid, active);
        }
      }
    };
    activeSession.onRemoteForceFieldChange = (uid: string, active: boolean) => {
      if (computeHostAuthority() && uid) {
        playerStateStore.setForceField(uid, Boolean(active));
      }
    };

    const unsubscribe = playerStateStore.onChange((uid, st) => {
      const localStoreUid =
        activeSession.p2pManager?.getMyUid?.() ||
        p2pRef.current?.getMyUid?.() ||
        'local_host';

      if (uid === localStoreUid) {
        activeSession.localPlayerHealth = st.health;
        notifyLocalHealth(st.health);
        setHealth(st.health);
        activeSession.localPlayerMaxHealth = st.maxHealth;
        walkSpeedRef.current = st.walkSpeed;
        if (typeof st.jumpPower === 'number') {
          activeSession.localPlayerJumpPower = st.jumpPower;
        }
        if (!computeHostAuthority()) {
          const serverFf = Boolean(st.forceField);
          if (Boolean(activeSession.serverForceFieldActive) !== serverFf) {
            activeSession.serverForceFieldActive = serverFf;
            activeSession.onForceFieldChange?.(isLocalForceFieldVisible());
          }
        }
        if (activeSession.localPlayerScale !== st.scale) {
          activeSession.localPlayerScale = st.scale;
          activeSession.onAvatarChangeCallbacks?.forEach(cb => cb());
        }
        activeSession.leaderstats = { ...st.leaderstats };
        setLeaderstats({ ...st.leaderstats });
        activeSession.onLeaderstatsChangeCallbacks?.forEach(cb => cb({ ...st.leaderstats }));

        const currentTeamName = activeSession.localPlayerTeam?.name ?? null;
        if (st.teamName !== currentTeamName) {
          if (st.teamName) {
            let teamObj = activeSession.teamsMap?.get(st.teamName);
            if (!teamObj && st.teamColor) {
              syncRemoteTeamsList([{ name: st.teamName, color: st.teamColor }]);
              teamObj = activeSession.teamsMap?.get(st.teamName);
            }
            activeSession.localPlayerTeam = teamObj;
            setCurrentTeam(teamObj);
          } else {
            activeSession.localPlayerTeam = undefined;
            setCurrentTeam(undefined);
          }
          activeSession.onTeamChangeCallbacks?.forEach(cb => cb(activeSession.localPlayerTeam));
        }
        return;
      }

      // Remote player authoritative state update (keyed strictly by UID)
      if (st.leaderstats) {
        setRemoteLeaderstats(prev => {
          const cur = prev[uid];
          const keys = Object.keys(st.leaderstats);
          if (
            cur &&
            keys.length === Object.keys(cur).length &&
            keys.every(k => cur[k] === st.leaderstats[k])
          ) {
            return prev;
          }
          return { ...prev, [uid]: { ...st.leaderstats } };
        });
      }

      setRemoteTeams(prev => {
        const cur = prev[uid];
        if (cur && cur.teamName === st.teamName && cur.teamColor === st.teamColor) {
          return prev;
        }
        return { ...prev, [uid]: { teamName: st.teamName, teamColor: st.teamColor } };
      });
      if (st.teamName && !activeSession.teamsMap?.has(st.teamName)) {
        syncRemoteTeamsList([{ name: st.teamName, color: st.teamColor || '#888888' }]);
      }

      const rp = p2pRef.current?.remotePlayers.get(uid);
      if (rp) {
        const nextFf = Boolean(st.forceField);
        const visualChanged =
          rp.health !== st.health ||
          rp.maxHealth !== st.maxHealth ||
          rp.scale !== st.scale ||
          rp.teamName !== st.teamName ||
          Boolean(rp.forceField) !== nextFf;
        rp.health = st.health;
        rp.maxHealth = st.maxHealth;
        rp.walkSpeed = st.walkSpeed;
        rp.scale = st.scale;
        rp.teamName = st.teamName;
        rp.teamColor = st.teamColor;
        rp.forceField = nextFf;
        rp.leaderstats = { ...st.leaderstats };
        if (visualChanged) {
          setRemotePlayers(Array.from(p2pRef.current!.remotePlayers.values()));
        }
      }
    });

    const xformReliableTimer = setInterval(() => {
      if (!p2pRef.current || !computeHostAuthority() || xformTrackerRef.current.size === 0) return;
      const now = Date.now();
      const reliableBatch: BlockXformEntry[] = [];
      xformTrackerRef.current.forEach((rec, id) => {
        if (rec.settled) {
          xformTrackerRef.current.delete(id);
          return;
        }
        if (now - rec.lastMovingAt >= 250) {
          rec.settled = true;
          reliableBatch.push(rec.entry);
          xformTrackerRef.current.delete(id);
        } else if (now - rec.lastKeyframeAt >= 2000) {
          rec.lastKeyframeAt = now;
          reliableBatch.push(rec.entry);
        }
      });
      if (reliableBatch.length > 0) {
        p2pRef.current.sendBlockXformBatch(reliableBatch, true);
      }
    }, 250);

    return () => {
      unsubscribe();
      clearInterval(xformReliableTimer);
      xformTrackerRef.current.clear();
      if (xformFlushTimerRef.current) {
        clearTimeout(xformFlushTimerRef.current);
        xformFlushTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    activeSession.isMultiplayerPlay = isMultiplayerSession;
    if (!isMultiplayerSession) {
      activeSession.isHostAuthority = true;
      setP2pReady(true);
      return;
    }
    activeSession.isHostAuthority = false;
    setP2pReady(false);

    let cancelled = false;
    let activeP2p: P2PManager | null = null;
    const baseTitle = document.title;
    const handleBeforeUnload = () => {
      activeP2p?.destroy();
    };
    const handlePageHide = () => {
      activeP2p?.destroy();
    };
    const handleVisibilityChange = () => {
      activeP2p?.setTabHidden(document.hidden);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const bootP2P = async () => {
      const guestUidParam = searchParams.get("guestUid");

      let myUid = profile?.uid || auth.currentUser?.uid || '';
      if (!myUid) {
        try {
          const anonUser = await ensureAnonymousAuth();
          myUid = anonUser.uid;
        } catch {
          myUid = guestUidParam || `guest_${Math.random().toString(36).substring(2, 6)}`;
        }
      }
      if (cancelled) return;

      const myName = resolvedDisplayName;
      const myAvatar = profile?.avatar || DEFAULT_GUEST_AVATAR;

      const p2p = new P2PManager(myUid, myName, myAvatar, profile?.role, profile?.isAdmin, isGuest);
      activeP2p = p2p;
      p2pRef.current = p2p;
      activeSession.p2pManager = p2p;

      scriptReplicationService.reset();
      scriptReplicationService.attachP2P(p2p, {
        onMountHtml: (scriptId, html) => {
          if (!isMountedRef.current || !activePlayModeRef.current) return;
          mountHtmlSnippet(html, scriptId);
        },
        onUnmountHtml: (scriptId) => {
          if (!isMountedRef.current || !activePlayModeRef.current) return;
          unmountHtmlSnippet(scriptId);
        },
        onSyncWorldBlock: (action, blk) => {
          blockApplierRef.current?.applyIncoming(action, blk);
        },
        onRunClientScript: (scriptBlock, source) => {
          if (!isMountedRef.current || !activePlayModeRef.current || !activeSession._cachedSessionApi) {
            scriptReplicationService.clearClientExecutionHistory(scriptBlock.id);
            return;
          }
          try {
            runLuaScript(
              source,
              blocksRef.current,
              (action, updated) => blockApplierRef.current?.applyLocalMutation(action, updated),
              () => {},
              myName,
              {
                getHealth: () => activeSession.localPlayerHealth ?? 100,
                setHealth: (h: number) => {
                  activeSession.localPlayerHealth = h;
                  notifyLocalHealth(h);
                  setHealth(h);
                },
                getWalkSpeed: () => walkSpeedRef.current,
                setWalkSpeed: (s: number) => {
                  walkSpeedRef.current = s;
                }
              },
              scriptBlock,
              'none'
            );
          } catch (e) {
            console.error('[ScriptReplication] Client script error:', e);
          }
        }
      });

      // Connect global session listeners
      activeSession.isHostAuthority = computeHostAuthority();
      playerRegistry.setIdentity(myUid, p2p.isHost ? myUid : (p2p.hostUid || null));
      activeSession.sendClientCommand = (cmd, data) => {
        p2pRef.current?.sendClientCommand(cmd, data);
      };
      activeSession.onRemoteToolGranted = (uid, toolId) => {
        if (!uid || !toolId) return;
        let owned = remoteOwnedToolsRef.current.get(uid);
        if (!owned) {
          owned = new Set<string>();
          remoteOwnedToolsRef.current.set(uid, owned);
        }
        owned.add(toolId);
      };
      activeSession.onRemoteToolRemoved = (uid, toolId) => {
        remoteOwnedToolsRef.current.get(uid)?.delete(toolId);
      };
      activeSession.onRemoteToolsCleared = (uid) => {
        remoteOwnedToolsRef.current.set(uid, new Set<string>());
      };
      activeSession.getRemotePlayers = () =>
        p2pRef.current && p2pRef.current.remotePlayers.size > 0
          ? Array.from(p2pRef.current.remotePlayers.values())
          : remotePlayersRef.current;
      activeSession.sendNetworkMessage = (name, data) => {
        p2pRef.current?.sendNetworkMessage(name, data);
      };
      activeSession.sendNetworkMessageToUid = (uid, name, data) => {
        p2pRef.current?.sendNetworkMessageToUid(uid, name, data);
      };
      activeSession.sendPhysicsImpulse = (blockId, impulse, point) => {
        p2pRef.current?.sendPhysicsImpulse(blockId, impulse, point);
      };
      activeSession.sendPhysicsSync = (states) => {
        p2pRef.current?.sendPhysicsSync(states);
      };

      // Live block serializer for INIT and Host migration (includes live wrapped props & physical transforms, excluding localOnly)
      p2p.getLiveBlocks = () => {
        const phys = activeSession.physicsEngine;
        return blocksRef.current
          .filter(blk => !isLocalOnlyBlock(blk))
          .map(blk => {
            const wrapped = activeSession.wrappedBlocksMap.get(blk.id);
            const src = wrapped && wrapped._raw ? { ...blk, ...wrapped._raw } : { ...blk };
            const physState = phys?.blockStates?.get(blk.id);
            if (physState && !physState.isPinned && physState.body) {
              const body = physState.body;
              const q = new THREE.Quaternion(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
              if (q.lengthSq() > 0.0001) {
                q.normalize();
                const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
                src.rotation = [
                  THREE.MathUtils.radToDeg(e.x),
                  THREE.MathUtils.radToDeg(e.y),
                  THREE.MathUtils.radToDeg(e.z)
                ];
              }
              src.x = unitsToStuds(body.position.x);
              src.y = unitsToStuds(body.position.y);
              src.z = unitsToStuds(body.position.z);
              src.pinned = false;
              (src as any).anchored = false;
            }
            return src;
          })
          .filter(src => !isLocalOnlyBlock(src));
      };

      p2p.getBlockPhysicsPosition = (blockId: string) => {
        const pBody = activeSession.physicsEngine?.bodies?.get(blockId);
        if (pBody) {
          return { x: pBody.position.x, y: pBody.position.y, z: pBody.position.z };
        }
        const blk = blocksRef.current.find(b => b.id === blockId);
        if (blk) {
          return { x: studsToUnits(blk.x || 0), y: studsToUnits(blk.y || 0), z: studsToUnits(blk.z || 0) };
        }
        return null;
      };

      p2p.onPositionCorrection = (pos) => {
        if (activeSession.physicsEngine) {
          activeSession.physicsEngine.teleportPlayer(pos);
        }
      };

      const computeOrderIndependentBlockHash = (list: Block[]): { blockCount: number; blockHash: string } => {
        let count = 0;
        let acc = 0;
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          if (!b || !b.id || isLocalOnlyBlock(b)) continue;
          count++;
          let h = 2166136261;
          for (let j = 0; j < b.id.length; j++) {
            h ^= b.id.charCodeAt(j);
            h = Math.imul(h, 16777619);
          }
          acc = (acc ^ h) >>> 0;
        }
        return { blockCount: count, blockHash: acc.toString(36) };
      };

      p2p.getBlockRev = (id: string) => blockApplierRef.current?.getBlockRev(id) || 0;

      p2p.getReplicationDigest = () => {
        const { blockCount, blockHash } = computeOrderIndependentBlockHash(blocksRef.current);
        return {
          blockCount,
          blockHash,
          patchedRevs: blockApplierRef.current?.getBlockRevs() || []
        };
      };

      let lastDigestManifestReqAt = 0;
      const lastDigestIdReqAt = new Map<string, number>();
      p2p.onBlocksDigest = (digest) => {
        if (computeHostAuthority()) return;
        const now = Date.now();
        const staleIds: string[] = [];
        if (Array.isArray(digest.patchedRevs)) {
          for (let i = 0; i < digest.patchedRevs.length; i++) {
            const pair = digest.patchedRevs[i];
            if (!Array.isArray(pair) || typeof pair[0] !== 'string') continue;
            const [bid, hostRev] = pair;
            const localRev = blockApplierRef.current?.getBlockRev(bid) || 0;
            if (hostRev > localRev && now - (lastDigestIdReqAt.get(bid) || 0) > 2000) {
              lastDigestIdReqAt.set(bid, now);
              staleIds.push(bid);
            }
          }
        }
        const localDigest = computeOrderIndependentBlockHash(blocksRef.current);
        const countOrHashMismatch =
          (typeof digest.blockCount === 'number' && digest.blockCount !== localDigest.blockCount) ||
          (typeof digest.blockHash === 'string' && digest.blockHash !== localDigest.blockHash);
        let knownIds: string[] | undefined;
        if (countOrHashMismatch && now - lastDigestManifestReqAt > 3500) {
          lastDigestManifestReqAt = now;
          knownIds = blocksRef.current
            .filter(b => b && b.id && !isLocalOnlyBlock(b))
            .map(b => b.id);
        }
        if (staleIds.length > 0 || knownIds) {
          p2p.requestBlocks(staleIds, knownIds);
        }
      };

      p2p.onInitialBlocks = (initBlocks) => {
        if (!Array.isArray(initBlocks)) return;
        blockApplierRef.current?.resetRevs();
        const clonedBlocks = initBlocks.map(b => ({ ...b }));
        setBlocks(clonedBlocks);
        blocksRef.current = clonedBlocks;
        if ((activeSession as any).wrapEntity) {
          initBlocks.forEach(b => (activeSession as any).wrapEntity({ ...b }));
        }
      };

      // Lightweight host position lookup (avoids full world/GUI/physics serialization in REQUEST_PLAYER_INFO)
      p2p.getHostPlayerPos = () => {
        const pPos = activeSession.localPlayerState?.getPosition?.();
        if (!pPos) return null;
        return {
          x: studsToUnits(pPos.x),
          y: studsToUnits(pPos.y),
          z: studsToUnits(pPos.z)
        };
      };

      // Provide initial game state snapshot from Host to newly joining Clients
      p2p.getInitialGameState = () => {
        const allTeams = Array.from(activeSession.teamsMap?.values() || []).map((t: any) => ({
          name: t.name,
          color: t.color,
          autoHide: Boolean(t.autoHide),
          score: t.score ?? 0,
          hasExplicitScore: Boolean(t.hasExplicitScore)
        }));
        const pPos = activeSession.localPlayerState?.getPosition?.() || { x: 0, y: 2, z: 0 };
        return {
          teams: allTeams,
          lighting: {
            brightness: activeSession.lighting.brightness,
            ambient: activeSession.lighting.ambient,
            time: activeSession.lighting.time,
            fogColor: activeSession.lighting.fogColor,
            fogStart: activeSession.lighting.fogStart,
            fogEnd: activeSession.lighting.fogEnd,
            skyColor: activeSession.lighting.skyColor
          },
          guiState: activeSession.guiSyncState
            ? {
                htmlMounts: [...activeSession.guiSyncState.htmlMounts],
                ops: [...activeSession.guiSyncState.ops]
              }
            : undefined,
          physicsStates: activeSession.physicsEngine?.getDynamicStates?.() || [],
          playerStates: playerStateStore.getSnapshot(),
          scriptReplication: scriptReplicationService.getSnapshot(),
          seatStates: getActiveSeatStates(),
          hostPlayer: {
            uid: myUid,
            displayName: myName,
            x: studsToUnits(pPos.x),
            y: studsToUnits(pPos.y),
            z: studsToUnits(pPos.z),
            rotY: 0,
            health: activeSession.localPlayerState?.getHealth?.() ?? 100,
            maxHealth: activeSession.localPlayerMaxHealth ?? 100,
            walkSpeed: activeSession.localPlayerState?.getWalkSpeed?.() ?? 16,
            scale: activeSession.localPlayerScale ?? 1,
            teamName: activeSession.localPlayerTeam?.name ?? null,
            teamColor: activeSession.localPlayerTeam?.color,
            leaderstats: { ...(activeSession.leaderstats || {}) }
          }
        };
      };

      // Apply initial game state snapshot on Client when joining Host
      p2p.onInitialGameState = (gameState) => {
        if (!gameState) return;
        if (gameState.baseplate && typeof gameState.baseplate === 'object') {
          setBaseplate({
            color: gameState.baseplate.color || '#22c55e',
            size: Array.isArray(gameState.baseplate.size) && gameState.baseplate.size.length === 3
              ? [Number(gameState.baseplate.size[0]) || 100, Number(gameState.baseplate.size[1]) || 1, Number(gameState.baseplate.size[2]) || 100]
              : [100, 1, 100],
            visible: gameState.baseplate.visible !== false,
            ...(gameState.baseplate.transparency !== undefined ? { transparency: Number(gameState.baseplate.transparency) || 0 } : {})
          });
        }
        if (Array.isArray(gameState.teams) && gameState.teams.length > 0) {
          preservedInitTeamsRef.current = gameState.teams;
          syncRemoteTeamsList(gameState.teams);
        }
        if (gameState.lighting) {
          preservedInitLightingRef.current = gameState.lighting;
          syncRemoteLighting(gameState.lighting);
        }
        if (gameState.guiState) {
          pendingInitialGuiStateRef.current = {
            htmlMounts: [...(gameState.guiState.htmlMounts || [])],
            ops: [...(gameState.guiState.ops || [])]
          };
          if (
            activePlayModeRef.current &&
            clientScriptsReadyRef.current &&
            typeof document !== 'undefined' &&
            document.getElementById('guiOverlayContainer')
          ) {
            gameState.guiState.htmlMounts?.forEach((m: any) =>
              applyGuiSyncMessage({ op: 'mountHtml', args: [m.id, m.html] })
            );
            gameState.guiState.ops?.forEach((o: any) => applyGuiSyncMessage(o));
          }
        }
        if (gameState.scriptReplication) {
          if (activeSession._cachedSessionApi && clientScriptsReadyRef.current) {
            scriptReplicationService.applySnapshot(gameState.scriptReplication);
          } else {
            pendingInitialScriptReplicationRef.current = gameState.scriptReplication;
          }
        }
        if (Array.isArray(gameState.physicsStates) && gameState.physicsStates.length > 0) {
          activeSession.physicsEngine?.applyRemotePhysicsSync(gameState.physicsStates);
        }
        if (Array.isArray(gameState.seatStates)) {
          gameState.seatStates.forEach((ss: any) => {
            if (ss && ss.seatId) {
              applySeatStateUpdate(ss.seatId, Boolean(ss.occupied), ss.occupiedUid ?? null);
            }
          });
        }
        if (gameState.mySpawn && typeof gameState.mySpawn.x === 'number') {
          const sp = gameState.mySpawn;
          activeSession.pendingTeleport = {
            x: unitsToStuds(sp.x),
            y: unitsToStuds(sp.y),
            z: unitsToStuds(sp.z)
          };
          activeSession.physicsEngine?.teleportPlayer(sp);
        }
        if (Array.isArray(gameState.scriptStats)) {
          if (!activeSession.scriptStatsMap) {
            activeSession.scriptStatsMap = new Map();
          }
          Array.from(activeSession.scriptStatsMap.entries()).forEach(([k, v]) => {
            if (v.scope === 'server' || v.peerRole === 'server') {
              activeSession.scriptStatsMap?.delete(k);
            }
          });
          gameState.scriptStats.forEach((s: any) => {
            if (!s || typeof s.id !== 'string' || !s.id) return;
            activeSession.scriptStatsMap!.set(s.id, {
              id: s.id,
              name: String(s.name || 'Script'),
              parentName: String(s.parentName || 'Workspace'),
              runs: Number(s.runs) || 0,
              errors: Number(s.errors) || 0,
              lastRunAt: Number(s.lastRunAt) || Date.now(),
              lastError: s.lastError ? String(s.lastError) : undefined,
              totalExecMs: 0,
              scope: s.scope === 'client' ? 'client' : 'server',
              peerRole: 'server',
              isEmpty: Boolean(s.isEmpty),
              lineCount: typeof s.lineCount === 'number' ? s.lineCount : undefined,
              hasServerSource: Boolean(s.hasServerSource)
            });
          });
        }
        if (gameState.playerStates && typeof gameState.playerStates === 'object' && Object.keys(gameState.playerStates).length > 0) {
          playerStateStore.loadSnapshot(gameState.playerStates);
        } else if (gameState.hostPlayer?.uid) {
          const hp = gameState.hostPlayer;
          playerStateStore.applyPatch({
            uid: hp.uid,
            rev: 1,
            patch: {
              leaderstats: { ...(hp.leaderstats || {}) },
              teamName: hp.teamName ?? null,
              teamColor: hp.teamColor,
              health: hp.health ?? 100,
              maxHealth: hp.maxHealth ?? 100,
              walkSpeed: hp.walkSpeed ?? 16,
              scale: hp.scale ?? 1
            }
          });
        }
      };

      p2p.onInitialPlayers = (playersList, hostUid) => {
        const myP2pUid = p2p.getMyUid();
        playerRegistry.setIdentity(myP2pUid, hostUid || null);
        playersList.forEach((rp) => {
          if (rp && rp.uid && rp.uid !== myP2pUid) {
            const authSt = playerStateStore.getState(rp.uid);
            if (authSt) rp.forceField = Boolean(authSt.forceField);
            dispatchPlayerAdded(rp, false);
          }
        });
      };

      p2p.onPlayerJoin = (rp) => {
        if (!rp || !rp.uid || rp.uid === p2p.getMyUid()) return;
        const graceUntil = Date.now() + 2000;
        respawnGraceUntilRef.current.set(rp.uid, graceUntil);
        p2p.setRespawnGrace(rp.uid, 2000);
        if (computeHostAuthority()) {
          const owned = new Set<string>();
          blocksRef.current.forEach(b => {
            const pLower = (b.parentId || '').toLowerCase();
            if (b.type === 'Tool' && (pLower === 'initialitems' || pLower === 'starterpack')) {
              owned.add(b.id);
            }
          });
          remoteOwnedToolsRef.current.set(rp.uid, owned);
          playerStateStore.ensurePlayer(rp.uid, {
            health: rp.health ?? 100,
            maxHealth: rp.maxHealth ?? 100,
            walkSpeed: rp.walkSpeed ?? 16,
            scale: rp.scale ?? 1,
            forceField: false
          });
          playerStateStore.setForceField(rp.uid, false);
        }
        dispatchPlayerAdded(rp, false);
      };

      p2p.onPlayerLeave = (uid, rp) => {
        dispatchPlayerRemoving(rp || uid);
        if (uid) {
          const pendingBoost = speedBoostRestoreRef.current.get(uid);
          if (pendingBoost) {
            clearTimeout(pendingBoost.timer);
            speedBoostRestoreRef.current.delete(uid);
          }
          const pendingFfTimer = remoteForceFieldTimersRef.current.get(uid);
          if (pendingFfTimer) {
            clearTimeout(pendingFfTimer);
            remoteForceFieldTimersRef.current.delete(uid);
          }
          remoteCoilPrevSpeedRef.current.delete(uid);
          respawnGraceUntilRef.current.delete(uid);
          remoteOwnedToolsRef.current.delete(uid);
          // Clear any seats occupied by this leaving player
          activeSession.wrappedBlocksMap.forEach((ent: any) => {
            if (ent && ent._occupiedUid === uid) {
              ent._occupied = false;
              ent._occupiedUid = null;
              ent._remoteThrottle = 0;
              ent._remoteSteer = 0;
              ent._throttle = 0;
              ent._steer = 0;
              if (computeHostAuthority()) {
                p2pRef.current?.sendNetworkMessage('SEAT_STATE', {
                  seatId: ent._id,
                  occupied: false,
                  occupiedUid: null
                });
              }
            }
          });
          playerStateStore.removePlayer(uid);
          setRemoteLeaderstats(prev => {
            if (!(uid in prev)) return prev;
            const next = { ...prev };
            delete next[uid];
            return next;
          });
          setRemoteTeams(prev => {
            if (!(uid in prev)) return prev;
            const next = { ...prev };
            delete next[uid];
            return next;
          });
        }
      };

      p2p.onPlayerStatePatch = (patch) => {
        playerStateStore.applyPatch(patch);
      };

      p2p.onBlockPatch = (patch) => {
        blockApplierRef.current?.applyIncomingPatch(patch);
        if (patch?.deleted && patch.id) {
          scriptReplicationService.handleScriptRemovedOrDisabled(patch.id, false);
        } else if (patch?.full) {
          scriptReplicationService.handleIncomingBlockChange('add', patch.full, blocksRef.current);
        } else if (patch?.set && patch.id) {
          const updatedBlk = blocksRef.current.find(b => b.id === patch.id);
          if (updatedBlk) {
            scriptReplicationService.handleIncomingBlockChange('update', updatedBlk, blocksRef.current);
          }
        }
      };

      p2p.onBlockXform = (entries) => {
        blockApplierRef.current?.applyIncomingXforms(entries);
      };

      p2p.onScriptSync = (packet, senderUid) => {
        scriptReplicationService.handleIncomingSync(packet, senderUid);
      };

      p2p.onScriptStats = (stats) => {
        if (!Array.isArray(stats)) return;
        if (!activeSession.scriptStatsMap) {
          activeSession.scriptStatsMap = new Map();
        }
        stats.forEach((s: any) => {
          if (!s || typeof s.id !== 'string' || !s.id) return;
          activeSession.scriptStatsMap!.set(s.id, {
            id: s.id,
            name: String(s.name || 'Script'),
            parentName: String(s.parentName || 'Workspace'),
            runs: Number(s.runs) || 0,
            errors: Number(s.errors) || 0,
            lastRunAt: Number(s.lastRunAt) || Date.now(),
            lastError: s.lastError ? String(s.lastError) : undefined,
            totalExecMs: 0,
            scope: s.scope === 'client' ? 'client' : 'server',
            peerRole: 'server',
            isEmpty: Boolean(s.isEmpty),
            lineCount: typeof s.lineCount === 'number' ? s.lineCount : undefined,
            hasServerSource: Boolean(s.hasServerSource)
          });
        });
      };

      p2p.onDevConsoleLog = (entry) => {
        pushDevConsoleLog(
          entry.message,
          entry.type || 'output',
          entry.source || 'server',
          entry.scriptName || ''
        );
      };

    p2p.onNetworkMessage = (senderName, name, data, senderUid) => {
      if (!isMountedRef.current || !activePlayModeRef.current) return;
      const fromHost = !p2p.hostUid || !senderUid || senderUid === p2p.hostUid;
      if (name === 'SEAT_STATE' && data?.seatId) {
        if (fromHost && !computeHostAuthority()) {
          applySeatStateUpdate(String(data.seatId), Boolean(data.occupied), data.occupiedUid ?? null);
        }
        return;
      }
      if (name === 'GUI_SYNC' && data?.op) {
        if (!fromHost) return;
        if (data.targetUid && data.targetUid !== myUid) return;
        if (!computeHostAuthority() && !clientScriptsReadyRef.current) {
          if (!pendingInitialGuiStateRef.current) {
            pendingInitialGuiStateRef.current = { htmlMounts: [], ops: [] };
          }
          if (!pendingInitialGuiStateRef.current.ops) {
            pendingInitialGuiStateRef.current.ops = [];
          }
          pendingInitialGuiStateRef.current.ops.push({ op: data.op, args: data.args || [] });
          return;
        }
        applyGuiSyncMessage(data);
        return;
      }
      const applySoundSyncOp = (opData: any) => {
        const op = opData.op as 'play' | 'stop' | 'pause' | 'stopAll';
        if (op === 'stopAll') {
          clientSyncedAudiosRef.current.forEach((rec) => {
            rec.cancelPlay = true;
            cancelPendingAudio(rec.audio);
            rec.audio.pause();
            try { rec.audio.currentTime = 0; } catch {}
            rec.audio.removeAttribute('src');
          });
          clientSyncedAudiosRef.current.clear();
          activeSession.activeAudioElements?.forEach((entry: any) => {
            cancelPendingAudio(entry.audio);
            entry.audio?.pause();
            try { entry.audio.currentTime = 0; } catch {}
            entry.audio?.removeAttribute('src');
          });
          activeSession.activeAudioElements?.clear();
          return;
        }
        const soundKey = String(opData.soundKey || opData.soundId || 'default');
        if (op === 'stop') {
          const rec = clientSyncedAudiosRef.current.get(soundKey);
          if (rec) {
            rec.cancelPlay = true;
            cancelPendingAudio(rec.audio);
            rec.audio.pause();
            try { rec.audio.currentTime = 0; } catch {}
          }
          return;
        }
        if (op === 'pause') {
          const rec = clientSyncedAudiosRef.current.get(soundKey);
          if (rec) {
            rec.cancelPlay = true;
            cancelPendingAudio(rec.audio);
            rec.audio.pause();
          }
          return;
        }
        if (op === 'play') {
          const rawSoundId = String(opData.soundId || '').trim();
          if (!rawSoundId) return;
          const baseVol = Math.max(0, Math.min(1, Number(opData.volume ?? 1) || 1));
          const pitch = Math.max(0.25, Math.min(4, Number(opData.pitch ?? 1) || 1));
          const looped = Boolean(opData.looped);
          const emitterSize = Math.max(0, Number(opData.emitterSize ?? 0) || 0);
          const parentId = opData.parentId || null;

          let rec = clientSyncedAudiosRef.current.get(soundKey);
          if (!rec) {
            rec = { audio: new Audio(), soundId: '' };
            clientSyncedAudiosRef.current.set(soundKey, rec);
          }
          rec.cancelPlay = false;

          let spatial = 1;
          if (emitterSize > 0 && parentId) {
            const pEnt = activeSession.wrappedBlocksMap?.get(parentId);
            const pRaw = pEnt?._raw || blocksRef.current.find(b => b.id === parentId);
            const lPos = activeSession.localPlayerState?.getPosition?.();
            if (pRaw && lPos) {
              const dx = (lPos.x || 0) - (pRaw.x || 0);
              const dy = (lPos.y || 0) - (pRaw.y || 0);
              const dz = (lPos.z || 0) - (pRaw.z || 0);
              const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
              spatial = dist >= emitterSize ? 0 : Math.max(0, 1 - dist / emitterSize);
            }
          }

          const audio = rec.audio;
          audio.loop = looped;
          audio.playbackRate = pitch;
          audio.volume = Math.max(0, Math.min(1, baseVol * spatial * (activeSession.masterVolume ?? 1)));

          const activeEntry = {
            audio,
            getVolume: () => baseVol * spatial
          };
          activeSession.activeAudioElements?.add(activeEntry);
          audio.onended = () => {
            if (!looped) {
              activeSession.activeAudioElements?.delete(activeEntry);
              if (soundKey.startsWith('s_')) {
                clientSyncedAudiosRef.current.delete(soundKey);
              }
            }
          };

          const syncGen = activeSession.sessionGeneration ?? 0;
          (async () => {
            try {
              if (!audio.src || rec!.soundId !== rawSoundId) {
                const url = await resolveBricklaAsset(rawSoundId);
                if (
                  !url ||
                  !isMountedRef.current ||
                  !activePlayModeRef.current ||
                  activeSession.isRuntimeActive === false ||
                  (activeSession.sessionGeneration ?? 0) !== syncGen ||
                  rec!.cancelPlay ||
                  clientSyncedAudiosRef.current.get(soundKey) !== rec
                ) {
                  return;
                }
                audio.src = url;
                rec!.soundId = rawSoundId;
              }
              if (
                !isMountedRef.current ||
                !activePlayModeRef.current ||
                activeSession.isRuntimeActive === false ||
                (activeSession.sessionGeneration ?? 0) !== syncGen ||
                rec!.cancelPlay ||
                clientSyncedAudiosRef.current.get(soundKey) !== rec
              ) {
                return;
              }
              try { audio.currentTime = 0; } catch {}
              await playAudioWithUnlock(audio);
            } catch {}
          })();
        }
      };
      applySoundSyncRef.current = applySoundSyncOp;

      if (name === 'SOUND_SYNC' && data?.op) {
        if (!fromHost || computeHostAuthority()) return;
        if (!clientScriptsReadyRef.current) {
          if (pendingClientSoundSyncRef.current.length < 100) {
            pendingClientSoundSyncRef.current.push(data);
          }
          return;
        }
        applySoundSyncOp(data);
        return;
      }
      if (name === 'EXPLOSION_FX' && data && fromHost && !computeHostAuthority()) {
        activeSession.spawnExplosionVisual?.(
          { x: Number(data.x) || 0, y: Number(data.y) || 0, z: Number(data.z) || 0 },
          Number(data.radius) || 10
        );
        return;
      }
      if (name === 'SYNC_TEAMS_LIST' && Array.isArray(data?.teams)) {
        if (!fromHost) return;
        syncRemoteTeamsList(data.teams);
      } else if (name === 'SYNC_LIGHTING' && data) {
        if (!fromHost) return;
        syncRemoteLighting(data);
      } else if (name === 'CAMERA_FX' && data && fromHost && !computeHostAuthority()) {
        if (data.op === 'shake') {
          activeSession.cameraState.shakeIntensity = Math.max(0, Number(data.intensity ?? 1) || 1);
          activeSession.cameraState.shakeDuration = Math.max(0.05, Number(data.duration ?? 0.5) || 0.5);
          activeSession.cameraState.shakeElapsed = 0;
        } else if (data.op === 'fov' && Number.isFinite(Number(data.fov))) {
          activeSession.cameraState.fov = Math.max(20, Math.min(120, Number(data.fov)));
          activeSession.onCameraStateChange?.();
        } else if (data.op === 'reset') {
          activeSession.cameraState.type = 'follow';
          activeSession.cameraState.fov = 50;
          activeSession.onCameraStateChange?.();
        }
      } else if (name === 'REMOTE_PLAYER_ACTION' && data) {
        if (!fromHost) return;
        const isTargetMe =
          (data.targetUid && data.targetUid === myUid) ||
          (!data.targetUid && data.targetName && data.targetName.toLowerCase() === myName.toLowerCase());
        if (!isTargetMe) return;

        const act = data.action;
        if (act === 'respawn') {
          activeSession.respawnPlayerCallback?.();
        } else if (act === 'teleport' && data.position) {
          activeSession.teleportPlayerCallback?.(data.position);
        } else if (act === 'travelTo' && data.mapId) {
          handleTravelTo(data.mapId, data.spawnName);
        } else if (act === 'sit') {
          activeSession.localPlayerSitting = data.sitting !== false;
          activeSession.onSitChangeCallbacks?.forEach(cb => cb(Boolean(activeSession.localPlayerSitting)));
        } else if (act === 'giveTool' && data.toolBlock) {
          const tb: Block = { ...data.toolBlock };
          if (!activeSession.playerBackpack) activeSession.playerBackpack = [];
          if (!activeSession.playerBackpack.some(b => b.id === tb.id)) {
            activeSession.playerBackpack.push(tb);
            (activeSession as any)._cachedSessionApi?.wrapEntity?.(tb);
            setBackpack([...activeSession.playerBackpack]);
          }
        } else if (act === 'removeTool' && data.toolId) {
          const tid = String(data.toolId);
          if (activeSession.equippedTool?.id === tid) {
            dispatchToolUnequipped(activeSession.equippedTool);
            setEquippedTool(null);
            setActiveHotbar(0);
          }
          if (activeSession.playerBackpack) {
            activeSession.playerBackpack = activeSession.playerBackpack.filter(b => b.id !== tid);
            setBackpack([...activeSession.playerBackpack]);
          }
        } else if (act === 'clearTools') {
          if (activeSession.equippedTool) {
            dispatchToolUnequipped(activeSession.equippedTool);
            setEquippedTool(null);
          }
          activeSession.playerBackpack = [];
          setBackpack([]);
          setActiveHotbar(0);
        } else if (act === 'knockback' && data.impulse) {
          if (activeSession.physicsEngine?.playerBody) {
            activeSession.physicsEngine.lastPlayerBlastTime = Date.now();
            activeSession.physicsEngine.playerBody.wakeUp();
            const iyRaw = data.impulse.y;
            const iyVal =
              iyRaw !== undefined && iyRaw !== null && Number.isFinite(Number(iyRaw))
                ? Number(iyRaw)
                : 7;
            activeSession.physicsEngine.playerBody.velocity.x += Number(data.impulse.x) || 0;
            activeSession.physicsEngine.playerBody.velocity.y = Math.max(
              activeSession.physicsEngine.playerBody.velocity.y,
              iyVal
            );
            activeSession.physicsEngine.playerBody.velocity.z += Number(data.impulse.z) || 0;
          }
        } else if (act === 'kick') {
          if (document.pointerLockElement) {
            try { document.exitPointerLock(); } catch {}
          }
          p2pRef.current?.destroy();
          setGameError({
            type: 'kicked',
            isFatal: true,
            message:
              data.reason ||
              (language === 'pt'
                ? 'Você foi expulso deste servidor.'
                : 'You were kicked from this experience.')
          });
        }
      } else if (name === 'FRIEND_REQUEST_IN_GAME' && data?.targetName === (profile?.displayName || '')) {
        const senderRp = remotePlayersRef.current.find(
          p => p.uid === senderUid || p.uid === data?.senderUid || p.displayName === senderName
        );
        const resolvedSenderUid = senderUid || data?.senderUid || senderRp?.uid || '';
        if (resolvedSenderUid) {
          setSessionIncomingRequests(prev => (prev.includes(resolvedSenderUid) ? prev : [...prev, resolvedSenderUid]));
        }
        const senderAvatar = data?.senderAvatar || senderRp?.avatar || DEFAULT_GUEST_AVATAR;
        pushInGameNotification({
          title: language === 'pt' ? 'Pedido de Amizade' : 'Friend Request',
          text: language === 'pt' ? `De ${senderName}` : `From ${senderName}`,
          avatar: senderAvatar,
          duration: 8,
          onClick: () => {
            setFriendPopupRequest({
              fromUid: resolvedSenderUid,
              fromName: senderName,
              fromAvatar: senderAvatar
            });
          }
        });
      } else if (name === 'FRIEND_ACCEPT_IN_GAME' && data?.targetName === (profile?.displayName || '')) {
        const senderRp = remotePlayersRef.current.find(
          p => p.uid === senderUid || p.uid === data?.senderUid || p.displayName === senderName
        );
        const resolvedSenderUid = senderUid || data?.senderUid || senderRp?.uid || '';
        if (resolvedSenderUid) {
          setSessionFriends(prev => (prev.includes(resolvedSenderUid) ? prev : [...prev, resolvedSenderUid]));
          setSessionOutgoingRequests(prev => prev.filter(id => id !== resolvedSenderUid));
          setSessionIncomingRequests(prev => prev.filter(id => id !== resolvedSenderUid));
        }
        const senderAvatar = data?.senderAvatar || senderRp?.avatar || DEFAULT_GUEST_AVATAR;
        pushInGameNotification({
          title: language === 'pt' ? 'Vocês são Amigos' : 'You are Friends',
          text: language === 'pt' ? `Com ${senderName}!` : `With ${senderName}!`,
          avatar: senderAvatar,
          duration: 5
        });
      }
      if (!computeHostAuthority() && !clientScriptsReadyRef.current) {
        if (pendingClientNetMsgsRef.current.length < 200) {
          pendingClientNetMsgsRef.current.push({ senderName, name, data, senderUid });
        }
        return;
      }
      dispatchNetworkMessage(senderName, name, data, senderUid);
    };

    p2p.onClientCommand = (senderUid, cmd, payload) => {
      if (!computeHostAuthority() || !p2pRef.current) return;

      const remoteState = p2pRef.current.remotePlayers.get(senderUid);
      if (!remoteState) return;
      const senderPlayerProxy = playerRegistry.get(senderUid) || createRemotePlayerProxy(remoteState);

      const allowRate = (key: string, minIntervalMs: number): boolean => {
        const now = Date.now();
        const prev = clientCmdRateRef.current.get(key) || 0;
        if (now - prev < minIntervalMs) return false;
        clientCmdRateRef.current.set(key, now);
        return true;
      };

      const ensureRemoteOwnedSet = (): Set<string> => {
        let owned = remoteOwnedToolsRef.current.get(senderUid);
        if (!owned) {
          owned = new Set<string>();
          blocksRef.current.forEach(b => {
            const pLower = (b.parentId || '').toLowerCase();
            if (b.type === 'Tool' && (pLower === 'initialitems' || pLower === 'starterpack')) {
              owned!.add(b.id);
            }
          });
          remoteOwnedToolsRef.current.set(senderUid, owned);
        }
        return owned;
      };

      const findToolBlock = (toolId: string): Block | undefined => {
        if (typeof toolId !== 'string' || !toolId) return undefined;
        const wrapped = activeSession.wrappedBlocksMap.get(toolId);
        if (wrapped && wrapped._raw && wrapped._raw.type === 'Tool') return wrapped._raw;
        const remoteBp = activeSession.remoteBackpacks?.get(senderUid);
        if (remoteBp) {
          const rMatch = remoteBp.find(b => b.id === toolId && b.type === 'Tool');
          if (rMatch) return rMatch;
        }
        const worldMatch = blocksRef.current.find(b => b.id === toolId && b.type === 'Tool');
        if (worldMatch) return worldMatch;
        if (activeSession.playerBackpack) {
          const bpMatch = activeSession.playerBackpack.find(b => b.id === toolId && b.type === 'Tool');
          if (bpMatch) return bpMatch;
        }
        const mapMatch = (game.mapData || []).find(b => b.id === toolId && b.type === 'Tool');
        if (mapMatch) return mapMatch;
        if (remoteState.equippedTool && remoteState.equippedTool.id === toolId && remoteState.equippedTool.type === 'Tool') {
          return remoteState.equippedTool;
        }
        return undefined;
      };

      const getRawBlock = (blockId: any): Block | undefined => {
        if (typeof blockId !== 'string' || !blockId) return undefined;
        const wrapped = activeSession.wrappedBlocksMap.get(blockId);
        if (wrapped && !wrapped._isDestroyed && wrapped._raw) return wrapped._raw;
        return blocksRef.current.find(b => b.id === blockId);
      };

      const isWithinInteractionDistance = (
        blk: Block,
        maxStuds: number,
        hitPoint?: { x: number; y: number; z: number } | null
      ): boolean => {
        const maxUnits = studsToUnits(maxStuds);
        const checkSingle = (targetBlk: Block): boolean => {
          const physBody = activeSession.physicsEngine?.bodies?.get(targetBlk.id);
          const bx = physBody ? physBody.position.x : studsToUnits(targetBlk.x || 0);
          const by = physBody ? physBody.position.y : studsToUnits(targetBlk.y || 0);
          const bz = physBody ? physBody.position.z : studsToUnits(targetBlk.z || 0);
          const sc = targetBlk.scale || [1, 1, 1];
          const halfDiag = 0.5 * Math.hypot(studsToUnits(sc[0] || 1), studsToUnits(sc[1] || 1), studsToUnits(sc[2] || 1));
          const dist = Math.hypot(remoteState.x - bx, remoteState.y - by, remoteState.z - bz);
          return dist <= halfDiag + maxUnits;
        };
        const blkAny = blk as any;
        if ((blkAny.className === 'ClickDetector' || String(blk.shape || '').toLowerCase() === 'clickdetector') && blk.parentId) {
          const parentPart = getRawBlock(blk.parentId);
          if (parentPart && isWithinInteractionDistance(parentPart, maxStuds, hitPoint)) return true;
        }
        if (checkSingle(blk)) return true;
        if (blk.type === 'Model' || blk.type === 'Folder') {
          const queue: string[] = [blk.id];
          const visited = new Set<string>();
          let checked = 0;
          while (queue.length > 0 && checked < 200) {
            const curPid = queue.shift()!;
            if (visited.has(curPid)) continue;
            visited.add(curPid);
            for (let i = 0; i < blocksRef.current.length && checked < 200; i++) {
              const c = blocksRef.current[i];
              if (c.parentId !== curPid) continue;
              checked++;
              if (c.type === 'Model' || c.type === 'Folder') {
                queue.push(c.id);
              } else if (c.type !== 'Script' && c.type !== 'Sound' && checkSingle(c)) {
                return true;
              }
            }
          }
          if (hitPoint) {
            const distHit = Math.hypot(
              remoteState.x - studsToUnits(hitPoint.x),
              remoteState.y - studsToUnits(hitPoint.y),
              remoteState.z - studsToUnits(hitPoint.z)
            );
            if (distHit <= maxUnits) return true;
          }
        }
        return false;
      };

      const isAuthorizedToEquipTool = (toolBlock: Block): boolean => {
        const owned = ensureRemoteOwnedSet();
        if (owned.has(toolBlock.id) || remoteState.equippedTool?.id === toolBlock.id) {
          return true;
        }
        const pLower = (toolBlock.parentId || '').toLowerCase();
        if (pLower === 'initialitems' || pLower === 'starterpack') {
          owned.add(toolBlock.id);
          return true;
        }
        // Allow equipping world Tool pickups within reach
        if (blocksRef.current.some(b => b.id === toolBlock.id && !isLocalOnlyBlock(b)) && isWithinInteractionDistance(toolBlock, 18)) {
          owned.add(toolBlock.id);
          return true;
        }
        return false;
      };

      const sanitizeVec3 = (v: any): { x: number; y: number; z: number } | null => {
        if (!v || typeof v !== 'object') return null;
        const x = Number(v.x);
        const y = Number(v.y);
        const z = Number(v.z);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
        if (Math.abs(x) > 100000 || Math.abs(y) > 100000 || Math.abs(z) > 100000) return null;
        return { x, y, z };
      };

      if (cmd === 'ENTITY_CLICK' || cmd === 'ENTITY_MOUSEDOWN' || cmd === 'ENTITY_MOUSEUP') {
        const blk = getRawBlock(payload?.blockId);
        if (!blk || isLocalOnlyBlock(blk)) return;
        if (!allowRate(`${senderUid}:${cmd}`, 40)) return;
        const safeHitPt = sanitizeVec3(payload?.hitPoint) || undefined;
        let maxCdDist = 0;
        let curLookup: Block | undefined = blk;
        for (let depth = 0; curLookup && depth < 5; depth++) {
          const curId = curLookup.id;
          blocksRef.current.forEach(c => {
            const cAny = c as any;
            if (
              c.parentId === curId &&
              (cAny.className === 'ClickDetector' || String(c.shape || '').toLowerCase() === 'clickdetector') &&
              cAny.enabled !== false
            ) {
              const d = Number(cAny.maxActivationDistance ?? 32);
              if (d > maxCdDist) maxCdDist = d;
            }
          });
          curLookup = curLookup.parentId ? getRawBlock(curLookup.parentId) : undefined;
        }
        const effectiveReach = Math.max(64, Number((blk as any).interactRadius || 0), maxCdDist) + 16;
        if (!isWithinInteractionDistance(blk, effectiveReach, safeHitPt)) return;
        const safeBtn = Math.max(0, Math.min(4, Number(payload?.button ?? 0) || 0));

        if (cmd === 'ENTITY_CLICK') {
          dispatchEntityClick(blk.id, safeHitPt, safeBtn, senderPlayerProxy);
        } else if (cmd === 'ENTITY_MOUSEDOWN') {
          dispatchEntityMouseDown(blk.id, safeHitPt, safeBtn, senderPlayerProxy);
        } else {
          dispatchEntityMouseUp(blk.id, safeHitPt, safeBtn, senderPlayerProxy);
        }
      } else if (cmd === 'ENTITY_INTERACT') {
        const blk = getRawBlock(payload?.blockId);
        if (!blk || isLocalOnlyBlock(blk)) return;
        if (!allowRate(`${senderUid}:INTERACT:${blk.id}`, 150)) return;
        const reach = Math.max(8, Number((blk as any).interactRadius || 0) || 12) + 8;
        if (!isWithinInteractionDistance(blk, reach)) return;
        dispatchEntityInteract(blk.id, senderPlayerProxy);
      } else if (cmd === 'ENTITY_TOUCHED') {
        const blk = getRawBlock(payload?.blockId);
        if (!blk || isLocalOnlyBlock(blk)) return;
        if (blk.parentId === 'InitialItems' || blk.parentId === 'GuiScripts' || blk.parentId === 'InitialScripts') return;
        if (!allowRate(`${senderUid}:TOUCH:${blk.id}`, 40)) return;
        if (!isWithinInteractionDistance(blk, 64)) return;
        dispatchEntityTouched(blk.id, senderPlayerProxy);
      } else if (cmd === 'BLOCK_ACTION') {
        const blk = getRawBlock(payload?.blockId);
        if (!blk || isLocalOnlyBlock(blk)) return;
        const action = blk.action;
        if (!action || action === 'none') return;

        if (action === 'teleport') {
          if (!allowRate(`${senderUid}:BLK_TP:${blk.id}`, 400)) return;
          if (!isWithinInteractionDistance(blk, 18)) return;
          const tp = blk.teleportTarget;
          const targetPos =
            Array.isArray(tp) && tp.length >= 3
              ? { x: studsToUnits(tp[0]), y: studsToUnits(tp[1]), z: studsToUnits(tp[2]) }
              : undefined;
          p2pRef.current.expectTeleport(senderUid, targetPos, 1000);
          return;
        }

        if (!allowRate(`${senderUid}:BLK_ACT:${blk.id}`, 750)) return;
        if (!isWithinInteractionDistance(blk, 18)) return;

        const now = Date.now();
        const isHarmful = action === 'kill' || action === 'lava' || action === 'damage';
        const graceUntil = Math.max(
          respawnGraceUntilRef.current.get(senderUid) || 0,
          p2pRef.current.getRespawnGraceUntil(senderUid)
        );
        const hasForceField = Boolean(activeSession.isPlayerForceFielded?.(senderUid));
        if (isHarmful && (now < graceUntil || hasForceField || blk.shape === 'spawn' || blk.shape === 'checkpoint')) {
          return;
        }

        const st = playerStateStore.ensurePlayer(senderUid);
        if (action === 'kill') {
          playerStateStore.setHealth(senderUid, 0);
        } else if (action === 'lava' || action === 'damage') {
          const dmg = Number(blk.damageAmount) || 20;
          playerStateStore.setHealth(senderUid, Math.max(0, st.health - dmg));
        } else if (action === 'heal') {
          const healAmt = Number(blk.healAmount) || 20;
          const maxH = st.maxHealth ?? 100;
          playerStateStore.setHealth(senderUid, Math.min(maxH, st.health + healAmt));
        } else if (action === 'speed_boost') {
          const existingBoost = speedBoostRestoreRef.current.get(senderUid);
          const prevSpeed = existingBoost ? existingBoost.prevSpeed : (st.walkSpeed ?? 16);
          if (existingBoost) clearTimeout(existingBoost.timer);
          const speedAmt = Math.max(0, Math.min(100, Number(blk.speedAmount) || 40));
          playerStateStore.setWalkSpeed(senderUid, speedAmt);
          const timer = setTimeout(() => {
            speedBoostRestoreRef.current.delete(senderUid);
            if (playerStateStore.getState(senderUid)) {
              playerStateStore.setWalkSpeed(senderUid, prevSpeed);
            }
          }, 3000);
          speedBoostRestoreRef.current.set(senderUid, { timer, prevSpeed });
        }
      } else if (cmd === 'PLAYER_RESPAWNED') {
        const st = playerStateStore.ensurePlayer(senderUid);
        if (!allowRate(`${senderUid}:RESPAWNED`, st.health <= 0 ? 100 : 400)) return;
        const px = Number(payload?.x);
        const py = Number(payload?.y);
        const pz = Number(payload?.z);
        let validPos = isFinite(px) && isFinite(py) && isFinite(pz) ? { x: px, y: py, z: pz } : undefined;
        // Validate claimed respawn coordinates against all legitimate spawn/checkpoint blocks (or default origin)
        if (validPos) {
          const spawns = blocksRef.current.filter(b => {
            if (b.shape === 'spawn' || b.shape === 'checkpoint') return true;
            const n = (b.name || '').toLowerCase();
            if (n.includes('checkpoint') || n.includes('spawn') || /\bcp\b/.test(n)) return true;
            const tags = (b as any).tags;
            return Array.isArray(tags) && (tags.includes('spawn') || tags.includes('checkpoint'));
          });
          const nearValidSpawn =
            spawns.length > 0
              ? spawns.some(s => Math.hypot(validPos!.x - studsToUnits(s.x || 0), validPos!.z - studsToUnits(s.z || 0)) <= 20)
              : Math.hypot(validPos.x, validPos.z) <= 20;
          if (!nearValidSpawn) {
            validPos = undefined;
          }
        }
        // Only grant full respawn heal/teleport when dead or landing near a valid spawn
        if (st.health <= 0 || validPos) {
          const graceUntil = Date.now() + 2000;
          respawnGraceUntilRef.current.set(senderUid, graceUntil);
          p2pRef.current.setRespawnGrace(senderUid, 2000);
          p2pRef.current.expectTeleport(senderUid, validPos, 1000);
          if (st.health <= 0) {
            playerStateStore.setHealth(senderUid, st.maxHealth ?? 100);
          }
        }
      } else if (cmd === 'TOOL_EQUIPPED') {
        if (!allowRate(`${senderUid}:TOOL_EQ`, 75)) return;
        const toolBlock = findToolBlock(payload?.toolId);
        if (!toolBlock || !isAuthorizedToEquipTool(toolBlock)) return;
        const rp = p2pRef.current.remotePlayers.get(senderUid);
        if (rp) {
          p2pRef.current.remotePlayers.set(senderUid, { ...rp, equippedTool: toolBlock, equippedToolVisual: toolBlock });
          p2pRef.current.onRemotePlayersChange?.(new Map(p2pRef.current.remotePlayers));
        }
        const eqPreset = (toolBlock as any).toolPreset || (toolBlock as any).preset;
        const eqNameLower = (toolBlock.name || '').toLowerCase();
        if ((eqPreset === 'coil' || eqNameLower.includes('coil')) && !eqNameLower.includes('gravity') && !eqNameLower.includes('jump')) {
          const st = playerStateStore.ensurePlayer(senderUid);
          if (!remoteCoilPrevSpeedRef.current.has(senderUid)) {
            remoteCoilPrevSpeedRef.current.set(senderUid, st.walkSpeed ?? 16);
          }
          playerStateStore.setWalkSpeed(senderUid, 30);
          const curRp = p2pRef.current.remotePlayers.get(senderUid);
          if (curRp) curRp.walkSpeed = 30;
        }
        dispatchToolEquipped(toolBlock, senderPlayerProxy);
      } else if (cmd === 'TOOL_UNEQUIPPED') {
        const toolBlock = findToolBlock(payload?.toolId) || remoteState.equippedTool || undefined;
        const rp = p2pRef.current.remotePlayers.get(senderUid);
        if (rp) {
          p2pRef.current.remotePlayers.set(senderUid, { ...rp, equippedTool: null, equippedToolVisual: null });
          p2pRef.current.onRemotePlayersChange?.(new Map(p2pRef.current.remotePlayers));
        }
        if (toolBlock) {
          const uqPreset = (toolBlock as any).toolPreset || (toolBlock as any).preset;
          const uqNameLower = (toolBlock.name || '').toLowerCase();
          if ((uqPreset === 'coil' || uqNameLower.includes('coil')) && remoteCoilPrevSpeedRef.current.has(senderUid)) {
            const restored = remoteCoilPrevSpeedRef.current.get(senderUid) ?? 16;
            remoteCoilPrevSpeedRef.current.delete(senderUid);
            playerStateStore.setWalkSpeed(senderUid, restored);
            const curRp = p2pRef.current.remotePlayers.get(senderUid);
            if (curRp) curRp.walkSpeed = restored;
          }
          dispatchToolUnequipped(toolBlock, senderPlayerProxy);
        }
      } else if (cmd === 'TOOL_ACTIVATED') {
        if (!allowRate(`${senderUid}:TOOL_ACT`, 75)) return;
        const toolBlock = findToolBlock(payload?.toolId);
        if (!toolBlock) return;
        const owned = ensureRemoteOwnedSet();
        if (remoteState.equippedTool?.id !== toolBlock.id && !owned.has(toolBlock.id)) return;
        const safeHitPt = sanitizeVec3(payload?.hitPoint);
        const safeAimDir = sanitizeVec3(payload?.aimDirection);
        const resolveHitEntity = (idArg: unknown): any => {
          if (typeof idArg !== 'string' || !idArg || idArg === 'PlayerLocal') return null;
          const blkEnt = activeSession.wrappedBlocksMap.get(idArg);
          if (blkEnt) return blkEnt;
          if (idArg === senderUid) return null;
          const candidates: any[] = [];
          if (activeSession.localPlayerInstance) candidates.push(activeSession.localPlayerInstance);
          playerRegistry.getAll().forEach(p => { if (p && !candidates.includes(p)) candidates.push(p); });
          p2pRef.current?.remotePlayers.forEach(rp => {
            const proxy = playerRegistry.get(rp.uid) || createRemotePlayerProxy(rp);
            if (proxy && !candidates.includes(proxy)) candidates.push(proxy);
          });
          for (const plr of candidates) {
            if (!plr) continue;
            const pUid = plr.uid || plr._remoteUid || plr._uid;
            if (pUid && pUid === senderUid) continue;
            const ch = plr.Character || plr.character;
            if (plr._id === idArg || pUid === idArg) return ch || plr;
            if (ch) {
              if (ch._id === idArg) return ch;
              if (ch.head?._id === idArg) return ch.head;
              if (ch.torso?._id === idArg) return ch.torso;
              if (ch.humanoidRootPart?._id === idArg) return ch.humanoidRootPart;
              if (ch.humanoid?._id === idArg) return ch.humanoid;
            }
          }
          return null;
        };
        const hitEnt = resolveHitEntity(payload?.hitEntityId);
        dispatchToolActivated(toolBlock, safeHitPt, hitEnt, senderPlayerProxy, safeAimDir);
      } else if (cmd === 'TOOL_DEACTIVATED') {
        const toolBlock = findToolBlock(payload?.toolId);
        if (toolBlock && (remoteState.equippedTool?.id === toolBlock.id || ensureRemoteOwnedSet().has(toolBlock.id))) {
          dispatchToolDeactivated(toolBlock, senderPlayerProxy);
        }
      } else if (cmd === 'TOOL_DROP') {
        if (!allowRate(`${senderUid}:TOOL_DROP`, 250)) return;
        const toolBlock = findToolBlock(payload?.toolId);
        const owned = ensureRemoteOwnedSet();
        if (
          toolBlock &&
          (toolBlock as any).canBeDropped !== false &&
          (remoteState.equippedTool?.id === toolBlock.id || owned.has(toolBlock.id))
        ) {
          owned.delete(toolBlock.id);
          const rp = p2pRef.current.remotePlayers.get(senderUid);
          if (rp) {
            p2pRef.current.remotePlayers.set(senderUid, { ...rp, equippedTool: null, equippedToolVisual: null });
            p2pRef.current.onRemotePlayersChange?.(new Map(p2pRef.current.remotePlayers));
          }
          const drPreset = (toolBlock as any).toolPreset || (toolBlock as any).preset;
          const drNameLower = (toolBlock.name || '').toLowerCase();
          if ((drPreset === 'coil' || drNameLower.includes('coil')) && remoteCoilPrevSpeedRef.current.has(senderUid)) {
            const restored = remoteCoilPrevSpeedRef.current.get(senderUid) ?? 16;
            remoteCoilPrevSpeedRef.current.delete(senderUid);
            playerStateStore.setWalkSpeed(senderUid, restored);
            const curRp = p2pRef.current.remotePlayers.get(senderUid);
            if (curRp) curRp.walkSpeed = restored;
          }
          dispatchDropTool(toolBlock, senderPlayerProxy);
          // RemotePlayerState x/y/z are in world units; Blocks live in studs
          const dropX = unitsToStuds(remoteState.x);
          const dropY = Math.max(1, unitsToStuds(remoteState.y));
          const dropZ = unitsToStuds(remoteState.z) - 2;
          const droppedBlock: Block = {
            ...toolBlock,
            id: 'dropped_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            parentId: undefined,
            localOnly: undefined,
            isVirtual: undefined,
            x: dropX,
            y: dropY,
            z: dropZ,
            pinned: false,
            anchored: false,
            solid: true,
            locked: false
          };
          blockApplierRef.current?.applyLocalMutation('add', droppedBlock);
        }
      } else if (cmd === 'SEAT_SIT') {
        if (!allowRate(`${senderUid}:SEAT_SIT`, 150)) return;
        const blk = getRawBlock(payload?.seatId);
        if (!blk || isLocalOnlyBlock(blk)) return;
        if (!isWithinInteractionDistance(blk, 18)) return;
        const seatEnt = activeSession.wrappedBlocksMap.get(blk.id);
        if (!seatEnt || seatEnt._isDestroyed) return;
        if (seatEnt._occupied && seatEnt._occupiedUid && seatEnt._occupiedUid !== senderUid) {
          p2pRef.current.sendNetworkMessageToUid(senderUid, 'SEAT_STATE', {
            seatId: seatEnt._id,
            occupied: true,
            occupiedUid: seatEnt._occupiedUid
          });
          return;
        }
        // Clear any prior seat occupied by this player
        activeSession.wrappedBlocksMap.forEach((ent: any) => {
          if (ent && ent !== seatEnt && ent._occupiedUid === senderUid) {
            ent._occupied = false;
            ent._occupiedUid = null;
            ent._remoteThrottle = 0;
            ent._remoteSteer = 0;
            p2pRef.current?.sendNetworkMessage('SEAT_STATE', {
              seatId: ent._id,
              occupied: false,
              occupiedUid: null
            });
          }
        });
        seatEnt._occupied = true;
        seatEnt._occupiedUid = senderUid;
        p2pRef.current.sendNetworkMessage('SEAT_STATE', {
          seatId: seatEnt._id,
          occupied: true,
          occupiedUid: senderUid
        });
        seatEnt._fireEvent?.('seated', senderPlayerProxy);
      } else if (cmd === 'SEAT_LEAVE') {
        const seatId = typeof payload?.seatId === 'string' ? payload.seatId : '';
        if (seatId) {
          const seatEnt = activeSession.wrappedBlocksMap.get(seatId);
          if (seatEnt && seatEnt._occupiedUid === senderUid) {
            seatEnt._occupied = false;
            seatEnt._occupiedUid = null;
            seatEnt._remoteThrottle = 0;
            seatEnt._remoteSteer = 0;
            p2pRef.current.sendNetworkMessage('SEAT_STATE', {
              seatId: seatEnt._id,
              occupied: false,
              occupiedUid: null
            });
            seatEnt._fireEvent?.('dismounted', senderPlayerProxy);
          }
        }
      } else if (cmd === 'VEHICLE_INPUT') {
        if (!allowRate(`${senderUid}:VEH_IN`, 25)) return;
        const seatEnt = typeof payload?.seatId === 'string' ? activeSession.wrappedBlocksMap.get(payload.seatId) : null;
        if (seatEnt && !seatEnt._isDestroyed && seatEnt._occupiedUid === senderUid) {
          seatEnt._remoteThrottle = Math.max(-1, Math.min(1, Number(payload?.throttle ?? 0) || 0));
          seatEnt._remoteSteer = Math.max(-1, Math.min(1, Number(payload?.steer ?? 0) || 0));
        }
      }
    };

    p2p.onPhysicsSync = (states) => {
      if (activeSession.physicsEngine) {
        activeSession.physicsEngine.applyRemotePhysicsSync(states);
      }
    };

    p2p.onPhysicsImpulse = (blockId, impulse) => {
      if (!computeHostAuthority()) return;
      if (activeSession.physicsEngine) {
        activeSession.physicsEngine.applyImpulse(blockId, impulse, undefined, true);
      }
    };

    p2p.onRemotePlayersChange = (map) => {
      setRemotePlayers(Array.from(map.values()));
    };

    p2p.onBlockUpdate = (action, b) => {
      blockApplierRef.current?.applyIncoming(action, b);
      scriptReplicationService.handleIncomingBlockChange(action, b, blocksRef.current);
    };

    p2p.onChatMessage = (sender, text, senderUid, extra) => {
      const msgTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const isSys = Boolean(extra?.isSystem || sender === 'Sistema' || sender === 'System');
      setChatLog(prev => [...prev.slice(-99), {
        sender,
        text,
        time: msgTime,
        isSystem: isSys,
        color: extra?.color,
        senderColor: isSys ? '#ffcc00' : undefined
      }]);

      if (senderUid) {
        const now = Date.now();
        setChatBubbles(prev => {
          const bubbles = prev[senderUid] || [];
          // Keep only the last 2 bubbles to prevent stacking/growth issues
          const newBubbles = [...bubbles, { text, timestamp: now }].slice(-2);
          return {
            ...prev,
            [senderUid]: newBubbles
          };
        });
        setTimeout(() => {
          setChatBubbles(prev => {
            const bubbles = prev[senderUid] || [];
            return {
              ...prev,
              [senderUid]: bubbles.filter(b => b.timestamp !== now)
            };
          });
        }, 5000);
      }

      dispatchChatMessage(sender, text, senderUid, { isSystem: isSys, color: extra?.color, time: msgTime });
    };

    p2p.onHostMigrated = (_newPeerId, isMeHostNow) => {
      console.log('[P2P GameCanvas] Host migrated. Is me host now:', isMeHostNow);
      const isAuthNow = computeHostAuthority();
      activeSession.isHostAuthority = isAuthNow;
      playerRegistry.setIdentity(p2p.getMyUid(), isMeHostNow ? p2p.getMyUid() : (p2p.hostUid || null));

      pushInGameNotification({
        title: language === 'pt' ? 'Migração de Anfitrião' : 'Host Migration',
        text: isMeHostNow
          ? (language === 'pt'
              ? 'Você agora é o anfitrião. Scripts do servidor foram reiniciados.'
              : 'You are now the host. Server scripts have restarted.')
          : (language === 'pt'
              ? 'Conectado ao novo anfitrião da partida.'
              : 'Connected to the new match host.'),
        duration: 5
      });

      if (isMeHostNow) {
        activeSession.physicsEngine?.setIsHost(true);
        // Restore any stripped server script sources from the static map definition
        const mapSourceById = new Map<string, string>();
        (game.mapData || []).forEach(mb => {
          if (mb.source) mapSourceById.set(mb.id, mb.source);
        });
        blocksRef.current = blocksRef.current.map(b => {
          if (!b.source && mapSourceById.has(b.id)) {
            return { ...b, source: mapSourceById.get(b.id) };
          }
          return b;
        });

        const applyMigratedBlockUpdate = (action: 'add' | 'update' | 'delete', updated: Block) => {
          blockApplierRef.current?.applyLocalMutation(action, updated);
        };

        // Reconcile PlayerStateStore, PlayerRegistry & tool ownership before server scripts boot, then broadcast full snapshot
        playerStateStore.ensurePlayer(p2p.getMyUid(), {
          leaderstats: { ...(activeSession.leaderstats || {}) },
          teamName: activeSession.localPlayerTeam?.name ?? null,
          teamColor: activeSession.localPlayerTeam?.color,
          health: activeSession.localPlayerHealth ?? 100,
          maxHealth: activeSession.localPlayerMaxHealth ?? 100,
          walkSpeed: walkSpeedRef.current,
          scale: activeSession.localPlayerScale ?? 1
        });
        const starterToolIds = blocksRef.current
          .filter(b => {
            const pLower = (b.parentId || '').toLowerCase();
            return b.type === 'Tool' && (pLower === 'initialitems' || pLower === 'starterpack');
          })
          .map(b => b.id);
        p2p.remotePlayers.forEach((rp) => {
          playerStateStore.ensurePlayer(rp.uid, {
            leaderstats: rp.leaderstats,
            teamName: rp.teamName ?? null,
            teamColor: rp.teamColor,
            health: rp.health,
            maxHealth: rp.maxHealth,
            walkSpeed: rp.walkSpeed,
            scale: rp.scale
          });
          playerRegistry.upsertRemote(rp, createRemotePlayerProxy);
          const owned = new Set<string>(starterToolIds);
          if (rp.equippedTool?.id) owned.add(rp.equippedTool.id);
          remoteOwnedToolsRef.current.set(rp.uid, owned);
        });
        playerStateStore.emitFullSnapshotPatches();

        const migratedPlayerApi = {
          getHealth: () => playerStateStore.getState(p2p.getMyUid())?.health ?? (activeSession.localPlayerHealth ?? 100),
          setHealth: (h: number) => {
            playerStateStore.setHealth(p2p.getMyUid(), h);
          },
          getWalkSpeed: () => playerStateStore.getState(p2p.getMyUid())?.walkSpeed ?? walkSpeedRef.current,
          setWalkSpeed: (s: number) => {
            playerStateStore.setWalkSpeed(p2p.getMyUid(), s);
          }
        };

        activeSession.runTouchScript = (scriptBlock: Block, targetPlayer: any) => {
          if (!scriptBlock?.source) return;
          const prevPlayer = activeSession._currentExecutingPlayer;
          activeSession._currentExecutingPlayer = targetPlayer || activeSession.localPlayerInstance;
          try {
            runLuaScript(
              scriptBlock.source,
              blocksRef.current,
              applyMigratedBlockUpdate,
              () => {},
              resolvedDisplayName,
              migratedPlayerApi,
              scriptBlock,
              'touch'
            );
          } catch (e) {
            console.error("Touch script error after host migration:", e);
          } finally {
            activeSession._currentExecutingPlayer = prevPlayer;
          }
        };

        // Note: On P2P host migration, replicated world blocks & playerStateStore are preserved,
        // while ephemeral runtime state from the previous host (timers/closures/active tweens/movers)
        // cannot be serialized across peers. Startup server scripts re-run guarded by _migratingStartup
        // and initializedBlockScripts to prevent duplicating previously spawned entities.
        const currentBlocks = blocksRef.current;
        const globalScripts = currentBlocks.filter(b => b.type === 'Script' || Boolean(b.source));
        activeSession._migratingStartup = true;
        try {
          globalScripts.forEach(scriptBlock => {
            if (scriptBlock.source) {
              if (!shouldRunScriptOnStartup(scriptBlock, currentBlocks, scriptBlock.source)) {
                return;
              }
              const parentPart = scriptBlock.type === 'Script'
                ? (currentBlocks.find(b => b.id === scriptBlock.parentId) || scriptBlock)
                : scriptBlock;
              const { scope } = classifyScriptExecution(scriptBlock, currentBlocks, scriptBlock.source);
              if (scope === 'server') {
                if (!activeSession.initializedBlockScripts) activeSession.initializedBlockScripts = new Set();
                const scriptInitKey = `script:${scriptBlock.id}`;
                if (activeSession.initializedBlockScripts.has(scriptInitKey)) return;
                activeSession.initializedBlockScripts.add(scriptInitKey);
                if (parentPart?.id) activeSession.initializedBlockScripts.add(`part:${parentPart.id}`);
                runLuaScript(
                  scriptBlock.source,
                  currentBlocks,
                  applyMigratedBlockUpdate,
                  () => {},
                  resolvedDisplayName,
                  migratedPlayerApi,
                  scriptBlock,
                  'none'
                );
              }
            }
          });
        } finally {
          activeSession._migratingStartup = false;
        }
        scriptReplicationService.onHostMigrated(true, blocksRef.current);
      }
    };

    p2p.onSessionConflict = (reason) => {
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch {}
      }
      setGameError({
        type: 'disconnected',
        isFatal: true,
        message:
          reason ||
          (language === 'pt'
            ? 'Esta conta entrou nesta experiência a partir de outro dispositivo. (Código: 273)'
            : 'This account launched the experience from another device. (Error Code: 273)')
      });
    };

    p2p.onDisconnected = (reason) => {
      console.warn('[P2P GameCanvas] Disconnected:', reason);
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
      setGameError({
        type: 'disconnected',
        isFatal: true,
        message: language === 'pt'
          ? 'Você perdeu a conexão com o jogo'
          : 'You have lost the connection to the game'
      });
    };

    p2p.onKicked = (reason) => {
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
      setGameError({
        type: 'kicked',
        isFatal: true,
        message:
          reason ||
          (language === 'pt'
            ? 'Você foi expulso deste servidor.'
            : 'You were kicked from this experience.')
      });
    };

    p2p.onConnectionError = (reason, code) => {
      console.warn('[P2P GameCanvas] Connection error:', code || reason);
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
      if (code === 'server_full' || reason === 'server_full') {
        setGameError({
          type: 'server_full',
          isFatal: true,
          message: language === 'pt'
            ? 'Não é possível entrar neste servidor: O servidor está lotado.'
            : 'Cannot join this server: Server is full.'
        });
        return;
      }
      if (code === 'ice_nat_failure') {
        setGameError({
          type: 'server_unreachable',
          isFatal: true,
          message: language === 'pt'
            ? 'Falha de NAT/ICE ao conectar ao anfitrião. Tente novamente ou use outra rede.'
            : 'NAT/ICE connection failure reaching host. Please retry or check your network.'
        });
        return;
      }
      if (code === 'network' || code === 'server-error' || code === 'socket-error') {
        const detail = reason && reason !== code ? ` (${reason})` : '';
        setGameError({
          type: 'server_error',
          isFatal: true,
          message: language === 'pt'
            ? `Não foi possível conectar ao servidor multiplayer${detail}.`
            : `Network error while connecting to multiplayer server${detail}.`
        });
        return;
      }
      setGameError({
        type: 'server_unreachable',
        isFatal: true,
        message: language === 'pt'
          ? 'Não foi possível conectar a este servidor: O servidor está inacessível.'
          : 'Cannot join this server: Server is unreachable.'
      });
    };

    const setupP2P = async () => {
      try {
        const isStudioModeLaunch = mode === 'edit' || initialMode === 'edit';
        const curBlocks = isStudioModeLaunch
          ? (blocksRef.current.length > 0 ? blocksRef.current : (game.mapData || []))
          : [];
        const requestedSpawn = (searchParams.get('spawn') || activeSession.pendingSpawnName || '').trim().toLowerCase();
        const spawnBlk = isStudioModeLaunch
          ? (requestedSpawn
              ? curBlocks.find(b => b.shape === 'spawn' && (b.name || '').trim().toLowerCase() === requestedSpawn) ||
                curBlocks.find(b => (b.name || '').trim().toLowerCase() === requestedSpawn)
              : undefined) ||
            curBlocks.find(b => b.shape === 'spawn')
          : undefined;
        const spX = spawnBlk ? studsToUnits(spawnBlk.x) : 0;
        const spY = spawnBlk ? studsToUnits(spawnBlk.y) + (studsToUnits(spawnBlk.scale?.[1] || 1) / 2) + 0.6 : 0.7;
        const spZ = spawnBlk ? studsToUnits(spawnBlk.z) : 0;

        const maxP = Number(game.maxPlayers) || 6;
        const connected = await p2p.connectDedicatedServer({
          serverId: serverId || 'auto',
          gameId: game.id,
          maxPlayers: maxP,
          spawnPos: { x: spX, y: spY, z: spZ },
          ...(isStudioModeLaunch
            ? {
                getMapSeed: () => ({
                  blocks: game.mapData || [],
                  baseplate: game.baseplate,
                  lighting: {
                    brightness: Number(activeSession.lighting.brightness) || 1,
                    timeOfDay: Number(activeSession.lighting.time ?? 14),
                    ...(activeSession.lighting.fogColor ? { fogColor: String(activeSession.lighting.fogColor) } : {}),
                    fogStart: Number(activeSession.lighting.fogStart ?? 80),
                    fogEnd: Number(activeSession.lighting.fogEnd ?? 500),
                    ...(activeSession.lighting.skyColor ? { skyColor: String(activeSession.lighting.skyColor) } : {})
                  }
                })
              }
            : {}),
          onServerIdResolved: (resolvedId) => {
            if (cancelled || !resolvedId) return;
            if ((!serverId || serverId === 'auto') && typeof window !== 'undefined') {
              try {
                const url = new URL(window.location.href);
                if (url.searchParams.get('serverId') !== resolvedId) {
                  url.searchParams.set('serverId', resolvedId);
                  window.history.replaceState(window.history.state, '', url.toString());
                }
              } catch {}
            }
          }
        });
        if (cancelled) return;
        if (connected) {
          activeSession.isHostAuthority = false;
        }
      } catch (err: any) {
        console.error("Dedicated server connection error:", err);
        setGameError({
          type: 'server_error',
          isFatal: true,
          message: language === 'pt'
            ? 'Não foi possível conectar ao servidor do jogo: ' + (err?.message || 'Erro de conexão')
            : 'Could not connect to the game server: ' + (err?.message || 'Connection error')
        });
      } finally {
        if (!cancelled) setP2pReady(true);
      }
    };

      await setupP2P();
    };

    bootP2P();

    return () => {
      cancelled = true;
      document.title = baseTitle;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (activeP2p) {
        activeP2p.destroy();
        if (p2pRef.current === activeP2p) p2pRef.current = null;
        if (activeSession.p2pManager === activeP2p) {
          activeSession.p2pManager = undefined;
        }
      }
      speedBoostRestoreRef.current.forEach((entry) => clearTimeout(entry.timer));
      speedBoostRestoreRef.current.clear();
      respawnGraceUntilRef.current.clear();
      remoteOwnedToolsRef.current.clear();
      remoteCoilPrevSpeedRef.current.clear();
      remoteForceFieldTimersRef.current.forEach((t) => clearTimeout(t));
      remoteForceFieldTimersRef.current.clear();
      clientSyncedAudiosRef.current.forEach((rec) => {
        rec.cancelPlay = true;
        cancelPendingAudio(rec.audio);
        rec.audio.pause();
        rec.audio.src = '';
      });
      clientSyncedAudiosRef.current.clear();
      pendingInitialScriptReplicationRef.current = null;
      scriptReplicationService.detachP2P();
      scriptReplicationService.reset();
    };
  }, [isMultiplayerSession, serverId, game.id]);

  useEffect(() => {
    if (mode === 'edit' && !isOwnerOrAdmin) {
      setMode('play');
    }
  }, [mode, isOwnerOrAdmin]);
  const [activeTool, setActiveTool] = useState<'select' | 'move' | 'grow' | 'rotate' | 'script' | 'build' | 'delete'>('select');
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([]);
  const [contextMenu, setContextMenu] = useState<{
    visible: boolean;
    x: number;
    y: number;
    targetBlockId: string | null;
    targetType: 'viewport' | 'explorer';
    location?: string;
  } | null>(null);

  const [openTabs, setOpenTabs] = useState<{ id: string, name: string, type: 'viewport' | 'script' }[]>([
    { id: 'viewport', name: 'Game', type: 'viewport' }
  ]);
  const [activeTab, setActiveTab] = useState<string>('viewport');
  
  // Custom game state clones (in multiplayer, world starts empty and strictly mirrors server INIT)
  const [blocks, setBlocks] = useState<Block[]>(() => (isMultiplayerSession ? [] : (game.mapData || [])));
  const [baseplate, setBaseplate] = useState<{ color: string; size: [number, number, number]; visible: boolean; transparency?: number }>(
    game.baseplate || { color: '#22c55e', size: [100, 1, 100], visible: true }
  );
  
  // Health and game play systems
  const [health, setHealth] = useState<number>(100);
  const walkSpeedRef = useRef(16);
  const [chatLog, setChatLog] = useState<ChatMsg[]>([]);
  const [chatBubbles, setChatBubbles] = useState<Record<string, ChatBubble[]>>({});
  const [worldChatBubbles, setWorldChatBubbles] = useState<Record<string, WorldChatBubble>>({});
  const [chatInput, setChatInput] = useState('');
  const chatInputRef = useRef<HTMLInputElement>(null);
  const [commandText, setCommandText] = useState('');

  // Register Chat Service bridge hooks with GameCanvas
  useEffect(() => {
    activeSession.onSendChatMessage = (text, senderName, senderUid, isSystem, color, target) => {
      if (!isMountedRef.current) return;
      const cleanText = String(text ?? '').trim();
      if (!cleanText && !isSystem) return;
      const sender = senderName || resolvedDisplayName;
      const isSys = Boolean(isSystem);
      const msgTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      setChatLog(prev => [...prev.slice(-99), {
        sender,
        text: cleanText,
        time: msgTime,
        isSystem: isSys,
        color,
        senderColor: isSys ? '#ffcc00' : undefined
      }]);

      if (!isSys && p2pRef.current) {
        p2pRef.current.sendChat(cleanText, { sender, isSystem: false, color });
      }

      const now = Date.now();
      const uid = target?.uid || target?._uid || senderUid || p2pRef.current?.getMyUid?.() || 'local';

      if (target && target._isEntity && !target._isRemotePlayer && target._id !== 'PlayerLocal') {
        const p = target.position;
        const pos: [number, number, number] = p ? [p.x * STUD_TO_UNITS, p.y * STUD_TO_UNITS, p.z * STUD_TO_UNITS] : [0, 0, 0];
        const bId = String(target.id || target._id || `wb_${Date.now()}`);
        setWorldChatBubbles(prev => ({
          ...prev,
          [bId]: { id: bId, text: cleanText, position: pos, timestamp: now, color }
        }));
        setTimeout(() => {
          if (!isMountedRef.current) return;
          setWorldChatBubbles(prev => {
            const copy = { ...prev };
            if (copy[bId] && copy[bId].timestamp === now) delete copy[bId];
            return copy;
          });
        }, 5000);
      } else {
        setChatBubbles(prev => ({
          ...prev,
          [uid]: [...(prev[uid] || []), { text: cleanText, timestamp: now }].slice(-2)
        }));
        setTimeout(() => {
          if (!isMountedRef.current) return;
          setChatBubbles(prev => ({
            ...prev,
            [uid]: (prev[uid] || []).filter(b => b.timestamp !== now)
          }));
        }, 5000);
      }

      dispatchChatMessage(sender, cleanText, senderUid || uid, { isSystem: isSys, color, time: msgTime });
    };

    activeSession.onChatBubble = (target, text, durationMs = 5000, color = '#ffffff') => {
      if (!isMountedRef.current) return;
      const cleanText = String(text ?? '').trim();
      if (!cleanText) return;
      const now = Date.now();

      if (target && target._isEntity && !target._isRemotePlayer && target._id !== 'PlayerLocal') {
        const p = target.position;
        const pos: [number, number, number] = p ? [p.x * STUD_TO_UNITS, p.y * STUD_TO_UNITS, p.z * STUD_TO_UNITS] : [0, 0, 0];
        const bId = String(target.id || target._id || `wb_${Date.now()}`);
        setWorldChatBubbles(prev => ({
          ...prev,
          [bId]: { id: bId, text: cleanText, position: pos, timestamp: now, color }
        }));
        setTimeout(() => {
          if (!isMountedRef.current) return;
          setWorldChatBubbles(prev => {
            const copy = { ...prev };
            if (copy[bId] && copy[bId].timestamp === now) delete copy[bId];
            return copy;
          });
        }, durationMs);
      } else {
        const uid = target?.uid || target?._uid || p2pRef.current?.getMyUid?.() || 'local';
        setChatBubbles(prev => ({
          ...prev,
          [uid]: [...(prev[uid] || []), { text: cleanText, timestamp: now }].slice(-2)
        }));
        setTimeout(() => {
          if (!isMountedRef.current) return;
          setChatBubbles(prev => ({
            ...prev,
            [uid]: (prev[uid] || []).filter(b => b.timestamp !== now)
          }));
        }, durationMs);
      }
    };

    activeSession.onClearChat = () => {
      if (!isMountedRef.current) return;
      setChatLog([]);
      setChatBubbles({});
      setWorldChatBubbles({});
    };

    return () => {
      activeSession.onSendChatMessage = undefined;
      activeSession.onChatBubble = undefined;
      activeSession.onClearChat = undefined;
    };
  }, [resolvedDisplayName]);

  const [activeHotbar, setActiveHotbar] = useState<number>(1);
  const [equippedTool, setEquippedTool] = useState<Block | null>(null);
  const [backpack, setBackpack] = useState<Block[]>([]);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [saving, setSaving] = useState(false);
  const [isCreatingThumbnail, setIsCreatingThumbnail] = useState(false);
  const [isTesting, setIsTesting] = useState(false); // Quick testing within Studio
  const activePlayMode = mode === 'play' || isTesting;
  activePlayModeRef.current = activePlayMode;

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Tab key listener to toggle Maximized PlayerList
  useEffect(() => {
    if (!activePlayMode) return;
    const handleTabKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const activeEl = document.activeElement;
        const isTyping = !!(activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.hasAttribute('contenteditable')));
        if (isTyping) return;
        e.preventDefault();
        const now = Date.now() / 1000;
        if (now - lastTabTimeRef.current > 0.4) {
          lastTabTimeRef.current = now;
          if (isLeaderboardTabified) {
            setIsLeaderboardTabified(false);
            setIsLeaderboardMaximized(true);
            setIsLeaderboardMinimized(false);
          } else {
            setIsLeaderboardMaximized(prev => {
              const next = !prev;
              if (next) setIsLeaderboardMinimized(false);
              return next;
            });
          }
        }
      }
    };
    window.addEventListener('keydown', handleTabKey);
    return () => window.removeEventListener('keydown', handleTabKey);
  }, [activePlayMode, isLeaderboardTabified]);
  const meshRefsMap = useRef<Map<string, THREE.Group>>(new Map());
  const instancedBatcherRef = useRef<InstancedBlockBatcherHandle | null>(null);
  const [instancedReady, setInstancedReady] = useState(false);
  const registerMeshRef = useCallback((id: string, group: THREE.Group | null) => {
    if (group) {
      meshRefsMap.current.set(id, group);
    } else {
      meshRefsMap.current.delete(id);
    }
  }, []);
  const [showHomeMenu, setShowHomeMenu] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showDevConsole, setShowDevConsole] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('Swearing');
  const [reportDetails, setReportDetails] = useState('');
  const [reportedTargetName, setReportedTargetName] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [resolutionScale, setResolutionScale] = useState(1);
  const [shiftLockEnabled, setShiftLockEnabled] = useState(false);
  const [isShiftLockActive, setIsShiftLockActive] = useState(false);
  const [audioVolume, setAudioVolume] = useState('1.0');
  const [cameraSens, setCameraSens] = useState('normal');
  const [isFullscreen, setIsFullscreen] = useState(!!document.fullscreenElement);
  const [showMobileControls, setShowMobileControls] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('mobile') === '1' || window.location.pathname.startsWith('/m/')) return true;
      return isLikelyMobileDevice();
    } catch {
      return false;
    }
  });

  useEffect(() => {
    setMasterAudioVolume(parseFloat(audioVolume));
  }, [audioVolume]);

  // 20-Minute Inactivity Kick Tracker
  useEffect(() => {
    if (!activePlayMode || gameError) return;

    const IDLE_LIMIT_MS = 20 * 60 * 1000; // 20 minutes

    const onUserActivity = () => {
      lastActivityTimeRef.current = Date.now();
    };

    window.addEventListener('mousemove', onUserActivity, { passive: true });
    window.addEventListener('mousedown', onUserActivity, { passive: true });
    window.addEventListener('keydown', onUserActivity, { passive: true });
    window.addEventListener('touchstart', onUserActivity, { passive: true });
    window.addEventListener('pointerdown', onUserActivity, { passive: true });
    window.addEventListener('wheel', onUserActivity, { passive: true });

    const idleInterval = setInterval(() => {
      if (Date.now() - lastActivityTimeRef.current >= IDLE_LIMIT_MS) {
        if (document.pointerLockElement) {
          document.exitPointerLock();
        }
        if (p2pRef.current) {
          p2pRef.current.destroy();
        }
        setGameError({
          type: 'idle_kick',
          isFatal: true,
          message: language === 'pt'
            ? 'Você foi desconectado: Você ficou inativo por mais de 20 minutos.'
            : 'You were kicked: You have been idle for 20 minutes.'
        });
      }
    }, 5000);

    return () => {
      window.removeEventListener('mousemove', onUserActivity);
      window.removeEventListener('mousedown', onUserActivity);
      window.removeEventListener('keydown', onUserActivity);
      window.removeEventListener('touchstart', onUserActivity);
      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('wheel', onUserActivity);
      clearInterval(idleInterval);
    };
  }, [activePlayMode, gameError, language]);

  // Internet connection lost detector
  useEffect(() => {
    const handleOffline = () => {
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
      setGameError({
        type: 'offline',
        isFatal: true,
        message: language === 'pt'
          ? 'Você perdeu a sua conexão com a internet.'
          : 'You have lost your connection to the internet.'
      });
    };
    window.addEventListener('offline', handleOffline);
    return () => window.removeEventListener('offline', handleOffline);
  }, [language]);

  // Realtime Moderator Kick & Ban listener
  useEffect(() => {
    if (!profile?.uid || !activePlayMode) return;
    const unsub = onSnapshot(doc(db, 'users', profile.uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const isBanned = data.bannedUntil === 'permanent' || (data.bannedUntil && new Date(data.bannedUntil) > new Date());
        if (isBanned) {
          if (document.pointerLockElement) {
            document.exitPointerLock();
          }
          if (p2pRef.current) {
            p2pRef.current.destroy();
          }
          setGameError({
            type: 'moderator_kick',
            isFatal: true,
            message: language === 'pt'
              ? 'Você foi expulso do jogo pelo moderador.'
              : 'You have been kicked from the game.'
          });
        }
      }
    });
    return () => unsub();
  }, [profile?.uid, activePlayMode, language]);

  // Global crash & runtime error listener
  useEffect(() => {
    const handleFatalError = (e: ErrorEvent) => {
      if (!activePlayMode) return;
      const msg = e.message || String(e.error || '');
      if (msg.includes('WebGL') || msg.includes('CONTEXT_LOST') || msg.includes('THREE') || e.error?.name === 'SecurityError') {
        if (document.pointerLockElement) {
          document.exitPointerLock();
        }
        setGameError({
          type: 'crash',
          isFatal: true,
          message: language === 'pt'
            ? 'Ocorreu um erro inesperado e o jogo parou de funcionar'
            : 'An unexpected error occurred and the game has stopped working'
        });
      }
    };
    window.addEventListener('error', handleFatalError);
    return () => window.removeEventListener('error', handleFatalError);
  }, [activePlayMode, language]);

  // Dev & Console Testing Helper
  useEffect(() => {
    (window as any).__triggerGameError = (type: string, customMsg?: string) => {
      if (document.pointerLockElement) document.exitPointerLock();
      const messages: Record<string, { en: string; pt: string }> = {
        disconnected: {
          en: 'You have lost the connection to the game',
          pt: 'Você perdeu a conexão com o jogo'
        },
        idle_kick: {
          en: 'You were kicked: You have been idle for 20 minutes.',
          pt: 'Você foi desconectado: Você ficou inativo por mais de 20 minutos.'
        },
        crash: {
          en: 'An unexpected error occurred and the game has stopped working',
          pt: 'Ocorreu um erro inesperado e o jogo parou de funcionar'
        },
        server_full: {
          en: 'Cannot join this server: Server is full.',
          pt: 'Não é possível entrar neste servidor: Servidor está lotado.'
        },
        server_unreachable: {
          en: 'Cannot join this server: Server is unreachable.',
          pt: 'Não é possível entrar neste servidor: Servidor inacessível.'
        },
        server_not_found: {
          en: 'Cannot join this server: Server does not exist or has closed.',
          pt: 'Não é possível entrar neste servidor: Servidor não encontrado ou já encerrado.'
        },
        offline: {
          en: 'You have lost your connection to the internet.',
          pt: 'Você perdeu a sua conexão com a internet.'
        }
      };
      const key = type in messages ? type : 'disconnected';
      setGameError({
        type: key as any,
        isFatal: true,
        message: customMsg || (language === 'pt' ? messages[key].pt : messages[key].en)
      });
    };
    (window as any).__clearGameError = () => setGameError(null);

    return () => {
      delete (window as any).__triggerGameError;
      delete (window as any).__clearGameError;
    };
  }, [language]);

  // Sync Pointer Lock & Shift Lock
  useEffect(() => {
    const handlePointerLockChange = () => {
      const isLocked = !!document.pointerLockElement;
      setIsShiftLockActive(isLocked);
    };
    document.addEventListener('pointerlockchange', handlePointerLockChange);
    return () => {
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
    };
  }, []);

  useEffect(() => {
    if (!activePlayMode) {
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
      setIsShiftLockActive(false);
      return;
    }

    const handleShiftKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Shift') return;
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.hasAttribute('contenteditable'))) {
        return;
      }

      if (shiftLockEnabled) {
        if (!document.pointerLockElement) {
          try {
            viewportRef.current?.requestPointerLock();
          } catch {}
        } else {
          try {
            document.exitPointerLock();
          } catch {}
        }
      }
    };

    window.addEventListener('keydown', handleShiftKeyDown);
    return () => {
      window.removeEventListener('keydown', handleShiftKeyDown);
    };
  }, [activePlayMode, shiftLockEnabled]);

  const handleSendInGameReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportReason.trim()) return;
    setIsSubmittingReport(true);
    try {
      await addDoc(collection(db, "reports"), {
        reportedId: game.sequentialId || game.id || "in_game",
        reportedName: reportedTargetName.trim() || game.title || "In-Game World",
        type: "in_game_report",
        reason: reportReason,
        details: reportDetails.trim(),
        reporterName: resolvedDisplayName,
        reporterUid: profile?.uid || auth.currentUser?.uid || "guest",
        timestamp: serverTimestamp(),
        createdAt: new Date().toISOString(),
      });
      alert(
        language === 'pt'
          ? "Denúncia enviada com sucesso! Os administradores foram notificados no painel de moderação."
          : "Report sent successfully! Administrators have been notified on the moderation panel."
      );
      setShowReportModal(false);
      setReportDetails('');
      setReportedTargetName('');
    } catch (err: any) {
      console.error("Error submitting in-game report:", err);
      alert(
        (language === 'pt' ? "Erro ao enviar denúncia: " : "Error submitting report: ") + err.message
      );
    } finally {
      setIsSubmittingReport(false);
    }
  };

  // Top Bar Dropdowns & Local File State
  const [activeMenu, setActiveMenu] = useState<'file' | 'run' | null>(null);
  const luaFileInputRef = useRef<HTMLInputElement>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [isShiftPressed, setIsShiftPressed] = useState(false);
  const [selectionBox, setSelectionBox] = useState<{
    active: boolean;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    isMulti: boolean;
  } | null>(null);

  useEffect(() => {
    if (activePlayMode) {
      setIsShiftPressed(false);
      return;
    }
    const handleShiftDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setIsShiftPressed(true);
    };
    const handleShiftUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setIsShiftPressed(false);
    };
    window.addEventListener('keydown', handleShiftDown);
    window.addEventListener('keyup', handleShiftUp);
    return () => {
      window.removeEventListener('keydown', handleShiftDown);
      window.removeEventListener('keyup', handleShiftUp);
    };
  }, [activePlayMode]);

  const localFileInputRef = useRef<HTMLInputElement>(null);
  const modelFileInputRef = useRef<HTMLInputElement>(null);

  // Close active dropdown menu when clicking outside
  useEffect(() => {
    const handleClickOutside = () => setActiveMenu(null);
    if (activeMenu) {
      window.addEventListener('click', handleClickOutside);
      return () => window.removeEventListener('click', handleClickOutside);
    }
  }, [activeMenu]);

  // Save map locally as .brkp file
  const handleSaveLocal = () => {
    const data = {
      type: 'brkp',
      version: '1.0',
      title: game?.title || 'Brickla_Place',
      savedAt: new Date().toISOString(),
      baseplate,
      blocks
    };
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const cleanName = (game?.title || 'place').replace(/[^a-zA-Z0-9_-]/g, '_');
    link.download = `${cleanName}.brkp`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Open map locally from .brkp file
  const handleOpenLocalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const parsed = JSON.parse(content);
        if (parsed.blocks && Array.isArray(parsed.blocks)) {
          setBlocks(parsed.blocks);
          if (parsed.baseplate) setBaseplate(parsed.baseplate);
          setSelectedBlockIds([]);
          setSelectedBlockId(null);
        } else {
          alert('Formato de mapa (.brkp) inválido.');
        }
      } catch (err) {
        alert('Erro ao carregar o arquivo de mapa .brkp.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Run Lua script directly from .lua file (like Open, without any modal)
  const handleRunLuaFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const code = event.target?.result as string;
      if (!code) return;

      try {
        const dummyScriptBlock: Block = {
          id: 'file_script_exec',
          name: file.name || 'FileScript',
          x: 0,
          y: 0,
          z: 0,
          color: '#ffffff',
          shape: 'cube',
          solid: false,
          scale: [1, 1, 1],
          rotation: [0, 0, 0]
        };

        runLuaScript(
          code,
          blocksRef.current,
          (action, updatedBlock) => {
            blockApplierRef.current?.applyLocalMutation(action, updatedBlock);
          },
          (logMsg) => {
            pushDevConsoleLog(logMsg, 'info', 'client', 'Studio');
          },
          profile?.displayName || resolvedDisplayName,
          {
            getHealth: () => activeSession.localPlayerHealth ?? health,
            setHealth: (h: number) => {
              activeSession.localPlayerHealth = h;
              setHealth(h);
            },
            getWalkSpeed: () => walkSpeedRef.current,
            setWalkSpeed: (s: number) => { walkSpeedRef.current = s; }
          },
          dummyScriptBlock
        );
      } catch (err: any) {
        pushDevConsoleLog(`[Run Script Error] ${err?.message || String(err)}`, 'error', 'client', 'Studio');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Save selected model as .brkm file
  const handleSaveModel = () => {
    const idsToSave = selectedBlockIds.length > 0 ? selectedBlockIds : (selectedBlockId ? [selectedBlockId] : []);
    if (idsToSave.length === 0) {
      alert(language === 'pt' ? 'Selecione pelo menos um objeto para salvar como modelo!' : 'Select at least one object to save as model!');
      return;
    }

    const targetBlocks = blocks.filter(b => idsToSave.includes(b.id) || (b.parentId && idsToSave.includes(b.parentId)));
    const defaultName = targetBlocks[0]?.name ? `${targetBlocks[0].name}_Model` : 'Model';
    const modelName = prompt(
      language === 'pt' ? 'Nome do modelo (.brkm):' : 'Model name (.brkm):',
      defaultName
    );
    if (!modelName) return;

    const data = {
      type: 'brkm',
      version: '1.0',
      name: modelName,
      createdAt: new Date().toISOString(),
      blocks: targetBlocks
    };

    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${modelName.replace(/[^a-zA-Z0-9_-]/g, '_')}.brkm`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Import model from .brkm file
  const handleImportModelFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const parsed = JSON.parse(content);
        if (parsed.blocks && Array.isArray(parsed.blocks)) {
          const idMap = new Map<string, string>();
          const newBlocks: Block[] = parsed.blocks.map((b: Block) => {
            const newId = `imported_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
            idMap.set(b.id, newId);
            return { ...b, id: newId };
          });

          newBlocks.forEach(b => {
            if (b.parentId && idMap.has(b.parentId)) {
              b.parentId = idMap.get(b.parentId);
            }
          });

          setBlocks(prev => [...prev, ...newBlocks]);
          const newIds = newBlocks.map(b => b.id);
          setSelectedBlockIds(newIds);
          if (newIds.length > 0) setSelectedBlockId(newIds[0]);
        } else {
          alert('Formato de modelo (.brkm) inválido.');
        }
      } catch (err) {
        alert('Erro ao carregar o arquivo .brkm.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const selectedBlock = useMemo(() => {
    return blocks.find(b => b.id === selectedBlockId) || null;
  }, [blocks, selectedBlockId]);

  // Handle selection of blocks (supporting multi-selection)
  const handleSelectBlock = (block: Block | null | string, isMulti?: boolean) => {
    if (!block) {
      setSelectedBlockIds([]);
      setSelectedBlockId(null);
      return;
    }
    const id = typeof block === 'string' ? block : block.id;
    if (isMulti) {
      setSelectedBlockIds(prev => {
        const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
        setSelectedBlockId(next[next.length - 1] || null);
        return next;
      });
    } else {
      setSelectedBlockIds([id]);
      setSelectedBlockId(id);
    }

    if (activeTool === 'script') {
      const clicked = blocks.find(b => b.id === id);
      if (clicked) {
        if (clicked.type === 'Script') {
          if (!openTabs.find(t => t.id === clicked.id)) {
            setOpenTabs(prev => [...prev, { id: clicked.id, name: clicked.name || 'Script', type: 'script' }]);
          }
          setActiveTab(clicked.id);
        } else {
          let childScript = blocks.find(b => b.parentId === clicked.id && b.type === 'Script');
          if (!childScript) {
            const newId = 'script_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
            childScript = {
              id: newId,
              type: 'Script',
              parentId: clicked.id,
              name: `${clicked.name || 'Part'}_Script`,
              source: `-- Brickla Engine Script for ${clicked.name || 'Part'}\nprint("Script active on: " .. entity.name)\n\nif entity then\n  entity:on("touch", function(player)\n    Debug:log(entity.name .. " touched by " .. tostring(player.name))\n  end)\nend`,
              x: 0, y: 0, z: 0, color: '#ffffff'
            };
            setBlocks(prev => [...prev, childScript!]);
          }
          if (!openTabs.find(t => t.id === childScript.id)) {
            setOpenTabs(prev => [...prev, { id: childScript.id, name: childScript.name || 'Script', type: 'script' }]);
          }
          setActiveTab(childScript.id);
        }
      }
    }
  };

  const handleSelectBlocksBatch = (ids: string[], isMulti?: boolean) => {
    if (ids.length === 0) return;
    if (isMulti) {
      setSelectedBlockIds(prev => Array.from(new Set([...prev, ...ids])));
      setSelectedBlockId(ids[ids.length - 1]);
    } else {
      setSelectedBlockIds(ids);
      setSelectedBlockId(ids[ids.length - 1]);
    }
  };

  const handleViewportMouseDown = (e: React.MouseEvent) => {
    // Only initiate selection box when Shift key is pressed and left-clicked in edit select mode
    if (activePlayMode || activeTool !== 'select' || e.button !== 0 || (!e.shiftKey && !isShiftPressed)) return;
    const target = e.target as HTMLElement;
    if (target.tagName !== 'CANVAS' && !target.classList.contains('canvas-container')) return;

    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startX = e.clientX - rect.left;
    const startY = e.clientY - rect.top;

    setSelectionBox({
      active: true,
      startX,
      startY,
      currentX: startX,
      currentY: startY,
      isMulti: true
    });
  };

  const handleViewportMouseMove = (e: React.MouseEvent) => {
    if (!selectionBox?.active) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;

    setSelectionBox(prev => prev ? {
      ...prev,
      currentX: e.clientX - rect.left,
      currentY: e.clientY - rect.top
    } : null);
  };

  const handleViewportMouseUp = () => {
    if (selectionBox?.active) {
      setSelectionBox(null);
    }
  };

  const handleDuplicateSelected = () => {
    const idsToDuplicate = selectedBlockIds.length > 0 ? selectedBlockIds : (selectedBlockId ? [selectedBlockId] : []);
    if (idsToDuplicate.length === 0) return;
    const duplicated: Block[] = [];
    const newIds: string[] = [];
    idsToDuplicate.forEach(id => {
      const original = blocks.find(b => b.id === id);
      if (original) {
        const newId = `block_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
        duplicated.push({
          ...original,
          id: newId,
          name: `${original.name}_Copy`,
          x: original.x + 2,
          z: original.z + 2
        });
        newIds.push(newId);
        // Also duplicate child images and scripts
        const children = blocks.filter(b => b.parentId === original.id);
        children.forEach(child => {
          duplicated.push({
            ...child,
            id: `${child.type?.toLowerCase() || 'child'}_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
            parentId: newId
          });
        });
      }
    });
    setBlocks(prev => [...prev, ...duplicated]);
    setSelectedBlockIds(newIds);
    setSelectedBlockId(newIds[newIds.length - 1] || null);
  };

  const handleDeleteSelected = () => {
    const idsToDelete = selectedBlockIds.length > 0 ? selectedBlockIds : (selectedBlockId ? [selectedBlockId] : []);
    if (idsToDelete.length === 0) return;
    setBlocks(prev => prev.filter(b => !idsToDelete.includes(b.id) && !(b.parentId && idsToDelete.includes(b.parentId))));
    setSelectedBlockIds([]);
    setSelectedBlockId(null);
  };


  useEffect(() => {
    const closeMenu = () => {
      setContextMenu(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activePlayMode) return;
      if (activeTab !== 'viewport') return;

      const activeEl = document.activeElement as HTMLElement | null;
      const target = e.target as HTMLElement | null;
      if (
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.isContentEditable ||
        activeEl?.closest?.('.monaco-editor') ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable ||
        target?.closest?.('.monaco-editor')
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelected();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        const idsToCopy = selectedBlockIds.length > 0 ? selectedBlockIds : (selectedBlockId ? [selectedBlockId] : []);
        if (idsToCopy.length > 0) {
          const copied = blocks.filter(b => idsToCopy.includes(b.id));
          sessionStorage.setItem('brickla_clipboard', JSON.stringify(copied));
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        try {
          const stored = sessionStorage.getItem('brickla_clipboard');
          if (stored) {
            const copied = JSON.parse(stored) as Block[];
            if (copied.length > 0) {
              const pasted: Block[] = [];
              const newIds: string[] = [];
              copied.forEach(original => {
                const newId = `block_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
                pasted.push({
                  ...original,
                  id: newId,
                  name: `${original.name}_Copy`,
                  x: original.x + 2,
                  z: original.z + 2
                });
                newIds.push(newId);
              });
              setBlocks(prev => [...prev, ...pasted]);
              setSelectedBlockIds(newIds);
              setSelectedBlockId(newIds[newIds.length - 1] || null);
            }
          }
        } catch(e) {}
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        const confirmMsg = language === 'pt' ? 'Reverter para o último save?' : 'Revert to last save?';
        const confirmFn = (window as any).customConfirm;
        Promise.resolve(confirmFn ? confirmFn(confirmMsg) : false).then((ok) => {
          if (!ok) return;
          setBlocks(game.mapData || []);
          if (game.baseplate) {
            setBaseplate(game.baseplate);
          }
          setSelectedBlockIds([]);
          setSelectedBlockId(null);
        });
      }
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedBlockIds, selectedBlockId, blocks, activePlayMode, game, language, activeTab]);

  // Handle addition of a new block
  const handleAddBlock = (_x: number, _y: number, _z: number) => {
    // Left-clicking on baseplate now deselects selection instead of spawning blocks
    handleSelectBlock(null);
  };

  // Delete a block
  const handleDeleteBlock = (id: string) => {
    setBlocks(prev => prev.filter(b => b.id !== id && b.parentId !== id));
    if (selectedBlockId === id) {
      setSelectedBlockId(null);
    }
    setSelectedBlockIds(prev => prev.filter(x => x !== id));
  };

  // Modify properties of a block
  const handleBlockChange = (updated: Block) => {
    setBlocks(prev => prev.map(b => b.id === updated.id ? updated : b));
  };

  const handleUpdateBlocksBatch = useCallback((updatedList: Block[]) => {
    setBlocks(prev => {
      const map = new Map(updatedList.map(b => [b.id, b]));
      return prev.map(b => map.get(b.id) || b);
    });
  }, []);

  // Insertion handler from Toolbox items or raw shape strings
  const handleInsertToolbox = (itemOrShape: ToolboxItem | string, defaultName?: string) => {
    if (typeof itemOrShape === 'object' && itemOrShape !== null) {
      const item = itemOrShape as ToolboxItem;
      if (item.prefabBlocks && item.prefabBlocks.length > 0) {
        const baseTimestamp = Date.now();
        const newBlocks: Block[] = item.prefabBlocks.map((pb, idx) => ({
          id: `block_${baseTimestamp}_${idx}_${Math.random().toString(36).substr(2, 4)}`,
          name: pb.name || item.name,
          x: pb.x ?? 0,
          y: pb.y ?? 1,
          z: pb.z ?? 0,
          color: pb.color || '#cccccc',
          shape: (pb.shape as any) || 'cube',
          solid: pb.solid !== false,
          locked: pb.locked || false,
          scale: pb.scale || [2, 1, 2],
          rotation: pb.rotation || [0, 0, 0],
          material: pb.material,
          action: pb.action,
          source: pb.source,
          type: pb.type
        }));
        setBlocks(prev => [...prev, ...newBlocks]);
        if (newBlocks.length > 0) {
          setSelectedBlockId(newBlocks[0].id);
          setSelectedBlockIds(newBlocks.map(b => b.id));
        }
      } else {
        const defaultScale: [number, number, number] = item.scale || [4, 1.2, 2]; // Standard 2x4 block default!
        const newBlock: Block = {
          id: `block_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
          name: item.name,
          parentId: undefined,
          type: item.type as any || undefined,
          x: 0,
          y: defaultScale[1] / 2,
          z: 0,
          color: item.color || '#cccccc',
          shape: (item.shape as any) || 'cube',
          solid: true,
          locked: false,
          scale: defaultScale,
          rotation: [0, 0, 0],
          material: item.material || 'plastic',
          action: item.action || 'none',
          transparency: item.transparency,
          source: item.scriptSource
        };
        setBlocks(prev => [...prev, newBlock]);
        setSelectedBlockId(newBlock.id);
        setSelectedBlockIds([newBlock.id]);
      }
    } else {
      const shapeStr = String(itemOrShape);
      const newBlock: Block = {
        id: `block_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        name: defaultName || 'Part 2x4',
        x: 0,
        y: 0.6,
        z: 0,
        color: '#cccccc',
        shape: shapeStr as any,
        solid: true,
        locked: false,
        scale: [4, 1.2, 2], // Standard 2x4 default
        rotation: [0, 0, 0]
      };
      setBlocks(prev => [...prev, newBlock]);
      setSelectedBlockId(newBlock.id);
      setSelectedBlockIds([newBlock.id]);
    }
    setActiveTool('select');
  };

  // Save the entire map edits back to Firebase with game file text moderation filter
  const handleSaveMap = async () => {
    if (!isOwnerOrAdmin) {
      alert(language === 'pt' ? 'Você não tem permissão para salvar alterações neste jogo.' : 'You do not have permission to save changes to this game.');
      return;
    }
    setSaving(true);
    try {
      // Pass game blocks / file through text moderation filter (checking block names and script sources)
      const moderatedBlocks = blocks.map(b => ({ ...b }));

      const gameRef = doc(db, 'games', game.id);
      
      const sanitizeObject = (obj: any): any => {
        if (obj === undefined) return null;
        if (typeof obj !== 'object' || obj === null) return obj;
        if (Array.isArray(obj)) return obj.map(sanitizeObject);
        const newObj: any = {};
        for (const key in obj) {
          if (obj[key] !== undefined) {
            newObj[key] = sanitizeObject(obj[key]);
          }
        }
        return newObj;
      };

      await updateDoc(gameRef, {
        mapData: sanitizeObject(moderatedBlocks),
        baseplate: sanitizeObject(baseplate)
      });
      setBlocks(moderatedBlocks);
      alert(language === 'pt' ? 'Mundo Salvo' : 'World Saved');
    } catch (e: any) {
      alert((language === 'pt' ? 'Erro ao salvar: ' : 'Error saving: ') + e.message);
    } finally {
      setSaving(false);
    }
  };

  // Capture viewport snapshot, upload to Cloudinary and update game cover/thumbnail
  const handleCreateThumbnail = async () => {
    if (!isOwnerOrAdmin) {
      alert(language === 'pt' ? 'Você não tem permissão para alterar a capa deste jogo.' : 'You do not have permission to change the cover of this game.');
      return;
    }

    try {
      const canvas = document.querySelector('canvas');
      if (!canvas) {
        alert(language === 'pt' ? 'Não foi possível encontrar a viewport 3D.' : 'Could not find 3D viewport canvas.');
        return;
      }

      setIsCreatingThumbnail(true);

      const dataUrl = canvas.toDataURL('image/png');
      if (!dataUrl || dataUrl === 'data:,') {
        alert(language === 'pt' ? 'Não foi possível capturar a imagem do viewport.' : 'Failed to capture viewport image.');
        setIsCreatingThumbnail(false);
        return;
      }

      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const file = new File([blob], `thumb_${game.id || 'map'}_${Date.now()}.png`, { type: 'image/png' });

      const uploadedUrl = await uploadToCloudinary(file, 'image');

      const gameRef = doc(db, 'games', game.id);
      await updateDoc(gameRef, {
        thumbnail: uploadedUrl
      });

      game.thumbnail = uploadedUrl;

      alert('Complete!');
    } catch (err: any) {
      console.error('Error creating thumbnail:', err);
      alert((language === 'pt' ? 'Erro ao criar thumbnail: ' : 'Failed to create thumbnail: ') + (err?.message || err));
    } finally {
      setIsCreatingThumbnail(false);
    }
  };

  // Send a chat message
  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isGuest || !chatInput.trim()) return;

    const rawText = chatInput.trim();
    setChatInput('');

    // Filter strictly using remote moderation API (api.brickla.top/filter with fallback to api.mtheu.workers.dev/filter)
    const res = await filterTextRemote(rawText);
    if (!res.success) {
      // API is unavailable -> Display system error message and do not send message
      const sysMsg: ChatMsg = {
        sender: language === 'pt' ? 'Sistema' : 'System',
        text: language === 'pt' ? 'Chat está temporariamente indisponível.' : 'Chat is temporarily unavailable.',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setChatLog(prev => [...prev, sysMsg]);
      return;
    }

    const text = res.filtered;
    const sender = resolvedDisplayName;
    const newMsg: ChatMsg = {
      sender,
      text,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setChatLog(prev => [...prev, newMsg]);

    // Show local player's own 3D chat bubble
    const localBubbleKey = p2pRef.current?.getMyUid?.() || 'local';
    const bubbleTs = Date.now();
    setChatBubbles(prev => ({
      ...prev,
      [localBubbleKey]: [...(prev[localBubbleKey] || []), { text, timestamp: bubbleTs }].slice(-2)
    }));
    setTimeout(() => {
      setChatBubbles(prev => ({
        ...prev,
        [localBubbleKey]: (prev[localBubbleKey] || []).filter(b => b.timestamp !== bubbleTs)
      }));
    }, 5000);

    if (p2pRef.current) {
      p2pRef.current.sendChat(text);
    }
    dispatchChatMessage(sender, text, localBubbleKey, { time: newMsg.time });
  };

  // Brickla Studio Command Bar Interpreter - Executes Lua code or built-in / commands
  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = commandText.trim();
    if (!cmd) return;
    setCommandText('');

    // Check if it's a built-in slash command
    if (cmd.startsWith('/')) {
      const lower = cmd.toLowerCase();

      // 1. CLEAR command
      if (lower === '/clear') {
        if (confirm(language === 'pt' ? 'Quer mesmo limpar todos os blocos do mapa?' : 'Are you sure you want to clear all blocks from the map?')) {
          setBlocks([]);
          setSelectedBlockId(null);
          pushDevConsoleLog('Workspace limpo.', 'info', 'server', 'CommandBar');
        }
        return;
      }
      // 2. INSERT castle command
      else if (lower === '/insert castle') {
        const baseId = Date.now();
        const newBlocks: Block[] = [
          { id: `c1_${baseId}`, name: 'Castle Base', x: 0, y: 1, z: 0, color: '#cccccc', shape: 'cube', solid: true, scale: [8, 2, 8], rotation: [0, 0, 0] },
          { id: `c2_${baseId}`, name: 'Castle Tower', x: 0, y: 3, z: 0, color: '#a1a1aa', shape: 'cube', solid: true, scale: [4, 4, 4], rotation: [0, 0, 0] },
          { id: `c3_${baseId}`, name: 'Castle Dome', x: 0, y: 6, z: 0, color: '#f87171', shape: 'sphere', solid: true, scale: [4, 4, 4], rotation: [0, 0, 0] },
        ];
        setBlocks(prev => [...prev, ...newBlocks]);
        pushDevConsoleLog('Castelo inserido.', 'info', 'server', 'CommandBar');
        return;
      }
      // 3. INSERT tree command
      else if (lower === '/insert tree') {
        const baseId = Date.now();
        const newBlocks: Block[] = [
          { id: `t1_${baseId}`, name: 'Tree Trunk', x: 4, y: 2, z: 4, color: '#78350f', shape: 'cylinder', solid: true, scale: [1, 4, 1], rotation: [0, 0, 0] },
          { id: `t2_${baseId}`, name: 'Tree Leaves', x: 4, y: 5, z: 4, color: '#16a34a', shape: 'sphere', solid: true, scale: [4, 4, 4], rotation: [0, 0, 0] },
        ];
        setBlocks(prev => [...prev, ...newBlocks]);
        pushDevConsoleLog('Árvore inserida.', 'info', 'server', 'CommandBar');
        return;
      }
      // 4. INSERT rainbow command
      else if (lower === '/insert rainbow') {
        const baseId = Date.now();
        const colors = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#a855f7'];
        const rainbowSteps: Block[] = colors.map((c, idx) => ({
          id: `rb_${idx}_${baseId}`,
          name: `Rainbow Step ${idx + 1}`,
          x: -12 + idx * 3,
          y: 1 + idx,
          z: -12,
          color: c,
          shape: 'cube',
          solid: true,
          scale: [3, 1, 3],
          rotation: [0, 0, 0]
        }));
        setBlocks(prev => [...prev, ...rainbowSteps]);
        pushDevConsoleLog('Caminho arco-íris inserido.', 'info', 'server', 'CommandBar');
        return;
      }
      // 5. SET GRAVITY
      else if (lower.startsWith('/gravity ')) {
        const val = parseInt(lower.replace('/gravity ', ''), 10);
        if (!isNaN(val)) {
          pushDevConsoleLog(`Gravidade ajustada para ${val}`, 'info', 'server', 'CommandBar');
        }
        return;
      }
      // 6. SPEED
      else if (lower.startsWith('/speed ')) {
        const val = parseInt(lower.replace('/speed ', ''), 10);
        if (!isNaN(val)) {
          walkSpeedRef.current = val;
          pushDevConsoleLog(`Velocidade ajustada para ${val}`, 'info', 'server', 'CommandBar');
        }
        return;
      }
      // 7. HELP commands
      else if (lower === '/help') {
        setShowDevConsole(true);
        pushDevConsoleLog('Console de desenvolvedor aberto.', 'info', 'server', 'CommandBar');
        return;
      }
      else if (lower === '/help/extra') {
        alert(language === 'pt' 
          ? 'Tópicos de Ajuda:\n1. Como criar jogos - Use o modo de edição para construir e adicionar scripts.\n2. Scripting - Digite código Lua diretamente na barra de comandos.\n3. Arquivos - Use Run Script no menu para carregar arquivos .lua.\n4. Publique seu jogo - Use o menu de arquivos.'
          : 'Help Topics:\n1. How to create games - Use edit mode to build and add scripts.\n2. Scripting - Type Lua code directly into the command bar.\n3. Files - Use Run Script in the menu to load .lua files.\n4. Publish your game - Use the file menu.'
        );
        return;
      }
    }

    // DIRECT LUA CODE EXECUTION IN COMMAND BAR
    try {
      pushDevConsoleLog(`> ${cmd}`, 'info', 'client', 'CommandBar');

      const dummyScriptBlock: Block = {
        id: 'cmdbar_session',
        name: 'CommandBar',
        x: 0,
        y: 0,
        z: 0,
        color: '#ffffff',
        shape: 'cube',
        solid: false,
        scale: [1, 1, 1],
        rotation: [0, 0, 0]
      };

      const cleanup = runLuaScript(
        cmd,
        blocksRef.current,
        (action, updatedBlock) => {
          blockApplierRef.current?.applyLocalMutation(action, updatedBlock);
        },
        (logMsg) => {
          pushDevConsoleLog(logMsg, 'info', 'client', 'CommandBar');
        },
        profile?.displayName || resolvedDisplayName,
        {
          getHealth: () => activeSession.localPlayerHealth ?? health,
          setHealth: (h: number) => {
            activeSession.localPlayerHealth = h;
            setHealth(h);
          },
          getWalkSpeed: () => walkSpeedRef.current,
          setWalkSpeed: (s: number) => { walkSpeedRef.current = s; }
        },
        dummyScriptBlock
      );
    } catch (err: any) {
      const errMsg = `Lua Error: ${err?.message || String(err)}`;
      pushDevConsoleLog(errMsg, 'error', 'client', 'CommandBar');
      console.error('Command bar Lua error:', err);
    }
  };

  // Create a brand new workspace
  const handleNewMap = () => {
    if (confirm(language === 'pt' ? 'Deseja apagar tudo e criar um novo projeto?' : 'Are you sure you want to delete everything and start a new project?')) {
      const newSpawn: Block = {
        id: `block_spawn_${Date.now()}`,
        name: 'SpawnPoint',
        x: 0,
        y: 1,
        z: 0,
        color: '#3b82f6',
        shape: 'spawn',
        solid: true,
        locked: true,
        scale: [4, 1, 4],
        rotation: [0, 0, 0]
      };
      setBlocks([newSpawn]);
      setSelectedBlockId(newSpawn.id);
      setBaseplate({ color: '#22c55e', size: [100, 1, 100], visible: true });
    }
  };

  // Escape key support to easily leave or cancel selections
  useEffect(() => {
    const handleGlobalEsc = (e: KeyboardEvent) => {
      if (e.key === '[' || e.key === 'F9') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) {
          return;
        }
        if (isOwnerOrAdmin || mode === 'edit') {
          e.preventDefault();
          setShowDevConsole(prev => {
            const next = !prev;
            if (next && document.pointerLockElement) {
              try { document.exitPointerLock(); } catch {}
            }
            return next;
          });
        }
        return;
      }
      if (e.key === 'Escape') {
        if (showDevConsole) {
          setShowDevConsole(false);
          return;
        }
        if (isTesting) {
          setIsTesting(false);
        } else if (activePlayMode) {
          setShowHomeMenu(prev => !prev);
        } else {
          setSelectedBlockId(null);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalEsc);
    return () => window.removeEventListener('keydown', handleGlobalEsc);
  }, [isTesting, activePlayMode, isOwnerOrAdmin, mode, showDevConsole]);

  const selectHotbarSlot = useCallback((slotIdx: number) => {
    if (slotIdx <= 0 || slotIdx > backpack.length) {
      if (equippedTool) {
        dispatchToolUnequipped(equippedTool);
      }
      setEquippedTool(null);
      setActiveHotbar(0);
      return;
    }

    if (activeHotbar === slotIdx) {
      if (equippedTool) {
        dispatchToolUnequipped(equippedTool);
      }
      setEquippedTool(null);
      setActiveHotbar(0);
      return;
    }

    const target = backpack[slotIdx - 1];
    if (target) {
      if (equippedTool) {
        dispatchToolUnequipped(equippedTool);
      }
      dispatchToolEquipped(target);
      setEquippedTool(target);
      setActiveHotbar(slotIdx);
    }
  }, [backpack, equippedTool, activeHotbar]);

  // Keyboard 1-9 selection for hotbar tools in play mode
  useEffect(() => {
    const handleKeys = (e: KeyboardEvent) => {
      if (!activePlayMode) return;
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;

      const num = parseInt(e.key, 10);
      if (!isNaN(num) && num >= 1 && num <= 9) {
        selectHotbarSlot(num);
      }
    };
    window.addEventListener('keydown', handleKeys);
    return () => window.removeEventListener('keydown', handleKeys);
  }, [activePlayMode, selectHotbarSlot]);

  // Open / focus chat input with Enter or /
  useEffect(() => {
    const handleChatHotkey = (e: KeyboardEvent) => {
      if (!activePlayMode || isGuest) return;

      const activeEl = document.activeElement;
      const isTyping = !!(activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.hasAttribute('contenteditable')));

      if (isTyping) {
        if (e.key === 'Escape' && activeEl === chatInputRef.current) {
          chatInputRef.current?.blur();
        }
        return;
      }

      if (e.key === 'Enter' || e.key === '/') {
        e.preventDefault();
        chatInputRef.current?.focus();
      }
    };

    window.addEventListener('keydown', handleChatHotkey);
    return () => window.removeEventListener('keydown', handleChatHotkey);
  }, [activePlayMode, isGuest]);

  
  const preTestBlocksRef = useRef<Block[] | null>(null);
  const blocksRef = useRef(blocks);
  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);

  const initToolSession = useCallback((sourceBlocks: Block[]) => {
    const initialStarterTools = sourceBlocks.filter(
      b => ((b.parentId || '').toLowerCase() === 'initialitems' || (b.parentId || '').toLowerCase() === 'starterpack') &&
           b.type !== 'Script' && b.type !== 'Folder'
    );
    activeSession.playerBackpack = [...initialStarterTools];
    setBackpack([...initialStarterTools]);
    activeSession.onBackpackChange = (bp) => {
      setBackpack([...bp]);
    };
    activeSession.onEquippedToolChange = (tool) => {
      setEquippedTool(tool ? { ...tool } : null);
    };
    activeSession.onDropToolCallback = (tool) => {
      if (activeSession.isHostAuthority === false) {
        dispatchDropTool(tool);
        return;
      }
      const nextBp = (activeSession.playerBackpack || []).filter(b => b.id !== tool.id);
      activeSession.playerBackpack = nextBp;
      setBackpack([...nextBp]);
      if (activeSession.equippedTool?.id === tool.id) {
        dispatchToolUnequipped(tool);
        setEquippedTool(null);
        setActiveHotbar(0);
      }
      const pPos = activeSession.localPlayerState?.getPosition?.() || { x: 0, y: 2, z: 0 };
      const droppedBlock: Block = {
        ...tool,
        id: 'dropped_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        parentId: undefined,
        localOnly: undefined,
        isVirtual: undefined,
        x: pPos.x,
        y: Math.max(1, pPos.y),
        z: pPos.z - 2,
        pinned: false,
        anchored: false,
        solid: true,
        locked: false
      };
      blockApplierRef.current?.applyLocalMutation('add', droppedBlock);
      const ent = activeSession.wrappedBlocksMap.get(tool.id);
      if (ent && !ent._isDestroyed) {
        ent._fireEvent('dropped', activeSession.localPlayerInstance);
        ent._fireEvent('drop', activeSession.localPlayerInstance);
      }
    };

    setActiveHotbar(0);
    setEquippedTool(null);
  }, []);

  const setupFastVisualSync = useCallback(() => {
    activeSession.fastUpdateBlockVisual = (updatedBlock: Block, kind: 'transform' | 'visual') => {
      if (kind === 'transform') {
        blockApplierRef.current?.applyTransformLocally(
          updatedBlock.id,
          updatedBlock.x ?? 0,
          updatedBlock.y ?? 0,
          updatedBlock.z ?? 0,
          updatedBlock.rotation,
          { forceDynamic: true }
        );
        if (!isLocalOnlyBlock(updatedBlock) && computeHostAuthority() && p2pRef.current?.serverId) {
          queueXformEntry({
            id: updatedBlock.id,
            x: updatedBlock.x ?? 0,
            y: updatedBlock.y ?? 0,
            z: updatedBlock.z ?? 0,
            rx: updatedBlock.rotation?.[0],
            ry: updatedBlock.rotation?.[1],
            rz: updatedBlock.rotation?.[2]
          });
        }
      }
    };
  }, [queueXformEntry]);

  const safeCloneBlocks = (list: Block[]): Block[] => {
    if (typeof structuredClone === 'function') {
      try {
        return structuredClone(list);
      } catch {
        // Fallback if any runtime block carries a non-cloneable field
      }
    }
    return JSON.parse(JSON.stringify(list));
  };

  const reloadMap = useCallback(() => {
    if (isMultiplayerSession && !computeHostAuthority()) {
      if (p2pRef.current?.isDedicatedServer) {
        p2pRef.current.sendAdminCommand({ action: 'reload' });
      }
      return;
    }
    resetRuntimeSession();
    scriptReplicationService.clearClientExecutionHistory();
    blockApplierRef.current?.resetRevs();
    activeSession.isHostAuthority = computeHostAuthority();
    const sourceBlocks = preTestBlocksRef.current || game.mapData || [];
    const initialBlocks: Block[] = safeCloneBlocks(sourceBlocks);
    blocksRef.current = initialBlocks;
    setBlocks(initialBlocks);
    activeSession.localPlayerHealth = 100;
    notifyLocalHealth(100);
    setHealth(100);
    activeSession.respawnPlayerCallback?.();

    initToolSession(initialBlocks);
    setupFastVisualSync();

    const applyReloadBlockUpdate = (action: 'add' | 'update' | 'delete', updated: Block) => {
      blockApplierRef.current?.applyLocalMutation(action, updated);
    };

    const reloadMyUid = p2pRef.current?.getMyUid?.() || 'local_host';
    if (computeHostAuthority()) {
      playerStateStore.ensurePlayer(reloadMyUid, {
        health: 100,
        maxHealth: 100,
        walkSpeed: walkSpeedRef.current,
        scale: activeSession.localPlayerScale ?? 1,
        forceField: isLocalForceFieldVisible()
      });
    }
    const reloadPlayerApi = {
      getHealth: () => activeSession.localPlayerHealth ?? 100,
      setHealth: (h: number) => {
        activeSession.localPlayerHealth = h;
        notifyLocalHealth(h);
        setHealth(h);
        if (computeHostAuthority()) {
          playerStateStore.ensurePlayer(reloadMyUid, {
            health: h,
            maxHealth: activeSession.localPlayerMaxHealth ?? 100,
            walkSpeed: walkSpeedRef.current,
            scale: activeSession.localPlayerScale ?? 1
          });
          playerStateStore.setHealth(reloadMyUid, h);
        }
      },
      getWalkSpeed: () => walkSpeedRef.current,
      setWalkSpeed: (s: number) => {
        walkSpeedRef.current = s;
        if (computeHostAuthority()) {
          playerStateStore.ensurePlayer(reloadMyUid, {
            health: activeSession.localPlayerHealth ?? 100,
            maxHealth: activeSession.localPlayerMaxHealth ?? 100,
            walkSpeed: s,
            scale: activeSession.localPlayerScale ?? 1
          });
          playerStateStore.setWalkSpeed(reloadMyUid, s);
        }
      }
    };

    createGameApi(
      initialBlocks,
      applyReloadBlockUpdate,
      () => {},
      resolvedDisplayNameRef.current,
      reloadPlayerApi
    );

    activeSession.runTouchScript = (scriptBlock: Block, targetPlayer: any) => {
      if (!scriptBlock?.source) return;
      const prevPlayer = activeSession._currentExecutingPlayer;
      activeSession._currentExecutingPlayer = targetPlayer || activeSession.localPlayerInstance;
      try {
        runLuaScript(
          scriptBlock.source,
          blocksRef.current,
          applyReloadBlockUpdate,
          () => {},
          resolvedDisplayNameRef.current,
          reloadPlayerApi,
          scriptBlock,
          'touch'
        );
      } catch (e) {
        console.error("Touch script error on reload:", e);
      } finally {
        activeSession._currentExecutingPlayer = prevPlayer;
      }
    };

    const globalScripts = initialBlocks.filter(
      (b: Block) => b.type === 'Script' || Boolean(b.source)
    );
    globalScripts.forEach((scriptBlock: Block) => {
      if (scriptBlock.source) {
        if (!shouldRunScriptOnStartup(scriptBlock, initialBlocks, scriptBlock.source)) {
          return;
        }
        const parentPart = scriptBlock.type === 'Script'
          ? (initialBlocks.find((b: Block) => b.id === scriptBlock.parentId) || scriptBlock)
          : scriptBlock;
        const { scope, hasHtml } = classifyScriptExecution(scriptBlock, initialBlocks, scriptBlock.source);
        if (scope === 'server' && activeSession.isHostAuthority === false) {
          if (hasHtml) {
            mountGuiHtmlFromSource(scriptBlock.source, scriptBlock.id);
          }
          return;
        }
        try {
          if (!activeSession.initializedBlockScripts) activeSession.initializedBlockScripts = new Set();
          activeSession.initializedBlockScripts.add(`script:${scriptBlock.id}`);
          if (parentPart?.id) activeSession.initializedBlockScripts.add(`part:${parentPart.id}`);
          runLuaScript(
            scriptBlock.source,
            initialBlocks,
            applyReloadBlockUpdate,
            () => {},
            resolvedDisplayNameRef.current,
            reloadPlayerApi,
            scriptBlock,
            'none'
          );
        } catch (e) {
          console.error("Global script error on reload:", e);
        }
      }
    });
    dispatchMapLoaded();
  }, [game.mapData, initToolSession, setupFastVisualSync]);

  useEffect(() => {
    activeSession.reloadCallback = reloadMap;
    return () => {
      activeSession.reloadCallback = undefined;
    };
  }, [reloadMap]);

  // Run global scripts on play start & reset session
  useEffect(() => {
    if (activePlayMode) {
      // Wait for P2P handshake & authoritative Host INIT before running runtime scripts in multiplayer
      if (isMultiplayerSession && !p2pReady) {
        clientScriptsReadyRef.current = false;
        return;
      }

      const currentBlocks = blocksRef.current;
      if (mode === 'edit') {
        preTestBlocksRef.current = safeCloneBlocks(currentBlocks);
      }
      const isNonHostClient = Boolean(isMultiplayerSession && !computeHostAuthority());
      const preservedClientSnapshot = isNonHostClient ? playerStateStore.getSnapshot() : null;
      const preservedTeams = isNonHostClient ? preservedInitTeamsRef.current : null;
      const preservedLighting = isNonHostClient ? preservedInitLightingRef.current : null;

      clientScriptsReadyRef.current = false;
      resetRuntimeSession();
      activeSession.isRuntimeActive = true;
      activeSession.getLiveBlocks = () => blocksRef.current;

      if (preservedTeams && preservedTeams.length > 0) {
        syncRemoteTeamsList(preservedTeams);
      }
      if (preservedLighting) {
        syncRemoteLighting(preservedLighting);
      }
      if (preservedClientSnapshot && Object.keys(preservedClientSnapshot).length > 0) {
        playerStateStore.loadSnapshot(preservedClientSnapshot);
      }
      initToolSession(currentBlocks);
      setupFastVisualSync();

      const applyRuntimeBlockUpdate = (action: 'add' | 'update' | 'delete', updated: Block) => {
        blockApplierRef.current?.applyLocalMutation(action, updated);
      };

      const startupMyUid = p2pRef.current?.getMyUid?.() || 'local_host';
      if (computeHostAuthority()) {
        playerStateStore.ensurePlayer(startupMyUid, {
          health: activeSession.localPlayerHealth ?? health,
          maxHealth: activeSession.localPlayerMaxHealth ?? 100,
          walkSpeed: walkSpeedRef.current,
          scale: activeSession.localPlayerScale ?? 1,
          forceField: isLocalForceFieldVisible()
        });
      }
      const runtimePlayerApi = {
        getHealth: () => activeSession.localPlayerHealth ?? health,
        setHealth: (h: number) => {
          activeSession.localPlayerHealth = h;
          notifyLocalHealth(h);
          setHealth(h);
          if (computeHostAuthority()) {
            playerStateStore.ensurePlayer(startupMyUid, {
              health: h,
              maxHealth: activeSession.localPlayerMaxHealth ?? 100,
              walkSpeed: walkSpeedRef.current,
              scale: activeSession.localPlayerScale ?? 1
            });
            playerStateStore.setHealth(startupMyUid, h);
          }
        },
        getWalkSpeed: () => walkSpeedRef.current,
        setWalkSpeed: (s: number) => {
          walkSpeedRef.current = s;
          if (computeHostAuthority()) {
            playerStateStore.ensurePlayer(startupMyUid, {
              health: activeSession.localPlayerHealth ?? health,
              maxHealth: activeSession.localPlayerMaxHealth ?? 100,
              walkSpeed: s,
              scale: activeSession.localPlayerScale ?? 1
            });
            playerStateStore.setWalkSpeed(startupMyUid, s);
          }
        }
      };

      // Initialize runtime Game API & entity wrappers for all players (Host & Client)
      createGameApi(
        currentBlocks,
        applyRuntimeBlockUpdate,
        (_msg) => {},
        resolvedDisplayNameRef.current,
        runtimePlayerApi
      );

      // Reconcile authoritative Host player state + remote players after resetRuntimeSession() + createGameApi()
      if (isNonHostClient && p2pRef.current) {
        p2pRef.current.remotePlayers.forEach((rp) => {
          if (rp && rp.uid && rp.uid !== startupMyUid) {
            playerRegistry.upsertRemote(rp, createRemotePlayerProxy);
          }
        });
        const myAuthState = playerStateStore.getState(startupMyUid);
        if (myAuthState) {
          activeSession.localPlayerHealth = myAuthState.health;
          notifyLocalHealth(myAuthState.health);
          setHealth(myAuthState.health);
          activeSession.localPlayerMaxHealth = myAuthState.maxHealth;
          walkSpeedRef.current = myAuthState.walkSpeed;
          activeSession.localPlayerScale = myAuthState.scale;
          activeSession.serverForceFieldActive = Boolean(myAuthState.forceField);
          activeSession.leaderstats = { ...myAuthState.leaderstats };
          setLeaderstats({ ...myAuthState.leaderstats });
          if (myAuthState.teamName) {
            const teamObj = activeSession.teamsMap?.get(myAuthState.teamName);
            activeSession.localPlayerTeam = teamObj;
            setCurrentTeam(teamObj);
          }
        }
      }

      activeSession.runTouchScript = (scriptBlock: Block, targetPlayer: any) => {
        if (!scriptBlock?.source || activeSession.isRuntimeActive === false) return;
        const prevPlayer = activeSession._currentExecutingPlayer;
        activeSession._currentExecutingPlayer = targetPlayer || activeSession.localPlayerInstance;
        try {
          runLuaScript(
            scriptBlock.source,
            blocksRef.current,
            applyRuntimeBlockUpdate,
            (_msg) => {},
            resolvedDisplayNameRef.current,
            runtimePlayerApi,
            scriptBlock,
            'touch'
          );
        } catch (e) {
          console.error("Touch script error:", e);
        } finally {
          activeSession._currentExecutingPlayer = prevPlayer;
        }
      };

      const globalScripts = currentBlocks.filter(
        b => b.type === 'Script' || Boolean(b.source)
      );
      globalScripts.forEach(scriptBlock => {
        if (scriptBlock.source) {
          if (!shouldRunScriptOnStartup(scriptBlock, currentBlocks, scriptBlock.source)) {
            return;
          }
          const parentPart = scriptBlock.type === 'Script'
            ? (currentBlocks.find(b => b.id === scriptBlock.parentId) || scriptBlock)
            : scriptBlock;

          const { scope, hasHtml } = classifyScriptExecution(scriptBlock, currentBlocks, scriptBlock.source);
          if (scope === 'server' && activeSession.isHostAuthority === false) {
            // Non-host clients mount @HTML declared in server scripts locally, without running server Lua
            if (hasHtml) {
              mountGuiHtmlFromSource(scriptBlock.source, scriptBlock.id);
            }
            return;
          }

          try {
            if (!activeSession.initializedBlockScripts) activeSession.initializedBlockScripts = new Set();
            activeSession.initializedBlockScripts.add(`script:${scriptBlock.id}`);
            if (parentPart?.id) activeSession.initializedBlockScripts.add(`part:${parentPart.id}`);
            runLuaScript(
              scriptBlock.source,
              currentBlocks,
              applyRuntimeBlockUpdate,
              (_msg) => {},
              resolvedDisplayNameRef.current,
              runtimePlayerApi,
              scriptBlock,
              'none'
            );
          } catch (e) {
            console.error("Global script error:", e);
          }
        }
      });

      // Replay any initial Host GUI & ScriptReplication state received during INIT after resetRuntimeSession()
      if (activeSession.isHostAuthority === false && pendingInitialGuiStateRef.current) {
        const initGui = pendingInitialGuiStateRef.current;
        initGui.htmlMounts?.forEach((m: any) =>
          applyGuiSyncMessage({ op: 'mountHtml', args: [m.id, m.html] })
        );
        initGui.ops?.forEach((o: any) => applyGuiSyncMessage(o));
        pendingInitialGuiStateRef.current = null;
      }
      if (activeSession.isHostAuthority === false && pendingInitialScriptReplicationRef.current) {
        scriptReplicationService.applySnapshot(pendingInitialScriptReplicationRef.current);
        pendingInitialScriptReplicationRef.current = null;
      }

      clientScriptsReadyRef.current = true;
      if (pendingClientNetMsgsRef.current.length > 0) {
        const queuedMsgs = pendingClientNetMsgsRef.current.splice(0, pendingClientNetMsgsRef.current.length);
        queuedMsgs.forEach((m) => {
          dispatchNetworkMessage(m.senderName, m.name, m.data, m.senderUid);
        });
      }
      if (pendingClientSoundSyncRef.current.length > 0 && applySoundSyncRef.current) {
        const queuedSounds = pendingClientSoundSyncRef.current.splice(0, pendingClientSoundSyncRef.current.length);
        queuedSounds.forEach((sData) => {
          applySoundSyncRef.current?.(sData);
        });
      }

      dispatchMapLoaded();
    } else {
      clientScriptsReadyRef.current = false;
      activeSession.isRuntimeActive = false;
      activeSession.fastUpdateBlockVisual = undefined;
      activeSession.getLiveBlocks = undefined;
      pendingInitialGuiStateRef.current = null;
      pendingInitialScriptReplicationRef.current = null;
      pendingClientNetMsgsRef.current = [];
      pendingClientSoundSyncRef.current = [];
      applySoundSyncRef.current = null;
      remoteOwnedToolsRef.current.clear();
      remoteCoilPrevSpeedRef.current.clear();
      remoteForceFieldTimersRef.current.forEach((t) => clearTimeout(t));
      remoteForceFieldTimersRef.current.clear();
      preservedInitTeamsRef.current = null;
      preservedInitLightingRef.current = null;
      clientSyncedAudiosRef.current.forEach((rec) => {
        rec.cancelPlay = true;
        cancelPendingAudio(rec.audio);
        rec.audio.pause();
        rec.audio.src = '';
      });
      clientSyncedAudiosRef.current.clear();
      resetRuntimeSession();
      cancelAllPendingAudio();
      scriptReplicationService.clearClientExecutionHistory();
      scriptReplicationService.reset();
      setInGameNotifications([]);
      setFriendPopupRequest(null);
      setEquippedTool(null);
      setBackpack([]);
      setActiveHotbar(0);
      if (mode === 'edit' && preTestBlocksRef.current) {
        setBlocks(preTestBlocksRef.current);
        preTestBlocksRef.current = null;
        setHealth(100);
      }
    }
  }, [activePlayMode, mode, initToolSession, setupFastVisualSync, isMultiplayerSession, serverId, p2pReady]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeSession.isMultiplayerPlay = false;
      clientScriptsReadyRef.current = false;
      pendingClientNetMsgsRef.current = [];
      pendingClientSoundSyncRef.current = [];
      applySoundSyncRef.current = null;
      remoteOwnedToolsRef.current.clear();
      remoteCoilPrevSpeedRef.current.clear();
      remoteForceFieldTimersRef.current.forEach((t) => clearTimeout(t));
      remoteForceFieldTimersRef.current.clear();
      pendingInitialGuiStateRef.current = null;
      pendingInitialScriptReplicationRef.current = null;
      clientSyncedAudiosRef.current.forEach((rec) => {
        rec.cancelPlay = true;
        cancelPendingAudio(rec.audio);
        rec.audio.pause();
        rec.audio.src = '';
      });
      clientSyncedAudiosRef.current.clear();
      if (p2pRef.current) {
        try {
          p2pRef.current.destroy();
        } catch {}
        p2pRef.current = null;
      }
      resetRuntimeSession();
      cancelAllPendingAudio();
      scriptReplicationService.reset();
    };
  }, []);

  const equippedToolRef = useRef<Block | null>(equippedTool);
  equippedToolRef.current = equippedTool;

  // Global mouse & keyboard dispatchers in play mode
  useEffect(() => {
    if (!activePlayMode) return;

    const isTyping = () => {
      const activeEl = document.activeElement;
      return !!(activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.hasAttribute('contenteditable')));
    };

    const isHudUiEvent = (target: EventTarget | null): boolean => {
      if (document.pointerLockElement) return false;
      if (!(target instanceof Element)) return false;
      return Boolean(
        target.closest(
          'button, a, input, textarea, select, [role="button"], [role="dialog"], [contenteditable], #guiOverlayContainer, #homeMenuOverlay, #homeMenuIcon, #chatContainer, #chatBarContainer, #leaderboard, #backpackContainer, #hotbarContainer, #helpBox, #reportOverlay, #settingsOverlay, [data-hud-interactive]'
        )
      );
    };

    const handleGlobalMouseDown = (e: MouseEvent) => {
      if (isTyping()) return;
      if (isHudUiEvent(e.target)) return;
      dispatchInputMouseDown(e.button);

      const currentTool = equippedToolRef.current;
      // Tool activation for equipped hotbar item on primary click
      if (e.button === 0 && currentTool) {
        dispatchToolActivated(currentTool);
      } else if (document.pointerLockElement && (!currentTool || e.button !== 0)) {
        const ray = (activeSession as any).getCameraRay?.(window.innerWidth / 2, window.innerHeight / 2);
        if (ray && (activeSession as any).World?.raycast) {
          const hit = (activeSession as any).World.raycast(
            ray.origin,
            ray.direction,
            256,
            {
              ignoreNonSolid: false,
              ignoreInvisible: true,
              ignore: activeSession.localPlayerInstance ? [activeSession.localPlayerInstance] : []
            }
          );
          const hitTarget = hit?.instance || hit?.entity || hit?.part;
          if (hit && hitTarget && !hitTarget._isDestroyed) {
            const bid = hitTarget._id || hitTarget.id;
            if (bid) {
              const pt = hit.position ? { x: hit.position.x, y: hit.position.y, z: hit.position.z } : undefined;
              dispatchEntityMouseDown(bid, pt, e.button);
            }
          }
        }
      }
    };

    const handleGlobalMouseUp = (e: MouseEvent) => {
      if (isHudUiEvent(e.target)) return;
      dispatchInputMouseUp(e.button);
      const currentTool = equippedToolRef.current;
      if (e.button === 0 && currentTool) {
        dispatchToolDeactivated(currentTool);
      } else if (document.pointerLockElement && (!currentTool || e.button !== 0)) {
        const ray = (activeSession as any).getCameraRay?.(window.innerWidth / 2, window.innerHeight / 2);
        if (ray && (activeSession as any).World?.raycast) {
          const hit = (activeSession as any).World.raycast(
            ray.origin,
            ray.direction,
            256,
            {
              ignoreNonSolid: false,
              ignoreInvisible: true,
              ignore: activeSession.localPlayerInstance ? [activeSession.localPlayerInstance] : []
            }
          );
          const hitTarget = hit?.instance || hit?.entity || hit?.part;
          if (hit && hitTarget && !hitTarget._isDestroyed) {
            const bid = hitTarget._id || hitTarget.id;
            if (bid) {
              const pt = hit.position ? { x: hit.position.x, y: hit.position.y, z: hit.position.z } : undefined;
              dispatchEntityMouseUp(bid, pt, e.button);
              if (e.button === 0) {
                dispatchEntityClick(bid, pt, e.button);
              }
            }
          }
        }
      }
    };

    const handleGlobalMouseMove = (e: MouseEvent) => {
      dispatchInputMouseMove(e.clientX, e.clientY);
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (isTyping()) return;

      const currentTool = equippedToolRef.current;
      // Drop tool hotkey: Q or Backspace
      if ((e.key === 'q' || e.key === 'Q' || e.key === 'Backspace') && currentTool) {
        e.preventDefault();
        dispatchDropTool(currentTool);
        return;
      }

      dispatchKeyDown(e.key);
    };

    const handleGlobalKeyUp = (e: KeyboardEvent) => {
      if (isTyping()) return;
      dispatchKeyUp(e.key);
    };

    window.addEventListener('mousedown', handleGlobalMouseDown);
    window.addEventListener('mouseup', handleGlobalMouseUp);
    window.addEventListener('mousemove', handleGlobalMouseMove);
    window.addEventListener('keydown', handleGlobalKeyDown);
    window.addEventListener('keyup', handleGlobalKeyUp);

    return () => {
      window.removeEventListener('mousedown', handleGlobalMouseDown);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
      window.removeEventListener('mousemove', handleGlobalMouseMove);
      window.removeEventListener('keydown', handleGlobalKeyDown);
      window.removeEventListener('keyup', handleGlobalKeyUp);
    };
  }, [activePlayMode]);

  const { renderableBlocks, childImagesByParent } = useMemo(() => {
    const imgs = new Map<string, Block[]>();
    const vis: Block[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === 'Image') {
        if (b.parentId) {
          const list = imgs.get(b.parentId);
          if (list) list.push(b);
          else imgs.set(b.parentId, [b]);
        }
        continue;
      }
      if (
        b.type === 'Folder' ||
        b.type === 'Script' ||
        b.type === 'Sound' ||
        b.parentId === 'InitialItems' ||
        b.parentId === 'GuiScripts' ||
        b.parentId === 'InitialScripts'
      ) {
        continue;
      }
      vis.push(b);
    }
    return { renderableBlocks: vis, childImagesByParent: imgs };
  }, [blocks]);

  const { expandedSelectedBlocks, expandedSelectedSet } = useMemo(() => {
    const activeSelectedIds = selectedBlockIds.length > 0 ? selectedBlockIds : (selectedBlockId ? [selectedBlockId] : []);
    const expanded = getExpandedBlocksWithChildren(blocks, activeSelectedIds);
    return {
      expandedSelectedBlocks: expanded,
      expandedSelectedSet: new Set(expanded.map(b => b.id))
    };
  }, [blocks, selectedBlockIds, selectedBlockId]);

  const prevInstancedBlocksRef = useRef<Block[]>([]);
  const prevIndividualBlocksRef = useRef<Block[]>([]);

  const { instancedBlocks, individualBlocks } = useMemo(() => {
    const inst: Block[] = [];
    const indiv: Block[] = [];

    for (let i = 0; i < renderableBlocks.length; i++) {
      const b = renderableBlocks[i];
      const eligible = canInstanceBlock(b, {
        hasChildImages: childImagesByParent.has(b.id),
        isSelected: expandedSelectedSet.has(b.id),
        activePlayMode,
        isPinned: isBlockPinned(b)
      });
      if (eligible) inst.push(b);
      else indiv.push(b);
    }

    // Preserve referential identity for unchanged instanced batches so dragging selected blocks never rebuilds chunks
    const prevInst = prevInstancedBlocksRef.current;
    let finalInst = inst;
    if (prevInst.length === inst.length) {
      let same = true;
      for (let i = 0; i < inst.length; i++) {
        if (prevInst[i] !== inst[i]) {
          same = false;
          break;
        }
      }
      if (same) finalInst = prevInst;
    }
    prevInstancedBlocksRef.current = finalInst;

    const prevIndiv = prevIndividualBlocksRef.current;
    let finalIndiv = indiv;
    if (prevIndiv.length === indiv.length) {
      let same = true;
      for (let i = 0; i < indiv.length; i++) {
        if (prevIndiv[i] !== indiv[i]) {
          same = false;
          break;
        }
      }
      if (same) finalIndiv = prevIndiv;
    }
    prevIndividualBlocksRef.current = finalIndiv;

    return { instancedBlocks: finalInst, individualBlocks: finalIndiv };
  }, [renderableBlocks, childImagesByParent, expandedSelectedSet, activePlayMode]);

  return (
    <div className={`${mode === 'edit' ? 'win7' : ''} fixed inset-0 z-50 bg-[#072448] flex flex-col font-sans select-none overflow-hidden text-black w-full h-full min-w-0 min-h-0`}>
      
      {/* FULLSCREEN REAL LOADING SCREEN (World load time + 2 extra seconds) */}
      {loadingScreenVisible && (
        <div 
          className={`fixed inset-0 z-[99999] transition-opacity duration-500 pointer-events-auto ${
            loadingScreenFading ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <GameLoadingScreen
            title={game.title}
            creatorName={(game as any).creatorDisplayName || (game as any).creatorName || game.creator}
            creatorId={game.creatorId}
            onLeave={onLeave}
          />
        </div>
      )}

      {/* IN-GAME ERROR NOTIFICATION RECTANGLE */}
      {gameError && (
        <div 
          id="inGameErrorBanner"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-[1900] bg-[#e02424] text-white shadow-xl px-6 py-2.5 rounded-md select-none font-sans text-center max-w-[90vw] md:max-w-md pointer-events-auto border border-red-400/40"
        >
          <div className="text-center font-bold text-sm md:text-[15px] tracking-wide text-white drop-shadow-xs leading-snug">
            {gameError.message}
          </div>
        </div>
      )}

      <div className={mode === 'edit' ? "window" : ""} style={mode === 'edit' ? { width: '100%', height: '100%', display: 'flex', flexDirection: 'column', borderRadius: 0, border: 'none', margin: 0, padding: 0, minWidth: 0, minHeight: 0 } : { width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
        
        {/* WINDOW BODY */}
        <div className={mode === 'edit' ? "window-body flex-1 flex flex-col overflow-hidden min-w-0 min-h-0" : "flex-1 flex flex-col overflow-hidden min-w-0 min-h-0"} style={mode === 'edit' ? { margin: 0, padding: 0 } : undefined}>
          
          {/* TOP MENU BAR (Windows 7 MenuBar via 7.css) */}
          {mode === 'edit' && (
            <div className="win7 relative border-b border-[#ababab] select-none z-[100]" style={{ fontFamily: "'Segoe UI', Tahoma, sans-serif", fontSize: '11px' }}>
              {/* File Input Elements */}
              <input 
                type="file" 
                ref={localFileInputRef} 
                accept=".brkp,.json" 
                onChange={handleOpenLocalFile} 
                style={{ display: 'none' }} 
              />
              <input 
                type="file" 
                ref={modelFileInputRef} 
                accept=".brkm,.json" 
                onChange={handleImportModelFile} 
                style={{ display: 'none' }} 
              />
              <input 
                type="file" 
                ref={luaFileInputRef} 
                accept=".lua,.txt" 
                onChange={handleRunLuaFile} 
                style={{ display: 'none' }} 
              />

              <ul role="menubar" className="can-hover">
                {/* File */}
                <li role="menuitem" tabIndex={0} aria-haspopup="true">
                  File
                  <ul role="menu">
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); handleNewMap(); }}>
                        New
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); localFileInputRef.current?.click(); }}>
                        Open <span>Ctrl+O</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); handleSaveMap(); }}>
                        Save <span>Ctrl+S</span>
                      </a>
                    </li>
                    <li role="menuitem" className="has-divider">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); handleSaveLocal(); }}>
                        Save As... <span>Ctrl+Shift+S</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); modelFileInputRef.current?.click(); }}>
                        Import Model...
                      </a>
                    </li>
                    <li role="menuitem" className="has-divider">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); handleSaveModel(); }}>
                        Save Model...
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); onLeave(); }}>
                        Exit
                      </a>
                    </li>
                  </ul>
                </li>

                {/* Edit */}
                <li role="menuitem" tabIndex={0} aria-haspopup="true">
                  Edit
                  <ul role="menu">
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setActiveTool('select'); }}>
                        Select Tool <span>1</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setActiveTool('move'); }}>
                        Move Tool <span>2</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setActiveTool('grow'); }}>
                        Resize Tool <span>3</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setActiveTool('rotate'); }}>
                        Rotate Tool <span>4</span>
                      </a>
                    </li>
                    <li role="menuitem" className="has-divider">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setActiveTool('script'); }}>
                        Script Tool <span>5</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { 
                        e.preventDefault(); 
                        (document.activeElement as HTMLElement)?.blur(); 
                        const idToDelete = selectedBlockId || (selectedBlockIds.length > 0 ? selectedBlockIds[0] : null);
                        if (idToDelete) handleDeleteBlock(idToDelete); 
                      }}>
                        Delete <span>Del</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { 
                        e.preventDefault(); 
                        (document.activeElement as HTMLElement)?.blur(); 
                        setSelectedBlockIds(blocks.map(b => b.id)); 
                      }}>
                        Select All <span>Ctrl+A</span>
                      </a>
                    </li>
                  </ul>
                </li>


                {/* Run */}
                <li role="menuitem" tabIndex={0} aria-haspopup="true">
                  Run
                  <ul role="menu">
                    {!isTesting ? (
                      <li role="menuitem">
                        <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setActiveTab('viewport'); setIsTesting(true); }}>
                          Play Solo <span>F5</span>
                        </a>
                      </li>
                    ) : (
                      <li role="menuitem">
                        <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setIsTesting(false); }}>
                          Stop Test <span>Shift+F5</span>
                        </a>
                      </li>
                    )}
                    <li role="menuitem" className="has-divider">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); luaFileInputRef.current?.click(); }}>
                        Run Script... <span>Lua</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { 
                        e.preventDefault(); 
                        (document.activeElement as HTMLElement)?.blur(); 
                        setShowDevConsole(prev => {
                          const next = !prev;
                          if (next && document.pointerLockElement) {
                            try { document.exitPointerLock(); } catch {}
                          }
                          return next;
                        }); 
                      }}>
                        Developer Console <span>F9</span>
                      </a>
                    </li>
                    <li role="menuitem">
                      <a href="#menubar" onClick={(e) => { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); handleCreateThumbnail(); }}>
                        Create Thumbnail
                      </a>
                    </li>
                  </ul>
                </li>
              </ul>
            </div>
          )}

          {/* WINDOW RIBBON / TOOLBAR */}
          {mode === 'edit' && (
            <div className="flex items-center gap-3 bg-[#f0f0f0] border-b border-[#ababab] p-2 select-none overflow-x-auto min-w-0 shrink-0" style={{ minHeight: '84px' }}>
              {/* Group: Tools */}
              <fieldset className="flex items-center gap-2 m-0 p-1.5 shrink-0" style={{ minHeight: '68px', border: '1px solid #c0c0c0', borderRadius: '3px' }}>
                <legend style={{ fontSize: '9px', padding: '0 4px', color: '#555' }}>Tools</legend>
                <div className="flex items-center gap-1.5">
                  <button 
                    onClick={() => setActiveTool('select')}
                    className={`flex flex-col items-center justify-center p-1 w-[56px] h-[52px] ${activeTool === 'select' ? 'active' : ''}`}
                    style={{ fontSize: '10px' }}
                  >
                    <MousePointer2 size={18} className="stroke-[2.5] mb-0.5" />
                    <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold' }}>Select</span>
                  </button>

                  <button 
                    onClick={() => setActiveTool('move')}
                    className={`flex flex-col items-center justify-center p-1 w-[56px] h-[52px] ${activeTool === 'move' ? 'active' : ''}`}
                    style={{ fontSize: '10px' }}
                  >
                    <Move size={18} className="stroke-[2.5] mb-0.5" />
                    <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold' }}>Move</span>
                  </button>
                  
                  <button 
                    onClick={() => setActiveTool('grow')}
                    className={`flex flex-col items-center justify-center p-1 w-[56px] h-[52px] ${activeTool === 'grow' ? 'active' : ''}`}
                    style={{ fontSize: '10px' }}
                  >
                    <Maximize size={18} className="stroke-[2.5] mb-0.5" />
                    <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold' }}>Resize</span>
                  </button>

                  <button 
                    onClick={() => setActiveTool('rotate')}
                    className={`flex flex-col items-center justify-center p-1 w-[56px] h-[52px] ${activeTool === 'rotate' ? 'active' : ''}`}
                    style={{ fontSize: '10px' }}
                  >
                    <RotateCw size={18} className="stroke-[2.5] mb-0.5" />
                    <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold' }}>Rotate</span>
                  </button>

                  <button 
                    onClick={() => setActiveTool('script')}
                    className={`flex flex-col items-center justify-center p-1 w-[56px] h-[52px] ${activeTool === 'script' ? 'active' : ''}`}
                    style={{ fontSize: '10px' }}
                  >
                    <FileCode size={18} className="stroke-[2.5] mb-0.5" />
                    <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold' }}>Script</span>
                  </button>
                </div>
              </fieldset>

              {/* Group: Test & Run */}
              <fieldset className="flex items-center gap-2 m-0 p-1.5 shrink-0" style={{ minHeight: '68px', border: '1px solid #c0c0c0', borderRadius: '3px' }}>
                <legend style={{ fontSize: '9px', padding: '0 4px', color: '#555' }}>Test</legend>
                <div className="flex items-center gap-1.5">
                  {!isTesting ? (
                    <button 
                      onClick={() => {
                        setActiveTab('viewport');
                        setIsTesting(true);
                      }}
                      className="flex flex-col items-center justify-center p-1 w-[56px] h-[52px] hover:bg-[#e0e0e0] cursor-pointer"
                      style={{ fontSize: '10px' }}
                    >
                      <Play size={18} className="text-[#006600] fill-[#006600] mb-0.5" />
                      <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold', color: '#006600' }}>Play</span>
                    </button>
                  ) : (
                    <button 
                      onClick={() => setIsTesting(false)}
                      className="flex flex-col items-center justify-center p-1 w-[56px] h-[52px] hover:bg-[#ffe0e0] cursor-pointer border border-red-400 bg-red-50 rounded-sm"
                      style={{ fontSize: '10px' }}
                    >
                      <Square size={18} className="text-red-600 fill-red-600 mb-0.5" />
                      <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold', color: '#cc0000' }}>
                        {language === 'pt' ? 'Parar' : 'Stop'}
                      </span>
                    </button>
                  )}

                  {/* Developer Console Button */}
                  <button 
                    onClick={() => {
                      setShowDevConsole(prev => {
                        const next = !prev;
                        if (next && document.pointerLockElement) {
                          try { document.exitPointerLock(); } catch {}
                        }
                        return next;
                      });
                    }}
                    className={`flex flex-col items-center justify-center p-1 w-[56px] h-[52px] cursor-pointer transition-colors ${
                      showDevConsole 
                        ? 'bg-[#3399ff] text-white active rounded-xs' 
                        : 'hover:bg-[#e0e0e0] text-[#333]'
                    }`}
                    style={{ fontSize: '10px' }}
                    title="Developer Console (F9 / [)"
                  >
                    <Terminal size={18} className={`${showDevConsole ? 'text-white' : 'text-[#7c3aed]'} mb-0.5`} />
                    <span style={{ fontSize: '8px', marginTop: '2px', fontWeight: 'bold', lineHeight: '1', textAlign: 'center' }}>
                      Console
                    </span>
                  </button>
                </div>
              </fieldset>

              {/* Group: Project Actions */}
              <fieldset className="flex items-center gap-2 m-0 p-1.5 shrink-0" style={{ minHeight: '68px', border: '1px solid #c0c0c0', borderRadius: '3px' }}>
                <legend style={{ fontSize: '9px', padding: '0 4px', color: '#555' }}>Project</legend>
                <div className="flex items-center gap-1.5">
                  <button 
                    onClick={handleSaveMap}
                    disabled={saving}
                    className="flex flex-col items-center justify-center p-1 w-[56px] h-[52px] bg-transparent border-0"
                    style={{ fontSize: '10px' }}
                  >
                    <Save size={18} className="text-[#333] mb-0.5" />
                    <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold' }}>{saving ? '...' : 'Save'}</span>
                  </button>
                  
                  <button 
                    onClick={handleNewMap}
                    className="flex flex-col items-center justify-center p-1 w-[56px] h-[52px] bg-transparent border-0"
                    style={{ fontSize: '10px' }}
                  >
                    <Plus size={18} className="text-[#a00] mb-0.5" />
                    <span style={{ fontSize: '9px', marginTop: '2px', fontWeight: 'bold', color: '#990000' }}>New</span>
                  </button>
                </div>
              </fieldset>
            </div>
          )}

          {/* DUAL INTERACTIVE WORKSPACE */}
          <div className="flex-1 flex overflow-hidden relative min-w-0 min-h-0 w-full h-full">

        {/* A. ELEMENTS TOOLBOX (Only in Studio Edit mode) */}
        {mode === 'edit' && (
          <aside className="w-60 max-w-[40%] bg-[#f0f0f0] border-r border-[#ababab] flex flex-col h-full shrink-0 select-none text-black overflow-hidden min-w-0 min-h-0">
            <div className="bg-[#e5e5e5] border-b border-[#ababab] text-[#333] px-2.5 py-1 text-[11px] font-bold flex items-center gap-1.5 shrink-0">
              <Layers size={11} className="text-[#555]" /> Elements Toolbox
            </div>
            
            <div className="flex-1 min-h-0 overflow-hidden bg-white flex flex-col">
              <Toolbox onInsert={handleInsertToolbox} />
            </div>

          </aside>
        )}

        {/* B. CENTRAL 3D VIEWPORT CONTAINER */}
        <main className="flex-1 relative h-full flex flex-col min-w-0 min-h-0 w-full overflow-hidden">
          
          {/* TABS */}
          {mode === 'edit' && (
            <div className="flex shrink-0 bg-[#e5e5e5] border-b border-[#ababab] overflow-x-auto min-w-0" style={{ minHeight: '26px' }}>
              {openTabs.map(tab => (
                 <div key={tab.id} onClick={() => setActiveTab(tab.id)} className={`px-3 py-1 text-[11px] font-bold cursor-pointer border-r border-[#ababab] flex gap-2 items-center shrink-0 ${activeTab === tab.id ? 'bg-white text-black' : 'text-gray-500 hover:bg-[#d0d0d0]'}`}>
                    {tab.type === 'script' ? <FileCode size={12}/> : <Layers size={12}/>}
                    {tab.name}
                    {tab.type === 'script' && (
                      <span 
                        className="ml-2 px-1 hover:bg-gray-300 rounded text-red-500" 
                        onClick={(e) => { 
                          e.stopPropagation(); 
                          setOpenTabs(tabs => tabs.filter(t => t.id !== tab.id)); 
                          setActiveTab('viewport'); 
                        }}
                      >x</span>
                    )}
                 </div>
              ))}
            </div>
          )}

          <div 
            ref={viewportRef}
            className="flex-1 relative w-full h-full canvas-container overflow-hidden min-w-0 min-h-0" 
            onMouseDown={handleViewportMouseDown}
            onMouseMove={handleViewportMouseMove}
            onMouseUp={handleViewportMouseUp}
            onContextMenu={(e) => {
              if (activePlayMode) return;
              e.preventDefault();
              setContextMenu({
                visible: true,
                x: e.clientX,
                y: e.clientY,
                targetBlockId: selectedBlockId,
                targetType: 'viewport'
              });
            }}
            style={{ 
              display: activeTab === 'viewport' ? 'flex' : 'none',
              flexDirection: 'column',
              position: 'relative',
              width: '100%',
              height: '100%',
              overflow: 'hidden',
              contain: 'paint layout',
              transform: 'translateZ(0)'
            }}
          >
            {/* GuiScript DHTML Overlay Container (Visible only while playing) */}
            <div 
              id="guiOverlayContainer" 
              style={{ 
                display: activePlayMode ? 'block' : 'none',
                position: 'absolute', 
                top: 0, 
                left: 0, 
                right: 0, 
                bottom: 0, 
                width: '100%', 
                height: '100%', 
                pointerEvents: 'none', 
                zIndex: 990, 
                overflow: 'hidden',
                contain: 'paint layout',
                transform: 'translateZ(0)'
              }} 
            />
            {/* Visual selection marquee rectangle */}
            {selectionBox && selectionBox.active && Math.abs(selectionBox.currentX - selectionBox.startX) > 4 && (
              <div 
                className="absolute pointer-events-none border border-[#3399ff] bg-[#3399ff]/25 z-[100]"
                style={{
                  left: Math.min(selectionBox.startX, selectionBox.currentX),
                  top: Math.min(selectionBox.startY, selectionBox.currentY),
                  width: Math.abs(selectionBox.currentX - selectionBox.startX),
                  height: Math.abs(selectionBox.currentY - selectionBox.startY)
                }}
              />
            )}

            <ErrorBoundary
              fallback={
                <div className="flex-1 flex flex-col items-center justify-center bg-[#181c24] text-white p-6 text-center z-10">
                  <div className="text-base font-bold mb-2">
                    {language === 'pt' ? 'Erro na renderização 3D' : '3D Viewport Error'}
                  </div>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="px-4 py-1.5 rounded bg-[#00a859] text-white text-sm font-semibold"
                  >
                    {language === 'pt' ? 'Recarregar' : 'Reload'}
                  </button>
                </div>
              }
            >
            <Canvas 
              shadows={{ type: THREE.PCFShadowMap }} 
              dpr={mode === 'edit' ? [1, 1.5] : [1, typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1]}
              gl={{ preserveDrawingBuffer: mode === 'edit', powerPreference: 'high-performance' }} 
              camera={{ position: [5, 10, 15], fov: 50 }}
              onCreated={({ gl }) => {
                try {
                  gl.domElement.style.touchAction = 'none';
                } catch {}
                gl.domElement.addEventListener('webglcontextlost', (e) => {
                  e.preventDefault();
                  if (document.pointerLockElement) document.exitPointerLock();
                  setGameError({
                    type: 'crash',
                    isFatal: true,
                    message: language === 'pt'
                      ? 'Ocorreu um erro inesperado e o jogo parou de funcionar'
                      : 'An unexpected error occurred and the game has stopped working'
                  });
                });
              }}
            >
            <BoxSelector 
              selectionBox={selectionBox} 
              blocks={blocks} 
              onSelectBlocks={handleSelectBlocksBatch} 
              activeTool={activeTool} 
            />
            {/* Dynamic scriptable lighting, fog, and sun environment */}
            <DynamicGameLighting />

            {/* Clouds/Sky Environment */}
            <Suspense fallback={null}>
              <Skybox />
            </Suspense>

            {/* Baseplate with Snapping Construction Grid */}
            <BaseplateGrid 
              visible={baseplate.visible} 
              color={baseplate.color} 
              size={baseplate.size as [number, number, number]}
              transparency={baseplate.transparency}
              isEditing={!activePlayMode}
              onClickBaseplate={handleAddBlock}
            />

            {/* Background & Ambient Sound Manager */}
            <GameSoundManager blocks={blocks} isGameActive={activePlayMode} />

            {/* Cannon-es Physics World Simulation Manager */}
            <PhysicsWorldManager
              blocks={blocks}
              baseplate={baseplate}
              activePlayMode={activePlayMode}
              meshRefsMap={meshRefsMap}
              instancedBatcherRef={instancedBatcherRef}
              remotePlayers={remotePlayers}
              p2pRef={p2pRef}
            />

            {/* Chunked Instanced Mesh Batcher for massive maps */}
            <InstancedBlockBatcher
              ref={instancedBatcherRef}
              blocks={instancedBlocks}
              isEditing={!activePlayMode}
              activeTool={activeTool}
              onSelect={handleSelectBlock}
              onUpdateBlock={handleBlockChange}
              onDeleteBlock={handleDeleteBlock}
              onReadyChange={setInstancedReady}
            />

            {/* Individual BlockMesh renderer for selected, dynamic, model, light, image, or complex blocks */}
            {individualBlocks.map(block => (
              <BlockMesh 
                key={block.id} 
                block={block}
                childImages={childImagesByParent.get(block.id)}
                isEditing={!activePlayMode}
                isSelected={expandedSelectedSet.has(block.id)}
                onSelect={handleSelectBlock}
                activeTool={activeTool}
                onUpdateBlock={handleBlockChange}
                onDeleteBlock={handleDeleteBlock}
                onRegisterMeshRef={registerMeshRef}
              />
            ))}

            {/* Selection Transform Gizmo for Move / Grow / Rotate */}
            {!activePlayMode && ['move', 'grow', 'rotate'].includes(activeTool) && expandedSelectedBlocks.length > 0 && (
              <SelectionTransformGizmo
                selectedBlocks={expandedSelectedBlocks}
                activeTool={activeTool as 'move' | 'grow' | 'rotate'}
                onUpdateBlocksBatch={handleUpdateBlocksBatch}
              />
            )}

            {/* Remote Multiplayer Players */}
            {activePlayMode && remotePlayers.map((rp, idx) => (
              <RemotePlayer3D key={rp.uid ? `rp_${rp.uid}` : `rp_${idx}`} player={rp} chatBubbles={chatBubbles[rp.uid] || []} />
            ))}

            {/* World / Part 3D Chat Bubbles (from Chat:Chat(part, ...)) */}
            {Object.values(worldChatBubbles).map(wb => (
              <group key={wb.id} position={wb.position}>
                <Html center occlude="blending" position={[0, 1.2, 0]}>
                  <div style={{
                    background: wb.color || 'white',
                    color: '#111',
                    padding: '6px 12px',
                    borderRadius: '12px',
                    fontSize: '14px',
                    fontWeight: 'bold',
                    whiteSpace: 'nowrap',
                    border: '1px solid #ccc',
                    boxShadow: '0 2px 4px rgba(0,0,0,0.25)',
                    position: 'relative'
                  }}>
                    {typeof wb.text === 'string' || typeof wb.text === 'number' ? wb.text : String(wb.text ?? '')}
                    <div style={{
                      position: 'absolute',
                      bottom: '-8px',
                      left: '50%',
                      marginLeft: '-8px',
                      width: '0',
                      height: '0',
                      borderLeft: '8px solid transparent',
                      borderRight: '8px solid transparent',
                      borderTop: `8px solid ${wb.color || 'white'}`
                    }} />
                  </div>
                </Html>
              </group>
            ))}

            {/* Active Character Controller with Player Mechanics */}
            {activePlayMode && (!isMultiplayerSession || (p2pReady && (blocks.length > 0 || baseplate.visible))) && (
              <PlayerController 
                game={{ ...game, mapData: blocks, baseplate }} 
                profile={profile} 
                health={health}
                setHealth={setHealth}
                walkSpeedRef={walkSpeedRef}
                shiftLock={isShiftLockActive}
                disabled={!!gameError}
                inputLocked={loadingScreenVisible && !loadingScreenFading}
                equippedTool={equippedTool}
                onPositionUpdate={(pos: any) => {
                  const now = Date.now();
                  const isTeleport = Boolean(pos?.isTeleport);
                  if (p2pRef.current?.isDedicatedServer && !isTeleport) {
                    return;
                  }
                  if (isTeleport || now - lastPosSendTimeRef.current > 50) {
                    lastPosSendTimeRef.current = now;
                    if (p2pRef.current) {
                      p2pRef.current.sendPosition(
                        pos.x,
                        pos.y,
                        pos.z,
                        pos.rotY,
                        pos.anim,
                        pos.vx,
                        pos.vy,
                        pos.vz,
                        {
                          equippedTool,
                          lastToolSwing: activeSession.localLastToolSwing,
                          isTeleport
                        }
                      );
                    }
                  }
                }}
                onBlockUpdate={(action, b) => {
                  blockApplierRef.current?.applyLocalMutation(action, b);
                }}
                onTrigger={() => {
                  // Output silenced per user request
                }}
              />
            )}

            <WorldLoadTracker
              worldAssetsReady={worldAssetsReady}
              p2pReady={p2pReady}
              activePlayMode={activePlayMode}
              expectedBlockCount={individualBlocks.length}
              instancedReady={instancedReady}
              meshRefsMap={meshRefsMap}
              onWorldReady={() => setIsWorldLoaded(true)}
            />

            {/* Orbit Camera helper */}
            <OrbitControls 
              makeDefault 
              enableDamping 
              enabled={!selectionBox?.active && !isShiftPressed && !gameError && !isShiftLockActive}
              maxPolarAngle={Math.PI / 2 - 0.05} 
              minDistance={2}
              maxDistance={50}
            />
          </Canvas>
          </ErrorBoundary>

          {/* C. HUD / OVERLAY SYSTEMS */}
          
          {/* Active Play/Test HUD Overlay */}
          {activePlayMode && (
            <ErrorBoundary
              fallback={
                <div className="absolute top-2 left-2 z-[2000] pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    style={{
                      backgroundColor: 'rgba(0,0,0,0.75)',
                      color: '#fff',
                      border: '1px solid rgba(255,255,255,0.3)',
                      borderRadius: '4px',
                      padding: '6px 12px',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    {language === 'pt' ? 'Recarregar HUD' : 'Reload HUD'}
                  </button>
                </div>
              }
            >
            <div id="gameContainer" className="absolute inset-0 select-none overflow-hidden pointer-events-none">
              {/* Shift Lock Reticle / Crosshair */}
              {isShiftLockActive && (
                <div 
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    pointerEvents: 'none',
                    zIndex: 1500,
                  }}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" style={{ filter: 'drop-shadow(0 0 2px rgba(0, 0, 0, 0.85))' }}>
                    <circle cx="12" cy="12" r="3" fill="none" stroke="white" strokeWidth="1.6" />
                    <line x1="12" y1="2" x2="12" y2="7" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
                    <line x1="12" y1="17" x2="12" y2="22" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
                    <line x1="2" y1="12" x2="7" y2="12" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
                    <line x1="17" y1="12" x2="22" y2="12" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </div>
              )}
              <style dangerouslySetInnerHTML={{ __html: `
                #healthBarContainer {
                    position: absolute;
                    bottom: ${showMobileControls ? '78px' : '50px'}; 
                    left: 50%; 
                    transform: translateX(-50%); 
                    width: 150px; 
                    height: 12px; 
                    background-color: #888;
                    z-index: 1000;
                    border-radius: 6px; 
                    overflow: hidden; 
                }
                #healthBar {
                    position: absolute;
                    left: 0; 
                    width: ${health}%; 
                    height: 100%;
                    background-color: ${health < 30 ? '#FF0000' : '#00FF00'}; 
                    transition: width 0.3s ease, background-color 0.5s ease;
                    border-radius: 6px; 
                }
                #homeMenuIcon {
                    position: absolute;
                    ${showMobileControls ? 'top: 12px;' : 'bottom: 30px;'}
                    left: 10px;
                    width: 48px; 
                    height: 48px; 
                    background-image: url('https://res.cloudinary.com/dpa0gyvup/image/upload/v1785609712/icon_menu_e5wp6v.png');
                    background-size: contain;
                    background-repeat: no-repeat;
                    z-index: 1300;
                    pointer-events: auto;
                    cursor: pointer;
                }
                #homeMenuOverlay {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                    width: 400px; 
                    max-width: 90vw;
                    max-height: 90vh;
                    overflow-y: auto;
                    background-color: rgba(80, 80, 80, 0.9); 
                    z-index: 2000;
                    padding: 20px; 
                    color: white;
                    font-family: 'Arial', sans-serif;
                    display: flex;
                    flex-direction: column; 
                    align-items: center;
                    pointer-events: auto;
                }
                #homeMenuOverlay h2 {
                    margin-top: 0;
                    margin-bottom: 20px; 
                    font-size: 28px; 
                    color: #FFFFFF;
                }
                .menuButton {
                    width: calc(100% - 40px); 
                    padding: 15px 0; 
                    margin-bottom: 10px; 
                    background-color: #000000; 
                    border: 2px solid #000000; 
                    color: #FFFFFF;
                    font-family: 'Arial', sans-serif;
                    font-size: 20px; 
                    text-align: center;
                    transition: background-color 0.2s, border-color 0.2s;
                    border-radius: 5px; 
                    pointer-events: auto;
                    cursor: pointer;
                }
                .menuButton:hover {
                    background-color: #000000; 
                    border-color: #FF0000; 
                }
                #closeHomeMenu {
                    position: absolute;
                    top: 10px;
                    right: 15px;
                    color: white;
                    font-size: 30px;
                    pointer-events: auto;
                    cursor: pointer;
                }
                #helpBox {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                    width: 450px;
                    max-width: 90vw;
                    max-height: 90vh;
                    overflow-y: auto;
                    background-color: rgba(80, 80, 80, 0.9);
                    z-index: 2000;
                    padding: 20px;
                    color: white;
                    font-family: 'Arial', sans-serif;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    pointer-events: auto;
                    border-radius: 4px;
                }
                #helpBox h2 {
                    margin-top: 0;
                    margin-bottom: 20px;
                    font-size: 28px;
                    color: #FFFFFF;
                }
                #closeHelp {
                    position: absolute;
                    top: 10px;
                    right: 15px;
                    color: white;
                    font-size: 30px;
                    pointer-events: auto;
                    cursor: pointer;
                }
                .helpTabHeader {
                    display: flex;
                    justify-content: center;
                    gap: 8px;
                    width: calc(100% - 20px);
                    margin-bottom: 15px;
                }
                .helpTabBtn {
                    background-color: #000000;
                    color: #ffffff;
                    border: 1px solid #555555;
                    padding: 6px 12px;
                    font-size: 14px;
                    cursor: pointer;
                    font-family: 'Arial', sans-serif;
                    border-radius: 3px;
                    transition: background-color 0.2s, border-color 0.2s;
                }
                .helpTabBtn.active {
                    background-color: #0066cc;
                    border-color: #3399ff;
                    font-weight: bold;
                }
                .helpRow {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    width: calc(100% - 40px);
                    margin-bottom: 12px;
                    font-size: 16px;
                    border-bottom: 1px solid rgba(255, 255, 255, 0.2);
                    padding-bottom: 6px;
                }
                .helpRow .helpKey {
                    font-weight: bold;
                    color: #ffffff;
                }
                .helpRow .helpVal {
                    color: #e0e0e0;
                }

                #reportOverlay {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                    width: 450px;
                    max-width: 90vw;
                    max-height: 90vh;
                    overflow-y: auto;
                    background-color: rgba(80, 80, 80, 0.9);
                    z-index: 2000;
                    padding: 20px;
                    color: white;
                    font-family: 'Arial', sans-serif;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    pointer-events: auto;
                    border-radius: 4px;
                }
                #reportOverlay h2 {
                    margin-top: 0;
                    margin-bottom: 20px;
                    font-size: 28px;
                    color: #FFFFFF;
                }
                #closeReport {
                    position: absolute;
                    top: 10px;
                    right: 15px;
                    color: white;
                    font-size: 30px;
                    pointer-events: auto;
                    cursor: pointer;
                }
                .reportRow {
                    display: flex;
                    flex-direction: column;
                    width: calc(100% - 40px);
                    margin-bottom: 15px;
                }
                .reportRow label {
                    font-size: 16px;
                    margin-bottom: 5px;
                    font-weight: bold;
                    color: #ffffff;
                }
                .reportRow select, .reportRow input, .reportRow textarea {
                    width: 100%;
                    padding: 8px 10px;
                    font-size: 16px;
                    background-color: #000000;
                    color: white;
                    border: 1px solid #555;
                    border-radius: 4px;
                    box-sizing: border-box;
                    font-family: 'Arial', sans-serif;
                }
                #settingsOverlay {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                    width: 400px;
                    max-width: 90vw;
                    max-height: 90vh;
                    overflow-y: auto;
                    background-color: rgba(80, 80, 80, 0.9);
                    z-index: 2000;
                    padding: 20px;
                    color: white;
                    font-family: 'Arial', sans-serif;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    pointer-events: auto;
                }
                #settingsOverlay h2 {
                    margin-top: 0;
                    margin-bottom: 20px;
                    font-size: 28px;
                    color: #FFFFFF;
                }
                #closeSettingsMenu {
                    position: absolute;
                    top: 10px;
                    right: 15px;
                    color: white;
                    font-size: 30px;
                    pointer-events: auto;
                    cursor: pointer;
                }
                .setting-item {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    width: calc(100% - 40px); 
                    margin-bottom: 15px;
                }
                .setting-item label {
                    font-size: 18px;
                    margin-right: 10px;
                }
                .setting-item select {
                    width: 50%;
                    padding: 8px;
                    font-size: 16px;
                    background-color: #333;
                    color: white;
                    border: 1px solid #555;
                    border-radius: 4px;
                    appearance: none;
                    background-image: url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%204%205%22%3E%3Cpath%20fill%3D%22%23ffffff%22%20d%3D%22M2%200L0%202h4zm0%205L0%203h4z%22%2F%3E%3C%2Fsvg%3E'); 
                    background-repeat: no-repeat;
                    background-position: right 10px center;
                    background-size: 8px 10px;
                    pointer-events: auto;
                    cursor: pointer;
                }
                #leaderboard {
                    position: absolute;
                    top: 10px;
                    right: 10px;
                    width: auto; 
                    max-height: none; 
                    overflow-y: visible; 
                    background-color: transparent; 
                    padding: 10px; 
                    color: white;
                    font-family: 'Arial', sans-serif;
                    z-index: 1000;
                    font-size: 16px; 
                    border-radius: 0; 
                    box-shadow: none; 
                    box-sizing: border-box; 
                    display: flex; 
                    flex-direction: column;
                    pointer-events: auto;
                }
                .leaderboard-name-frame {
                    background-color: rgba(50, 50, 50, 0.5); 
                    padding: 5px 10px; 
                    margin-bottom: 5px; 
                    border-radius: 2px; 
                }
                .leaderboard-name-frame.large-player {
                    padding-bottom: 20px; 
                }
                #leaderboard .leaderboard-player-large {
                    font-size: 24px;
                    font-weight: bold;
                    color: #FFFFFF;
                    text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; 
                    white-space: nowrap; 
                }
                #leaderboard .leaderboard-line-divider {
                    border: none;
                    border-top: 1px solid rgba(255, 255, 255, 0.2); 
                    margin: 5px 0; 
                }
                #leaderboard .leaderboard-player-small {
                    font-size: 14px;
                    color: #FFFFFF;
                    text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; 
                    white-space: nowrap; 
                }
                #chatBarContainer {
                    position: absolute;
                    bottom: 0;
                    left: 0;
                    width: 100%; 
                    min-height: 32px; 
                    background-color: rgba(0, 0, 0, 0.85); 
                    display: flex;
                    align-items: center;
                    padding: 0 8px;
                    padding-bottom: env(safe-area-inset-bottom, 0px);
                    z-index: 1300;
                    border-top: 1px solid rgba(255, 255, 255, 0.15);
                    box-sizing: border-box;
                    pointer-events: auto;
                }
                #chatBar {
                    flex: 1;
                    height: 32px; 
                    background-color: transparent; 
                    border: none;
                    outline: none;
                    color: #FFFFFF;
                    font-family: 'Arial', sans-serif;
                    font-size: 14px;
                    padding: 0 6px; 
                    pointer-events: auto;
                }
                #chatMessages {
                    position: absolute;
                    top: 70px; 
                    left: 10px; 
                    width: 350px; 
                    height: auto; 
                    background-color: rgba(0, 0, 0, 0); 
                    color: white;
                    overflow-y: auto;
                    display: flex; 
                    z-index: 1001;
                    padding-bottom: 0;
                    flex-direction: column; 
                    justify-content: flex-end;
                    max-height: calc(6 * 26px); 
                    box-sizing: border-box; 
                    padding-right: 5px; 
                    pointer-events: none;
                }
                .chatMessage {
                    padding: 5px 12px; 
                    font-family: 'Arial', sans-serif;
                    font-size: 15px;
                    background-color: rgba(0, 0, 0, 0); 
                    margin: 2px 0 2px 10px; 
                    display: block;
                    width: fit-content; 
                    max-width: calc(100% - 20px); 
                    text-shadow: none;
                    border-radius: 0; 
                }
                #hotbarContainer {
                    position: absolute;
                    bottom: ${showMobileControls ? '105px' : '80px'}; 
                    left: 50%;
                    transform: translateX(-50%);
                    display: flex;
                    flex-wrap: nowrap;
                    justify-content: center;
                    gap: 5px; 
                    z-index: 1000;
                    pointer-events: auto;
                    max-width: 95vw;
                }
                .hotbar-slot {
                    background-color: rgba(60, 60, 60, 0.9); 
                    border: 2px solid #555555; 
                    border-radius: 0; 
                    display: flex;
                    justify-content: center;
                    align-items: center;
                    position: relative; 
                    transition: border-color 0.1s ease, background-color 0.1s ease, transform 0.2s ease;
                    pointer-events: auto;
                    cursor: pointer;
                }
                .hotbar-slot.active {
                    background-color: rgba(90, 90, 90, 0.9); 
                    transform: scale(1.2);
                }
                .hotbar-slot .key-number {
                    position: absolute;
                    bottom: 2px;
                    right: 4px;
                    font-family: 'Arial', sans-serif;
                    font-size: 12px;
                    color: #FFFFFF;
                    text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; 
                    pointer-events: none; 
                }
                #menuBackgroundOverlay {
                    position: absolute;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background-color: rgba(128, 128, 128, 0.5);
                    z-index: 1999;
                    pointer-events: auto;
                }
              `}} />

              {/* Health Bar Container */}
              <div id="healthBarContainer">
                <div id="healthBar" style={{ width: `${health}%` }}></div>
              </div>

              {/* Hotbar Container */}
              <div id="hotbarContainer">
                {backpack.map((tool, idx) => {
                  const iconUrlStr = typeof tool.iconUrl === 'string' ? tool.iconUrl : '';
                  const toolNameStr = typeof tool.name === 'string' ? tool.name : String(tool.name ?? 'Tool');
                  const hasImage = Boolean(iconUrlStr.trim() !== '');
                  // Dynamic size based on items AND screen width
                  const itemCount = Math.max(backpack.length, 1);
                  const maxWidth = windowWidth * 0.95;
                  const slotSize = Math.max(25, Math.min(50, (maxWidth - (itemCount * 5)) / itemCount));

                  return (
                    <div 
                      key={tool.id || `tool_${idx}`} 
                      className={`hotbar-slot ${activeHotbar === idx + 1 ? 'active' : ''}`}
                      onClick={() => selectHotbarSlot(idx + 1)}
                      onTouchEnd={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        selectHotbarSlot(idx + 1);
                      }}
                      title={`${toolNameStr} (Press ${idx + 1})`}
                      style={{ 
                        position: 'relative', 
                        overflow: 'hidden',
                        width: `${slotSize}px`,
                        height: `${slotSize}px`,
                        flexShrink: 0
                      }}
                    >
                      {hasImage ? (
                        <img 
                          src={iconUrlStr} 
                          alt={toolNameStr} 
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="flex items-center justify-center w-full h-full px-1 text-center font-bold text-white" style={{ fontSize: `${Math.max(8, slotSize / 4)}px` }}>
                          {toolNameStr}
                        </div>
                      )}
                      <span className="key-number" style={{ fontSize: `${Math.max(8, slotSize / 5)}px` }}>{idx + 1}</span>
                    </div>
                  );
                })}
              </div>

              {/* Home Menu Icon */}
              <div id="homeMenuIcon" onClick={() => setShowHomeMenu(true)}></div>

              {/* Mobile Virtual Joystick & Touch Controls */}
              <MobileGameControls
                visible={
                  activePlayMode &&
                  showMobileControls &&
                  !showHomeMenu &&
                  !showSettings &&
                  !showHelp &&
                  !showReportModal &&
                  !(loadingScreenVisible && !loadingScreenFading)
                }
                language={language}
                equippedTool={equippedTool}
                shiftLock={isShiftLockActive}
                onToggleShiftLock={() => setIsShiftLockActive((prev) => !prev)}
                onToolActivateStart={() => {
                  if (equippedTool) dispatchToolActivated(equippedTool);
                }}
                onToolActivateEnd={() => {
                  if (equippedTool) dispatchToolDeactivated(equippedTool);
                }}
              />

              {/* Menu Background Overlay */}
              {showHomeMenu && (
                <div id="menuBackgroundOverlay" onClick={() => setShowHomeMenu(false)}></div>
              )}

              {/* Home Menu Overlay */}
              {showHomeMenu && (
                <div id="homeMenuOverlay">
                  {isTesting && (
                    <button 
                      className="menuButton" 
                      id="stopTestBtn" 
                      style={{ backgroundColor: '#cc0000', borderColor: '#ff4444' }}
                      onClick={() => { setIsTesting(false); setShowHomeMenu(false); }}
                    >
                      {language === 'pt' ? 'Parar Teste' : 'Stop Test'}
                    </button>
                  )}
                  <button className="menuButton" id="resumeGameBtn" onClick={() => setShowHomeMenu(false)}>
                    {language === 'pt' ? 'Retomar Jogo' : 'Resume Game'}
                  </button>
                  <button className="menuButton" id="leaveGameBtn" onClick={onLeave}>
                    {language === 'pt' ? 'Sair do Jogo' : 'Leave Game'}
                  </button>
                  <button className="menuButton" id="settingsBtn" onClick={() => { setShowHomeMenu(false); setShowSettings(true); }}>
                    {language === 'pt' ? 'Configurações' : 'Settings'}
                  </button>
                  <button className="menuButton" id="helpBtn" onClick={() => { setShowHomeMenu(false); setShowHelp(true); }}>
                    {language === 'pt' ? 'Ajuda' : 'Help'}
                  </button>
                  <button 
                    className="menuButton" 
                    id="reportBtn" 
                    onClick={() => { setShowHomeMenu(false); setShowReportModal(true); }}
                  >
                    {language === 'pt' ? 'Reportar' : 'Report Abuse'}
                  </button>
                </div>
              )}

              {/* Classic Help Box Popup */}
              {showHelp && (
                <div id="helpBox">
                  <div id="closeHelp" onClick={() => setShowHelp(false)}>&#xd7;</div>
                  <h2>{language === 'pt' ? 'Ajuda' : 'Help'}</h2>

                  <div className="helpRow">
                    <span className="helpKey">W, A, S, D / {language === 'pt' ? 'Setas' : 'Arrows'}</span>
                    <span className="helpVal">{language === 'pt' ? 'Mover Personagem' : 'Move Character'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">{language === 'pt' ? 'Barra de Espaço' : 'Spacebar'}</span>
                    <span className="helpVal">{language === 'pt' ? 'Pular' : 'Jump'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">{language === 'pt' ? 'Botão Esquerdo do Mouse' : 'Left Mouse Button'}</span>
                    <span className="helpVal">{language === 'pt' ? 'Usar Ferramenta / Interagir' : 'Use Tool / Interact'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">{language === 'pt' ? 'Botão Direito do Mouse' : 'Right Mouse Button'}</span>
                    <span className="helpVal">{language === 'pt' ? 'Rotacionar Câmera' : 'Rotate Camera'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">{language === 'pt' ? 'Roda do Mouse' : 'Mouse Wheel'}</span>
                    <span className="helpVal">{language === 'pt' ? 'Zoom da Câmera' : 'Camera Zoom'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">Shift</span>
                    <span className="helpVal">{language === 'pt' ? 'Trava do Mouse' : 'Mouse Lock'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">{language === 'pt' ? 'Teclas 1, 2, 3...' : 'Keys 1, 2, 3...'}</span>
                    <span className="helpVal">{language === 'pt' ? 'Equipar Ferramentas' : 'Equip Tools'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">Enter / /</span>
                    <span className="helpVal">{language === 'pt' ? 'Abrir Chat' : 'Open Chat'}</span>
                  </div>
                  <div className="helpRow">
                    <span className="helpKey">ESC</span>
                    <span className="helpVal">{language === 'pt' ? 'Menu do Jogo' : 'Game Menu'}</span>
                  </div>

                  <button className="menuButton" style={{ marginTop: '15px' }} onClick={() => setShowHelp(false)}>
                    {language === 'pt' ? 'Fechar' : 'Close'}
                  </button>
                </div>
              )}

              {/* Classic In-Game Report Abuse Overlay */}
              {showReportModal && (
                <div id="reportOverlay">
                  <div id="closeReport" onClick={() => setShowReportModal(false)}>&#xd7;</div>
                  <h2>{language === 'pt' ? 'Reportar' : 'Report Abuse'}</h2>
                  <form onSubmit={handleSendInGameReport} style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div className="reportRow">
                      <label>{language === 'pt' ? 'Jogo ou Jogador?' : 'Game or Player?'}</label>
                      <select
                        value={reportedTargetName ? 'player' : 'game'}
                        onChange={(e) => {
                          if (e.target.value === 'game') setReportedTargetName('');
                          else if (!reportedTargetName) setReportedTargetName('Player');
                        }}
                      >
                        <option value="game">{language === 'pt' ? 'Jogo / Servidor Atual' : 'Game'}</option>
                        <option value="player">{language === 'pt' ? 'Jogador' : 'Player'}</option>
                      </select>
                    </div>

                    {reportedTargetName !== '' && (
                      <div className="reportRow">
                        <label>{language === 'pt' ? 'Qual Jogador?' : 'Which Player?'}</label>
                        <input
                          type="text"
                          value={reportedTargetName}
                          onChange={(e) => setReportedTargetName(e.target.value)}
                          placeholder={language === 'pt' ? 'Nome do jogador' : 'Player name'}
                        />
                      </div>
                    )}

                    <div className="reportRow">
                      <label>{language === 'pt' ? 'Tipo de Abuso:' : 'Type of Abuse:'}</label>
                      <select
                        value={reportReason}
                        onChange={(e) => setReportReason(e.target.value)}
                      >
                        <option value="Swearing">{language === 'pt' ? 'Linguagem Imprópria / Palavrões' : 'Swearing'}</option>
                        <option value="Inappropriate Username">{language === 'pt' ? 'Nome Inadequado' : 'Inappropriate Username'}</option>
                        <option value="Bullying">{language === 'pt' ? 'Bullying / Assédio' : 'Bullying'}</option>
                        <option value="Cheating/Exploiting">{language === 'pt' ? 'Trapaça / Hack' : 'Cheating / Exploiting'}</option>
                        <option value="Inappropriate Content">{language === 'pt' ? 'Conteúdo Inadequado no Jogo' : 'Inappropriate Content'}</option>
                        <option value="Outro">{language === 'pt' ? 'Outro' : 'Other'}</option>
                      </select>
                    </div>

                    <div className="reportRow">
                      <label>{language === 'pt' ? 'Descrição:' : 'Description:'}</label>
                      <textarea
                        rows={3}
                        value={reportDetails}
                        onChange={(e) => setReportDetails(e.target.value)}
                        placeholder={language === 'pt' ? 'Breve descrição (opcional)' : 'Short description (optional)'}
                      />
                    </div>

                    <button
                      type="submit"
                      className="menuButton"
                      disabled={isSubmittingReport}
                      style={{ marginTop: '10px' }}
                    >
                      {isSubmittingReport
                        ? (language === 'pt' ? 'Enviando...' : 'Submitting...')
                        : (language === 'pt' ? 'Enviar' : 'Submit')}
                    </button>
                  </form>
                </div>
              )}

              {/* Context Menu Overlay */}
              {contextMenu?.visible && (
                <div 
                  className="fixed bg-white border border-[#ababab] shadow-md z-[2000]"
                  style={{ top: contextMenu.y, left: contextMenu.x, minWidth: '150px' }}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  <ul className="menu" role="menu" style={{ margin: 0, padding: '2px', listStyle: 'none' }}>
                    {contextMenu.targetType === 'viewport' && (
                      <li role="menuitem">
                        <a href="#" onClick={(e) => { e.preventDefault(); handleInsertToolbox('cube', 'Part_Cube'); setContextMenu(null); }}>Add Block</a>
                      </li>
                    )}
                    {contextMenu.targetType === 'explorer' && contextMenu.targetBlockId && (
                      <>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                             e.preventDefault(); 
                             const b = blocks.find(x => x.id === contextMenu.targetBlockId);
                             if (b) {
                               const name = prompt("Enter new name:", b.name || '');
                               if (name !== null) {
                                  const updated = [...blocks];
                                  const idx = updated.findIndex(x => x.id === b.id);
                                  updated[idx] = { ...b, name };
                                  setBlocks(updated);
                               }
                             }
                             setContextMenu(null); 
                          }}>Rename</a>
                        </li>
                        <li role="menuitem" className="has-divider">
                          <a href="#" onClick={(e) => { e.preventDefault(); handleDeleteBlock(contextMenu.targetBlockId!); setContextMenu(null); }}>Delete</a>
                        </li>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                             e.preventDefault(); 
                             const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Script', parentId: contextMenu.targetBlockId || undefined, name: 'Script', source: 'print("Hello World!")', x: 0, y: 0, z: 0, color: '#ffffff' };
                             setBlocks(prev => [...prev, newBlock as any]);
                             if (!openTabs.find(t => t.id === newBlock.id)) {
                                setOpenTabs(prev => [...prev, { id: newBlock.id, name: 'Script', type: 'script' }]);
                             }
                             setActiveTab(newBlock.id);
                             setContextMenu(null); 
                          }}>Add Script</a>
                        </li>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                             e.preventDefault(); 
                             const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Folder', parentId: contextMenu.targetBlockId || undefined, name: 'Folder', x: 0, y: 0, z: 0, color: '#ffffff' };
                             setBlocks([...blocks, newBlock as any]);
                             setContextMenu(null); 
                          }}>Add Folder</a>
                        </li>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                              e.preventDefault(); 
                              const pid = contextMenu.targetBlockId || undefined;
                              const existingImgs = blocks.filter(x => x.parentId === pid && x.type === 'Image');
                              const used = new Set(existingImgs.map(x => (x.name || '').toLowerCase()));
                              let n = 1;
                              while (used.has(`image${n}`)) n++;
                              const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Image', parentId: pid, name: `image${n}`, face: 'Front', textureUrl: '', transparency: 0, visible: true, x: 0, y: 0, z: 0, color: '#ffffff' };
                             setBlocks([...blocks, newBlock as any]);
                             setContextMenu(null); 
                          }}>Add Image</a>
                        </li>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                              e.preventDefault(); 
                              const pid = contextMenu.targetBlockId || undefined;
                              const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Model', parentId: pid, name: '3DModel', modelAssetId: '', scale: [1, 1, 1], x: 0, y: 2, z: 0, color: '#ffffff', solid: true, anchored: true, pinned: true };
                              setBlocks([...blocks, newBlock as any]);
                              setContextMenu(null); 
                          }}>Add 3D Model</a>
                        </li>
                      </>
                    )}
                    {contextMenu.targetType === 'explorer' && !contextMenu.targetBlockId && (
                      <>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                             e.preventDefault(); 
                             const isGuiLoc = contextMenu.location === 'GuiScripts' || contextMenu.location === 'InitialScripts';
                             const scriptName = isGuiLoc ? 'GuiScript' : 'Script';
                             const scriptSource = isGuiLoc 
                               ? `-- Brickla GuiScript (DHTML + Lua)\n@HTML.func\n<div id="mainGui" style="background: rgba(20, 20, 25, 0.85); border: 2px solid #3399ff; border-radius: 8px; padding: 12px; color: white; width: 220px; font-family: sans-serif; box-shadow: 0 4px 12px rgba(0,0,0,0.5);">\n  <h3 id="guiTitle" style="margin: 0 0 8px 0; font-size: 14px; color: #3399ff;">Minha Interface</h3>\n  <p id="counterTxt" style="font-size: 12px; margin: 0 0 8px 0;">Contador: 0</p>\n  <div style="display: flex; gap: 6px;">\n    <button id="btnIncrement" style="background: #3399ff; color: white; border: none; padding: 6px 10px; border-radius: 4px; font-weight: bold; cursor: pointer; flex: 1;">Contar</button>\n    <button id="btnSpeed" style="background: #22c55e; color: white; border: none; padding: 6px 10px; border-radius: 4px; font-weight: bold; cursor: pointer; flex: 1;">+Velocidade</button>\n  </div>\n</div>\n\n-- Lua Script Logic\nlocal count = 0\nGui:pin("mainGui", "top-right")\n\nGui:on("btnIncrement", "click", function()\n  count = count + 1\n  Gui:setText("counterTxt", "Contador: " .. tostring(count))\n  Debug:log("Contador: " .. tostring(count))\nend)\n\nGui:on("btnSpeed", "click", function()\n  Player.local:setSpeed(Player.local.speed + 4)\n  Debug:log("Velocidade aumentada para: " .. tostring(Player.local.speed))\nend)`
                               : 'print("Hello World!")';
                             const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Script', parentId: contextMenu.location || undefined, name: scriptName, source: scriptSource, x: 0, y: 0, z: 0, color: '#ffffff' };
                             setBlocks([...blocks, newBlock as any]);
                             if (!openTabs.find(t => t.id === newBlock.id)) {
                               setOpenTabs(prev => [...prev, { id: newBlock.id, name: scriptName, type: 'script' }]);
                             }
                             setActiveTab(newBlock.id);
                             setContextMenu(null); 
                          }}>Add Script to {contextMenu.location}</a>
                        </li>
                        {contextMenu.location === 'InitialItems' && (
                          <li role="menuitem">
                            <a href="#" onClick={(e) => { 
                               e.preventDefault(); 
                               const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Tool', parentId: 'InitialItems', name: 'Tool', has3DModel: false, x: 0, y: 0, z: 0, color: '#ffffff' };
                               setBlocks([...blocks, newBlock as any]);
                               setContextMenu(null); 
                            }}>Add Tool</a>
                          </li>
                        )}
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                             e.preventDefault(); 
                             const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Folder', parentId: contextMenu.location || undefined, name: 'Folder', x: 0, y: 0, z: 0, color: '#ffffff' };
                             setBlocks([...blocks, newBlock as any]);
                             setContextMenu(null); 
                          }}>Add Folder to {contextMenu.location}</a>
                        </li>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                             e.preventDefault(); 
                             const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Image', parentId: contextMenu.location || undefined, name: 'Image', face: 'Front', textureUrl: '', x: 0, y: 0, z: 0, color: '#ffffff' };
                             setBlocks([...blocks, newBlock as any]);
                             setContextMenu(null); 
                          }}>Add Image to {contextMenu.location}</a>
                        </li>
                        <li role="menuitem">
                          <a href="#" onClick={(e) => { 
                             e.preventDefault(); 
                             const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Model', parentId: contextMenu.location || undefined, name: '3DModel', modelAssetId: '', scale: [1, 1, 1], x: 0, y: 2, z: 0, color: '#ffffff', solid: true, anchored: true, pinned: true };
                             setBlocks([...blocks, newBlock as any]);
                             setContextMenu(null); 
                          }}>Add 3D Model to {contextMenu.location}</a>
                        </li>
                      </>
                    )}
                  </ul>
                </div>
              )}

              {/* Settings Overlay Popup */}
              {showSettings && (
                <div id="settingsOverlay" style={{ display: 'flex' }}>
                  <div id="closeSettingsMenu" onClick={() => setShowSettings(false)}>&#xd7;</div>
                  <h2>{language === 'pt' ? 'Configurações' : 'Settings'}</h2>
                  
                  <div className="setting-item">
                    <label htmlFor="resolutionScale">{language === 'pt' ? 'Resolução:' : 'Resolution:'}</label>
                    <select 
                      id="resolutionScale" 
                      value={resolutionScale} 
                      onChange={e => {
                        const val = parseFloat(e.target.value);
                        setResolutionScale(val);
                      }}
                    >
                      <option value="0.5">0.5x</option>
                      <option value="0.75">0.75x</option>
                      <option value="1">1x</option>
                      <option value="1.25">1.25x</option>
                      <option value="1.5">1.5x</option>
                    </select>
                  </div>

                  <div className="setting-item">
                    <label htmlFor="shiftLockToggle">{language === 'pt' ? 'Trava do Shift (Shift Lock):' : 'Shift Lock Switch:'}</label>
                    <select 
                      id="shiftLockToggle" 
                      value={shiftLockEnabled ? 'on' : 'off'} 
                      onChange={e => {
                        const enable = e.target.value === 'on';
                        setShiftLockEnabled(enable);
                        if (!enable && document.pointerLockElement) {
                          document.exitPointerLock();
                        }
                      }}
                    >
                      <option value="off">{language === 'pt' ? 'Desligado' : 'Off'}</option>
                      <option value="on">{language === 'pt' ? 'Ligado' : 'On'}</option>
                    </select>
                  </div>

                  <div className="setting-item">
                    <label htmlFor="fullscreenToggle">{language === 'pt' ? 'Modo Tela Cheia:' : 'Fullscreen Mode:'}</label>
                    <select 
                      id="fullscreenToggle" 
                      value={isFullscreen ? 'on' : 'off'} 
                      onChange={e => {
                        const enable = e.target.value === 'on';
                        setIsFullscreen(enable);
                        if (enable && !document.fullscreenElement) {
                          document.documentElement.requestFullscreen().catch(() => {});
                        } else if (!enable && document.fullscreenElement) {
                          document.exitFullscreen().catch(() => {});
                        }
                      }}
                    >
                      <option value="off">{language === 'pt' ? 'Desligado' : 'Off'}</option>
                      <option value="on">{language === 'pt' ? 'Ligado' : 'On'}</option>
                    </select>
                  </div>

                  <div className="setting-item">
                    <label htmlFor="audioVolumeSelect">{language === 'pt' ? 'Volume do Áudio:' : 'Audio Volume:'}</label>
                    <select 
                      id="audioVolumeSelect" 
                      value={audioVolume} 
                      onChange={e => setAudioVolume(e.target.value)}
                    >
                      <option value="1.0">100% ({language === 'pt' ? 'Alto' : 'High'})</option>
                      <option value="0.5">50% ({language === 'pt' ? 'Médio' : 'Medium'})</option>
                      <option value="0">0% ({language === 'pt' ? 'Mudo' : 'Mute'})</option>
                    </select>
                  </div>

                  <div className="setting-item">
                    <label htmlFor="cameraSensSelect">{language === 'pt' ? 'Sensibilidade Câmera:' : 'Camera Sensitivity:'}</label>
                    <select 
                      id="cameraSensSelect" 
                      value={cameraSens} 
                      onChange={e => setCameraSens(e.target.value)}
                    >
                      <option value="low">{language === 'pt' ? 'Baixa' : 'Low'}</option>
                      <option value="normal">{language === 'pt' ? 'Normal' : 'Normal'}</option>
                      <option value="high">{language === 'pt' ? 'Alta' : 'High'}</option>
                    </select>
                  </div>

                  <div className="setting-item">
                    <label htmlFor="mobileTouchToggle">{language === 'pt' ? 'Joystick Touch:' : 'Touch Joystick:'}</label>
                    <select
                      id="mobileTouchToggle"
                      value={showMobileControls ? 'on' : 'off'}
                      onChange={e => setShowMobileControls(e.target.value === 'on')}
                    >
                      <option value="off">{language === 'pt' ? 'Desligado' : 'Off'}</option>
                      <option value="on">{language === 'pt' ? 'Ligado' : 'On'}</option>
                    </select>
                  </div>

                  <button className="menuButton" style={{ marginTop: '15px' }} onClick={() => setShowSettings(false)}>
                    {language === 'pt' ? 'Fechar' : 'Close'}
                  </button>
                </div>
              )}

              {/* Classic 2012/2013 PlayerList (LeaderBoardFrame) with Teams & Multi-Column Leaderstats */}
              {(() => {
                // 1. Collect all unique stat names across local & remote players (ScoreNames)
                const scoreNames: string[] = [];
                Object.keys(leaderstats || {}).forEach(k => {
                  if (!scoreNames.includes(k)) scoreNames.push(k);
                });
                Object.values(remoteLeaderstats || {}).forEach(rStats => {
                  if (rStats) {
                    Object.keys(rStats).forEach(k => {
                      if (!scoreNames.includes(k)) scoreNames.push(k);
                    });
                  }
                });

                remotePlayers.forEach(rp => {
                  if (rp.leaderstats) {
                    Object.keys(rp.leaderstats).forEach(k => {
                      if (!scoreNames.includes(k)) scoreNames.push(k);
                    });
                  }
                });

                const primaryStatName = scoreNames.length > 0 ? scoreNames[0] : null;

                const getNumericScore = (val: any): number => {
                  if (typeof val === 'boolean') return val ? 1 : 0;
                  const n = Number(val);
                  return isNaN(n) ? 0 : n;
                };

                // 2. Build unified PlayerFrames list (LocalPlayer + RemotePlayers)
                interface LBPlayerEntry {
                  uid: string;
                  name: string;
                  isLocal: boolean;
                  isAdmin: boolean;
                  role?: 'co' | 'dev' | 'mod' | 'user' | null;
                  isCreator: boolean;
                  isFriend: boolean;
                  friendStatus: 'friend' | 'incoming' | 'pending' | 'none';
                  stats: Record<string, string | number>;
                  primaryScore: number | null;
                  teamName: string | null;
                }

                const localUid =
                  activeSession.p2pManager?.getMyUid?.() ||
                  p2pRef.current?.getMyUid?.() ||
                  profile?.uid ||
                  'local_guest';
                const localName = String(resolvedDisplayName ?? 'Player');
                const localRole = profile?.role || (profile?.isAdmin ? 'co' : null);
                const localIsAdmin = !!(localRole === 'co' || localRole === 'dev' || localRole === 'mod' || profile?.isAdmin);
                const localIsCreator = !!(game?.creatorId && profile?.uid && profile.uid === game.creatorId);
                const localPrimaryScore = primaryStatName && leaderstats[primaryStatName] !== undefined
                  ? getNumericScore(leaderstats[primaryStatName])
                  : null;

                const allPlayerEntries: LBPlayerEntry[] = [
                  {
                    uid: String(localUid),
                    name: localName,
                    isLocal: true,
                    isAdmin: localIsAdmin,
                    role: localRole,
                    isCreator: localIsCreator,
                    isFriend: false,
                    friendStatus: 'none',
                    stats: leaderstats || {},
                    primaryScore: localPrimaryScore,
                    teamName: currentTeam?.name ? String(currentTeam.name) : null
                  },
                  ...remotePlayers.map((rp, idx) => {
                    const rpUid = String(rp.uid || `rp_${idx}`);
                    const rpName = String(rp.displayName ?? 'Player');
                    const rpStats = { ...(rp.leaderstats || {}), ...(remoteLeaderstats[rpUid] || {}) };
                    const rpPrimary = primaryStatName && rpStats[primaryStatName] !== undefined
                      ? getNumericScore(rpStats[primaryStatName])
                      : null;
                    const rpTeamEntry = remoteTeams[rpUid];
                    const rpTeamName = rpTeamEntry?.teamName !== undefined
                      ? (rpTeamEntry.teamName != null ? String(rpTeamEntry.teamName) : null)
                      : (rp.teamName != null ? String(rp.teamName) : null);
                    const rpRole = rp.role || (rp.isAdmin ? 'co' : null);
                    const isFriendNow = !!(rpUid && sessionFriends.includes(rpUid));
                    const isIncomingReq = !isFriendNow && !!(rpUid && sessionIncomingRequests.includes(rpUid));
                    const isPendingReq = !isFriendNow && !isIncomingReq && !!(rpUid && sessionOutgoingRequests.includes(rpUid));
                    const friendStatus: 'friend' | 'incoming' | 'pending' | 'none' = isFriendNow
                      ? 'friend'
                      : isIncomingReq
                      ? 'incoming'
                      : isPendingReq
                      ? 'pending'
                      : 'none';

                    return {
                      uid: rpUid,
                      name: rpName,
                      isLocal: false,
                      isAdmin: !!(rpRole === 'co' || rpRole === 'dev' || rpRole === 'mod' || rp.isAdmin),
                      role: rpRole,
                      isCreator: !!(game?.creatorId && rpUid === game.creatorId),
                      isFriend: isFriendNow,
                      friendStatus,
                      stats: rpStats,
                      primaryScore: rpPrimary,
                      teamName: rpTeamName
                    };
                  })
                ];

                // PlayerSortFunction: sort by primary score descending, then alphabetically by name
                const sortPlayers = (list: LBPlayerEntry[]) => {
                  return [...list].sort((a, b) => {
                    if (a.primaryScore !== b.primaryScore) {
                      if (a.primaryScore === null) return 1;
                      if (b.primaryScore === null) return -1;
                      return b.primaryScore - a.primaryScore;
                    }
                    return String(a.name ?? '').toUpperCase().localeCompare(String(b.name ?? '').toUpperCase());
                  });
                };

                // HeaderScore value for LocalPlayer (ScoreNames[1] in Lua, or currentTeam.score if no leaderstats)
                const headerScoreText = primaryStatName && leaderstats[primaryStatName] !== undefined
                  ? String(leaderstats[primaryStatName])
                  : (currentTeam && (currentTeam.hasExplicitScore || currentTeam.score) ? String(currentTeam.score) : '');

                // Dynamic width calculation (BaseScreenXSize = 150 + 62px per stat column)
                const statColWidth = isLeaderboardMaximized ? 90 : 58;
                const normalWidth = 150 + (scoreNames.length > 0 ? scoreNames.length * statColWidth : 0);
                const headerNameFontSize = localName.length > 14 ? '15px' : localName.length > 10 ? '18px' : '22px';
                const hasTeams = teamsList.length > 0;

                // Build unrolled rows (Team headers + Players + NeutralTeam if needed)
                type LBRow =
                  | {
                      type: 'team';
                      key: string;
                      name: string;
                      color: string;
                      isNeutral?: boolean;
                      statSums: Record<string, string | number>;
                      explicitScore?: number | null;
                    }
                  | {
                      type: 'player';
                      key: string;
                      player: LBPlayerEntry;
                    };

                const rows: LBRow[] = [];

                if (!hasTeams) {
                  // PlayerListModeUpdate
                  sortPlayers(allPlayerEntries).forEach(p => {
                    rows.push({ type: 'player', key: `plr_${p.uid}`, player: p });
                  });
                } else {
                  // TeamListModeUpdate
                  const assignedUids = new Set<string>();

                  const computedTeams = teamsList.map((t, idx) => {
                    const tName = t.name != null ? String(t.name) : `Team ${idx + 1}`;
                    const tColor = typeof t.color === 'string' ? t.color : '#888888';
                    const tPlayers = sortPlayers(
                      allPlayerEntries.filter(p => p.teamName === tName)
                    );
                    tPlayers.forEach(p => assignedUids.add(p.uid));

                    // AddTeamScores: sum numeric leaderstats of all players in this team
                    const statSums: Record<string, string | number> = {};
                    scoreNames.forEach(sName => {
                      let sum = 0;
                      let hasNumeric = false;
                      tPlayers.forEach(p => {
                        const v = p.stats[sName];
                        if (v !== undefined && typeof v !== 'string') {
                          sum += getNumericScore(v);
                          hasNumeric = true;
                        } else if (v !== undefined && !isNaN(Number(v))) {
                          sum += Number(v);
                          hasNumeric = true;
                        }
                      });
                      if (!hasNumeric && sName === primaryStatName && (t.hasExplicitScore || t.score)) {
                        statSums[sName] = t.score;
                      } else {
                        statSums[sName] = sum;
                      }
                    });

                    const primaryTeamScore = primaryStatName
                      ? Number(statSums[primaryStatName] ?? 0)
                      : (t.score ?? 0);

                    return {
                      teamObj: t,
                      idx,
                      name: tName,
                      color: tColor,
                      autoHide: !!t.autoHide,
                      players: tPlayers,
                      statSums,
                      primaryTeamScore,
                      explicitScore: scoreNames.length === 0 && (t.hasExplicitScore || t.score) ? t.score : null
                    };
                  });

                  // SortTeams: sort teams by TeamScore descending, then creation ID
                  computedTeams.sort((a, b) => {
                    if (b.primaryTeamScore !== a.primaryTeamScore) {
                      return b.primaryTeamScore - a.primaryTeamScore;
                    }
                    return a.idx - b.idx;
                  });

                  computedTeams.forEach(ct => {
                    if (ct.autoHide && ct.players.length === 0) return;
                    rows.push({
                      type: 'team',
                      key: `team_${ct.name}`,
                      name: ct.name,
                      color: ct.color,
                      statSums: ct.statSums,
                      explicitScore: ct.explicitScore
                    });
                    ct.players.forEach(p => {
                      rows.push({ type: 'player', key: `plr_${p.uid}`, player: p });
                    });
                  });

                  // NeutralTeam: shown only if there are unaffiliated players (AutoHide = true)
                  const neutralPlayers = sortPlayers(
                    allPlayerEntries.filter(p => !assignedUids.has(p.uid))
                  );
                  if (neutralPlayers.length > 0) {
                    const neutralSums: Record<string, string | number> = {};
                    scoreNames.forEach(sName => {
                      let sum = 0;
                      neutralPlayers.forEach(p => {
                        const v = p.stats[sName];
                        if (v !== undefined && !isNaN(Number(v))) {
                          sum += getNumericScore(v);
                        }
                      });
                      neutralSums[sName] = sum;
                    });
                    rows.push({
                      type: 'team',
                      key: 'team_Neutral',
                      name: 'Neutral',
                      color: '#ffffff',
                      isNeutral: true,
                      statSums: neutralSums,
                      explicitScore: null
                    });
                    neutralPlayers.forEach(p => {
                      rows.push({ type: 'player', key: `plr_${p.uid}`, player: p });
                    });
                  }
                }

                const showStatHeaders = scoreNames.length > 0 && (areStatNamesExpanded || isLeaderboardMaximized) && !isLeaderboardMinimized;

                return (
                  <div
                    id="PlayerListScreen"
                    style={{
                      position: 'absolute',
                      top: isLeaderboardMaximized ? '10%' : '4px',
                      right: isLeaderboardMaximized ? 'auto' : (isLeaderboardTabified ? `-${normalWidth - 12}px` : '2px'),
                      left: isLeaderboardMaximized ? '25%' : 'auto',
                      width: isLeaderboardMaximized
                        ? '50%'
                        : isLeaderboardMinimized
                        ? `${Math.max(120, Math.min(normalWidth, localName.length * 12 + 24))}px`
                        : `${normalWidth}px`,
                      zIndex: 1000,
                      fontFamily: 'Arial, sans-serif',
                      userSelect: 'none',
                      pointerEvents: 'auto',
                      transition: 'width 0.25s linear, left 0.25s linear, right 0.25s linear, top 0.25s linear'
                    }}
                  >
                    {/* HEADER FRAME */}
                    <div
                      id="LeaderBoardHeader"
                      onClick={() => {
                        const now = Date.now() / 1000;
                        if (now - lastLeaderboardClickRef.current < 0.25) return;
                        lastLeaderboardClickRef.current = now;
                        if (isLeaderboardTabified) {
                          setIsLeaderboardTabified(false);
                        } else if (!areStatNamesExpanded && scoreNames.length > 0) {
                          setAreStatNamesExpanded(true);
                        } else {
                          setIsLeaderboardMaximized(prev => {
                            const next = !prev;
                            if (next) setIsLeaderboardMinimized(false);
                            return next;
                          });
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        const now = Date.now() / 1000;
                        if (now - lastLeaderboardClickRef.current < 0.25) return;
                        lastLeaderboardClickRef.current = now;
                        if (isLeaderboardTabified) {
                          setIsLeaderboardTabified(false);
                        } else if (isLeaderboardMaximized) {
                          setIsLeaderboardMaximized(false);
                        } else if (areStatNamesExpanded && scoreNames.length > 0) {
                          setAreStatNamesExpanded(false);
                        } else {
                          setIsLeaderboardTabified(true);
                          setIsLeaderboardMaximized(false);
                          setIsLeaderboardMinimized(true);
                        }
                      }}
                      style={{
                        backgroundColor: 'rgba(0, 0, 0, 0.3)',
                        margin: '1px',
                        padding: showStatHeaders ? '4px 6px 2px 6px' : '4px 6px',
                        minHeight: showStatHeaders ? '64px' : (headerScoreText ? '50px' : '34px'),
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        cursor: 'pointer',
                        position: 'relative',
                        boxSizing: 'border-box'
                      }}
                      title={language === 'pt' ? 'Clique ou pressione Tab para expandir' : 'Click or press Tab to maximize'}
                    >
                      {/* Top Header Row: LocalPlayer Name & Primary Score */}
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: isLeaderboardMaximized ? 'row' : 'column',
                          alignItems: isLeaderboardMaximized ? 'center' : 'flex-end',
                          justifyContent: isLeaderboardMaximized ? 'flex-end' : 'flex-start',
                          gap: isLeaderboardMaximized ? '12px' : '0px',
                          width: '100%'
                        }}
                      >
                        <div
                          style={{
                            fontFamily: 'Arial, sans-serif',
                            fontWeight: 'bold',
                            fontSize: headerNameFontSize,
                            lineHeight: '1.15',
                            color: '#ffffff',
                            textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000',
                            textAlign: 'right',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            maxWidth: '100%'
                          }}
                        >
                          {localName}
                        </div>
                        {headerScoreText !== '' && (
                          <div
                            style={{
                              fontFamily: 'Arial, sans-serif',
                              fontWeight: 'bold',
                              fontSize: '20px',
                              lineHeight: '1.1',
                              color: '#ffffff',
                              textAlign: 'right',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {headerScoreText}
                          </div>
                        )}
                      </div>

                      {/* StatTitles Row */}
                      {showStatHeaders && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'flex-end',
                            width: '100%',
                            marginTop: '4px',
                            paddingRight: '2px'
                          }}
                        >
                          <div style={{ flex: 1 }} />
                          {scoreNames.map(sName => (
                            <div
                              key={`title_${sName}`}
                              style={{
                                width: `${statColWidth}px`,
                                textAlign: 'right',
                                fontFamily: 'Arial, sans-serif',
                                fontWeight: 'bold',
                                fontSize: '12px',
                                color: '#ffffff',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                paddingLeft: '4px'
                              }}
                            >
                              {sName}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* LIST FRAME (MiddleFrames: Teams + Players) */}
                    {!isLeaderboardMinimized && (
                      <div
                        id="LeaderBoardListFrame"
                        style={{
                          maxHeight: isLeaderboardMaximized ? '65vh' : '360px',
                          overflowY: 'auto',
                          overflowX: 'hidden',
                          position: 'relative',
                          display: 'flex',
                          flexDirection: 'column'
                        }}
                      >
                        {rows.map((row, rIdx) => {
                          if (row.type === 'team') {
                            return (
                              <div
                                key={row.key}
                                style={{
                                  height: '20px',
                                  margin: '1px',
                                  padding: '0 6px',
                                  backgroundColor: row.isNeutral
                                    ? 'rgba(255, 255, 255, 0.3)'
                                    : row.color,
                                  opacity: row.isNeutral ? 1 : 0.82,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  boxSizing: 'border-box'
                                }}
                              >
                                <div
                                  style={{
                                    fontFamily: 'Arial, sans-serif',
                                    fontWeight: 'bold',
                                    fontSize: '14px',
                                    color: '#ffffff',
                                    textShadow: '1px 1px 0 rgba(0,0,0,0.65)',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    flex: 1
                                  }}
                                >
                                  {row.name}
                                </div>

                                {scoreNames.length > 0 ? (
                                  <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                                    {scoreNames.map(sName => (
                                      <div
                                        key={`tstat_${row.key}_${sName}`}
                                        style={{
                                          width: `${statColWidth}px`,
                                          textAlign: 'right',
                                          fontFamily: 'Arial, sans-serif',
                                          fontWeight: 'bold',
                                          fontSize: '13px',
                                          color: '#ffffff',
                                          textShadow: '1px 1px 0 rgba(0,0,0,0.65)',
                                          paddingLeft: '4px'
                                        }}
                                      >
                                        {row.statSums[sName] !== undefined ? String(row.statSums[sName]) : '0'}
                                      </div>
                                    ))}
                                  </div>
                                ) : row.explicitScore !== null && row.explicitScore !== undefined ? (
                                  <div
                                    style={{
                                      fontFamily: 'Arial, sans-serif',
                                      fontWeight: 'bold',
                                      fontSize: '13px',
                                      color: '#ffffff',
                                      textShadow: '1px 1px 0 rgba(0,0,0,0.65)'
                                    }}
                                  >
                                    {String(row.explicitScore)}
                                  </div>
                                ) : null}
                              </div>
                            );
                          }

                          const p = row.player;
                          const isSelected = selectedLeaderboardPlayer?.uid === p.uid;

                          return (
                            <div
                              key={row.key}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (p.isLocal) {
                                  setSelectedLeaderboardPlayer(null);
                                  return;
                                }
                                setSelectedLeaderboardPlayer(prev =>
                                  prev?.uid === p.uid ? null : { uid: p.uid, name: p.name, isLocal: p.isLocal, rowIndex: rIdx }
                                );
                              }}
                              style={{
                                height: '20px',
                                margin: '1px',
                                padding: '0 6px',
                                backgroundColor: isSelected
                                  ? 'rgba(0, 255, 255, 0.45)'
                                  : 'rgba(0, 0, 0, 0.3)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                cursor: p.isLocal ? 'default' : 'pointer',
                                position: 'relative',
                                boxSizing: 'border-box',
                                transition: 'background-color 0.2s linear'
                              }}
                            >
                              {/* Left: Role/Staff Badge + Place Creator Badge + Friend Status Icon + Player Name */}
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  flex: 1,
                                  minWidth: 0,
                                  overflow: 'hidden'
                                }}
                              >
                                {/* Staff / Role Badge (Admin, Dev, Mod) */}
                                {(p.role === 'co' || (p.isAdmin && p.role !== 'dev' && p.role !== 'mod')) && (
                                  <PlayerListAdminIcon
                                    size={15}
                                    title={language === 'pt' ? 'Administrador Brickla' : 'Brickla Administrator'}
                                  />
                                )}
                                {p.role === 'dev' && (
                                  <PlayerListDevIcon
                                    size={15}
                                    title={language === 'pt' ? 'Desenvolvedor Brickla' : 'Brickla Developer'}
                                  />
                                )}
                                {p.role === 'mod' && (
                                  <PlayerListModIcon
                                    size={15}
                                    title={language === 'pt' ? 'Moderador Brickla' : 'Brickla Moderator'}
                                  />
                                )}

                                {/* Place Creator Badge */}
                                {p.isCreator && (
                                  <PlayerListCreatorIcon
                                    size={15}
                                    title={language === 'pt' ? 'Criador do Mapa' : 'Place Creator'}
                                  />
                                )}

                                {/* Friendship Status Icon (Friend, Incoming Request, Outgoing Pending Request) */}
                                {p.friendStatus === 'friend' && (
                                  <PlayerListFriendIcon
                                    size={15}
                                    title={language === 'pt' ? 'Seu Amigo' : 'Your Friend'}
                                  />
                                )}
                                {p.friendStatus === 'incoming' && (
                                  <PlayerListFriendIncomingIcon
                                    size={15}
                                    title={
                                      language === 'pt'
                                        ? 'Pedido de Amizade Recebido (Clique para aceitar)'
                                        : 'Friend Request Received (Click to accept)'
                                    }
                                  />
                                )}
                                {p.friendStatus === 'pending' && (
                                  <PlayerListFriendPendingIcon
                                    size={15}
                                    title={language === 'pt' ? 'Pedido de Amizade Enviado' : 'Friend Request Pending'}
                                  />
                                )}

                                <span
                                  style={{
                                    fontFamily: 'Arial, sans-serif',
                                    fontWeight: 'bold',
                                    fontSize: '13px',
                                    color: '#ffffff',
                                    textShadow: p.isLocal ? '1px 1px 0 #000000' : 'none',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis'
                                  }}
                                >
                                  {p.name}
                                </span>
                              </div>

                              {/* Right: Player Stat Columns */}
                              {scoreNames.length > 0 && (
                                <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                                  {scoreNames.map(sName => (
                                    <div
                                      key={`pstat_${p.uid}_${sName}`}
                                      style={{
                                        width: `${statColWidth}px`,
                                        textAlign: 'right',
                                        fontFamily: 'Arial, sans-serif',
                                        fontWeight: 'bold',
                                        fontSize: '13px',
                                        color: '#ffffff',
                                        whiteSpace: 'nowrap',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        paddingLeft: '4px'
                                      }}
                                    >
                                      {p.stats[sName] !== undefined ? String(p.stats[sName]) : '-'}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* SLIDE-OUT POPUP PANEL (Report Player / Friend Request) */}
                    {selectedLeaderboardPlayer && !isLeaderboardMinimized && (() => {
                      const targetUid = selectedLeaderboardPlayer.uid;
                      const isAlreadyFriend = sessionFriends.includes(targetUid);
                      const isIncomingReq = !isAlreadyFriend && sessionIncomingRequests.includes(targetUid);
                      const isPendingReq = !isAlreadyFriend && !isIncomingReq && sessionOutgoingRequests.includes(targetUid);

                      return (
                        <div
                          style={{
                            position: 'absolute',
                            top: `${(showStatHeaders ? 66 : 38) + selectedLeaderboardPlayer.rowIndex * 22}px`,
                            left: '-160px',
                            width: '158px',
                            zIndex: 1100,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px'
                          }}
                          onClick={e => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setReportedTargetName(selectedLeaderboardPlayer.name);
                              setShowReportModal(true);
                              setSelectedLeaderboardPlayer(null);
                            }}
                            style={{
                              width: '100%',
                              height: '28px',
                              backgroundColor: 'rgba(15, 15, 15, 0.85)',
                              border: '1px solid rgba(255, 255, 255, 0.25)',
                              color: '#ffffff',
                              fontFamily: 'Arial, sans-serif',
                              fontWeight: 'bold',
                              fontSize: '12px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                              padding: '0 8px'
                            }}
                          >
                            <PlayerListReportIcon size={14} />
                            <span>{language === 'pt' ? 'Denunciar Jogador' : 'Report Player'}</span>
                          </button>
                          {!isGuest && (
                            <button
                              type="button"
                              onClick={async () => {
                                const target = selectedLeaderboardPlayer;
                                setSelectedLeaderboardPlayer(null);
                                if (!profile?.uid || !target.uid || target.uid.startsWith('guest_') || target.uid.startsWith('rp_')) {
                                  return;
                                }
                                const targetRp = remotePlayers.find(
                                  p => p.uid === target.uid || p.displayName === target.name
                                );
                                try {
                                  if (isAlreadyFriend) {
                                    // Unfriend player
                                    const nextMyFriends = sessionFriends.filter(id => id !== target.uid);
                                    setSessionFriends(nextMyFriends);
                                    const myRef = doc(db, 'users', profile.uid);
                                    await updateDoc(myRef, { friends: nextMyFriends });

                                    const targetRef = doc(db, 'users', target.uid);
                                    const targetSnap = await getDoc(targetRef);
                                    if (targetSnap.exists()) {
                                      const tData = targetSnap.data();
                                      const tFriends = Array.isArray(tData.friends)
                                        ? tData.friends.filter((id: string) => id !== profile.uid)
                                        : [];
                                      await updateDoc(targetRef, { friends: tFriends });
                                    }
                                    pushInGameNotification({
                                      title: language === 'pt' ? 'Amizade Desfeita' : 'Unfriended',
                                      text: target.name,
                                      avatar: targetRp?.avatar || DEFAULT_GUEST_AVATAR,
                                      duration: 4
                                    });
                                  } else if (isIncomingReq) {
                                    // Accept incoming friend request directly
                                    const nextMyFriends = Array.from(new Set([...sessionFriends, target.uid]));
                                    const nextMyReqs = sessionIncomingRequests.filter(id => id !== target.uid);
                                    setSessionFriends(nextMyFriends);
                                    setSessionIncomingRequests(nextMyReqs);

                                    const myRef = doc(db, 'users', profile.uid);
                                    await updateDoc(myRef, { friends: nextMyFriends, friendRequests: nextMyReqs });

                                    const targetRef = doc(db, 'users', target.uid);
                                    const targetSnap = await getDoc(targetRef);
                                    if (targetSnap.exists()) {
                                      const tData = targetSnap.data();
                                      const tFriends = Array.from(new Set([...(tData.friends || []), profile.uid]));
                                      await updateDoc(targetRef, { friends: tFriends });
                                    }
                                    p2pRef.current?.sendNetworkMessage('FRIEND_ACCEPT_IN_GAME', {
                                      targetName: target.name,
                                      senderUid: profile.uid,
                                      senderAvatar: profile.avatar || DEFAULT_GUEST_AVATAR
                                    });
                                    pushInGameNotification({
                                      title: language === 'pt' ? 'Vocês são Amigos' : 'You are Friends',
                                      text: language === 'pt' ? `Com ${target.name}!` : `With ${target.name}!`,
                                      avatar: targetRp?.avatar || DEFAULT_GUEST_AVATAR,
                                      duration: 5
                                    });
                                  } else if (!isPendingReq) {
                                    // Send new friend request
                                    setSessionOutgoingRequests(prev => (prev.includes(target.uid) ? prev : [...prev, target.uid]));
                                    const targetRef = doc(db, 'users', target.uid);
                                    const targetSnap = await getDoc(targetRef);
                                    if (targetSnap.exists()) {
                                      const tData = targetSnap.data();
                                      const reqs = Array.isArray(tData.friendRequests) ? [...tData.friendRequests] : [];
                                      if (!reqs.includes(profile.uid)) {
                                        reqs.push(profile.uid);
                                        await updateDoc(targetRef, { friendRequests: reqs });
                                      }
                                    }
                                    p2pRef.current?.sendNetworkMessage('FRIEND_REQUEST_IN_GAME', {
                                      targetName: target.name,
                                      senderUid: profile.uid,
                                      senderAvatar: profile.avatar || DEFAULT_GUEST_AVATAR
                                    });
                                    pushInGameNotification({
                                      title: language === 'pt' ? 'Pedido Enviado' : 'Friend Request Sent',
                                      text: language === 'pt' ? `Para ${target.name}` : `To ${target.name}`,
                                      avatar: targetRp?.avatar || DEFAULT_GUEST_AVATAR,
                                      duration: 4
                                    });
                                  }
                                } catch (e) {
                                  console.warn('Friend action error:', e);
                                }
                              }}
                              style={{
                                width: '100%',
                                height: '28px',
                                backgroundColor: 'rgba(15, 15, 15, 0.85)',
                                border: '1px solid rgba(255, 255, 255, 0.25)',
                                color: '#ffffff',
                                fontFamily: 'Arial, sans-serif',
                                fontWeight: 'bold',
                                fontSize: '12px',
                                cursor: isPendingReq ? 'default' : 'pointer',
                                opacity: isPendingReq ? 0.8 : 1,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                                padding: '0 8px'
                              }}
                            >
                              {isAlreadyFriend ? (
                                <>
                                  <PlayerListUnfriendIcon size={14} />
                                  <span>{language === 'pt' ? 'Desfazer Amizade' : 'UnFriend Player'}</span>
                                </>
                              ) : isIncomingReq ? (
                                <>
                                  <PlayerListFriendIncomingIcon size={14} title="" />
                                  <span>{language === 'pt' ? 'Aceitar Amizade' : 'Accept Friend'}</span>
                                </>
                              ) : isPendingReq ? (
                                <>
                                  <PlayerListFriendPendingIcon size={14} title="" />
                                  <span>{language === 'pt' ? 'Pedido Pendente' : 'Request Pending'}</span>
                                </>
                              ) : (
                                <>
                                  <PlayerListFriendIncomingIcon size={14} title="" />
                                  <span>{language === 'pt' ? 'Enviar Pedido' : 'Send Request'}</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    {/* BOTTOM EXTEND TAB (extendTab button at .608 X) */}
                    <div
                      style={{
                        position: 'relative',
                        width: '100%',
                        height: '14px',
                        pointerEvents: 'auto'
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (isLeaderboardTabified) {
                            setIsLeaderboardTabified(false);
                            setIsLeaderboardMinimized(false);
                          } else {
                            setIsLeaderboardMinimized(prev => {
                              const next = !prev;
                              if (next) setIsLeaderboardMaximized(false);
                              return next;
                            });
                          }
                        }}
                        title={
                          isLeaderboardMinimized
                            ? (language === 'pt' ? 'Expandir Lista de Jogadores' : 'Expand PlayerList')
                            : (language === 'pt' ? 'Minimizar Lista de Jogadores' : 'Minimize PlayerList')
                        }
                        style={{
                          position: 'absolute',
                          left: '60.8%',
                          top: '1px',
                          width: '27px',
                          height: '11px',
                          backgroundColor: 'rgba(0, 0, 0, 0.45)',
                          border: '1px solid rgba(255, 255, 255, 0.25)',
                          borderTop: 'none',
                          borderRadius: '0 0 3px 3px',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '2px',
                          padding: 0
                        }}
                      >
                        <span style={{ width: '15px', height: '1px', backgroundColor: 'rgba(255,255,255,0.75)', display: 'block' }} />
                        <span style={{ width: '15px', height: '1px', backgroundColor: 'rgba(255,255,255,0.75)', display: 'block' }} />
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Classic NotificationScript.lua Bottom-Right Notification Tray (200x70, stacks up to 4, slides in/out) */}
              {inGameNotifications.map((notif, idx) => {
                // Resolve player avatar if notification is for a player or uses default logo placeholder
                const notifTitle = String(notif.title ?? '');
                const notifText = String(notif.text ?? '');
                const notifImage = typeof notif.image === 'string' ? notif.image : '';
                let resolvedNotifAvatar = notif.avatar;
                if (!resolvedNotifAvatar && notifImage && (notifImage.includes('icone2.png') || notifImage.toLowerCase().includes('avatar'))) {
                  const matchedRemote = remotePlayers.find(
                    rp => rp.displayName && (notifTitle.includes(String(rp.displayName)) || notifText.includes(String(rp.displayName)))
                  );
                  resolvedNotifAvatar = matchedRemote?.avatar || profile?.avatar || DEFAULT_GUEST_AVATAR;
                }
                const hasImage = !!(resolvedNotifAvatar || (notifImage && notifImage.trim() !== ''));
                const bottomOffset = 38 + idx * 75;
                return (
                  <div
                    key={notif.id}
                    onClick={() => {
                      if (notif.onClick) notif.onClick();
                      dismissInGameNotification(notif.id);
                    }}
                    style={{
                      position: 'absolute',
                      bottom: `${bottomOffset}px`,
                      right: '5px',
                      width: '200px',
                      height: '70px',
                      backgroundColor: 'rgba(0, 0, 0, 0.72)',
                      border: '2px solid rgba(255, 255, 255, 0.22)',
                      borderRadius: '6px',
                      color: '#ffffff',
                      fontFamily: 'Arial, sans-serif',
                      zIndex: 2500,
                      pointerEvents: 'auto',
                      cursor: notif.onClick ? 'pointer' : 'default',
                      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.65)',
                      boxSizing: 'border-box',
                      overflow: 'hidden',
                      userSelect: 'none',
                      transform: (notif.entering || notif.leaving) ? 'translateX(215px)' : 'translateX(0px)',
                      transition: 'transform 0.2s linear, bottom 0.2s linear'
                    }}
                  >
                    {/* NotificationImage (UDim2.new(0, 50, 0, 50) at (10, 10)) */}
                    {hasImage && (
                      <div
                        style={{
                          position: 'absolute',
                          left: '10px',
                          top: '10px',
                          width: '50px',
                          height: '50px',
                          backgroundColor: 'rgba(0, 0, 0, 0.35)',
                          border: '1px solid rgba(255, 255, 255, 0.18)',
                          borderRadius: '2px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden'
                        }}
                      >
                        {resolvedNotifAvatar ? (
                          <div style={{ transform: 'scale(0.82)', transformOrigin: 'center center', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <AvatarDisplay avatar={resolvedNotifAvatar} size="sm" />
                          </div>
                        ) : (
                          <img
                            src={notifImage}
                            alt=""
                            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                            referrerPolicy="no-referrer"
                          />
                        )}
                      </div>
                    )}

                    {/* NotificationTitle (ArialBold, Size18, Color3(0.97, 0.97, 0.97), TextStroke) */}
                    <div
                      style={{
                        position: 'absolute',
                        left: hasImage ? '68px' : '10px',
                        top: '11px',
                        width: hasImage ? '124px' : '180px',
                        height: '20px',
                        fontFamily: 'Arial, sans-serif',
                        fontWeight: 'bold',
                        fontSize: hasImage ? '15px' : '17px',
                        lineHeight: '20px',
                        color: '#f7f7f7',
                        textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000',
                        textAlign: 'center',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {notifTitle}
                    </div>

                    {/* NotificationText (Arial, Size14, Color3(0.92, 0.92, 0.92), TextWrap) */}
                    <div
                      style={{
                        position: 'absolute',
                        left: hasImage ? '68px' : '10px',
                        top: '33px',
                        width: hasImage ? '124px' : '180px',
                        height: '32px',
                        fontFamily: 'Arial, sans-serif',
                        fontSize: '13px',
                        lineHeight: '1.15',
                        color: '#ebebeb',
                        textAlign: 'center',
                        overflow: 'hidden',
                        wordBreak: 'break-word'
                      }}
                    >
                      {notifText}
                    </div>
                  </div>
                );
              })}

              {/* Classic makeFriend Popup (330x350 Center Dialog) */}
              {friendPopupRequest && (
                <div
                  style={{
                    position: 'fixed',
                    inset: 0,
                    zIndex: 999998,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'auto'
                  }}
                >
                  <div
                    style={{
                      width: friendPopupRequest.closing ? '0px' : '330px',
                      height: friendPopupRequest.closing ? '0px' : '350px',
                      backgroundColor: 'rgba(0, 0, 0, 0.82)',
                      border: '2px solid rgba(255, 255, 255, 0.25)',
                      borderRadius: '4px',
                      boxShadow: '0 8px 32px rgba(0, 0, 0, 0.8)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: friendPopupRequest.closing ? '0px' : '24px 20px',
                      overflow: 'hidden',
                      transition: 'width 0.35s cubic-bezier(0.165, 0.84, 0.44, 1), height 0.35s cubic-bezier(0.165, 0.84, 0.44, 1), padding 0.35s ease',
                      fontFamily: 'Arial, sans-serif',
                      color: '#ffffff',
                      textAlign: 'center',
                      boxSizing: 'border-box'
                    }}
                  >
                    <div style={{ fontWeight: 'bold', fontSize: '18px', lineHeight: '1.3', color: '#ffffff', textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000' }}>
                      {language === 'pt'
                        ? `Aceitar pedido de amizade de ${friendPopupRequest.fromName}?`
                        : `Accept Friend Request from ${friendPopupRequest.fromName}?`}
                    </div>
                    <div
                      style={{
                        width: '140px',
                        height: '140px',
                        backgroundColor: 'rgba(255,255,255,0.08)',
                        border: '1px solid rgba(255,255,255,0.2)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: '4px',
                        overflow: 'hidden'
                      }}
                    >
                      <AvatarDisplay
                        userId={friendPopupRequest.fromUid}
                        avatar={
                          friendPopupRequest.fromAvatar ||
                          remotePlayers.find(p => p.uid === friendPopupRequest.fromUid || p.displayName === friendPopupRequest.fromName)?.avatar ||
                          DEFAULT_GUEST_AVATAR
                        }
                        size="md"
                      />
                    </div>
                    <div style={{ display: 'flex', gap: '16px', width: '100%', justifyContent: 'center' }}>
                      <button
                        type="button"
                        onClick={async () => {
                          const req = friendPopupRequest;
                          setFriendPopupRequest(prev => prev ? { ...prev, closing: true } : null);
                          setTimeout(() => setFriendPopupRequest(null), 320);
                          if (profile?.uid && req.fromUid) {
                            try {
                              const myRef = doc(db, 'users', profile.uid);
                              const fromRef = doc(db, 'users', req.fromUid);
                              const myFriends = Array.from(new Set([...sessionFriends, ...(profile.friends || []), req.fromUid]));
                              const myReqs = sessionIncomingRequests.filter(id => id !== req.fromUid);
                              setSessionFriends(myFriends);
                              setSessionIncomingRequests(myReqs);
                              await updateDoc(myRef, { friends: myFriends, friendRequests: myReqs });
                              const fromSnap = await getDoc(fromRef);
                              if (fromSnap.exists()) {
                                const fData = fromSnap.data();
                                const fFriends = Array.from(new Set([...(fData.friends || []), profile.uid]));
                                await updateDoc(fromRef, { friends: fFriends });
                              }
                              p2pRef.current?.sendNetworkMessage('FRIEND_ACCEPT_IN_GAME', {
                                targetName: req.fromName,
                                senderUid: profile.uid,
                                senderAvatar: profile.avatar || DEFAULT_GUEST_AVATAR
                              });
                              pushInGameNotification({
                                title: language === 'pt' ? 'Vocês são Amigos' : 'You are Friends',
                                text: language === 'pt' ? `Com ${req.fromName}!` : `With ${req.fromName}!`,
                                avatar:
                                  req.fromAvatar ||
                                  remotePlayers.find(p => p.uid === req.fromUid || p.displayName === req.fromName)?.avatar ||
                                  DEFAULT_GUEST_AVATAR,
                                duration: 5
                              });
                            } catch (e) {
                              console.warn('Error accepting friend in game:', e);
                            }
                          }
                        }}
                        style={{
                          flex: 1,
                          maxWidth: '125px',
                          height: '42px',
                          backgroundColor: '#111111',
                          border: '2px solid #555555',
                          borderRadius: '4px',
                          color: '#ffffff',
                          fontFamily: 'Arial, sans-serif',
                          fontWeight: 'bold',
                          fontSize: '16px',
                          cursor: 'pointer'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = '#00ff00'; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = '#555555'; }}
                      >
                        {language === 'pt' ? 'Aceitar' : 'Accept'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFriendPopupRequest(prev => prev ? { ...prev, closing: true } : null);
                          setTimeout(() => setFriendPopupRequest(null), 320);
                        }}
                        style={{
                          flex: 1,
                          maxWidth: '125px',
                          height: '42px',
                          backgroundColor: '#111111',
                          border: '2px solid #555555',
                          borderRadius: '4px',
                          color: '#ffffff',
                          fontFamily: 'Arial, sans-serif',
                          fontWeight: 'bold',
                          fontSize: '16px',
                          cursor: 'pointer'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = '#ff0000'; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = '#555555'; }}
                      >
                        {language === 'pt' ? 'Recusar' : 'Decline'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Chat Messages Panel */}
              <div id="chatMessages" style={{ display: chatEnabled ? 'block' : 'none' }}>
                {chatLog.map((c, idx) => {
                  const senderStr = String(c.sender ?? '');
                  const textStr = String(c.text ?? '');
                  const isSystem = Boolean(c.isSystem) || senderStr === 'Sistema' || senderStr === 'System';
                  const senderColor = c.senderColor || (isSystem ? '#ffcc00' : '#00ff00');
                  const textColor = c.color || (isSystem ? '#ffdd66' : '#ffffff');
                  return (
                    <div key={idx} className="chatMessage">
                      <span style={{ color: senderColor, fontWeight: 'bold' }}>{senderStr}</span>
                      : <span style={{ color: textColor }}>{textStr}</span>
                    </div>
                  );
                })}
              </div>

              {/* Chat Input Bar - Disabled for guests */}
              {!isGuest && chatEnabled && (
                <div id="chatBarContainer">
                  <input 
                    ref={chatInputRef}
                    type="text" 
                    id="chatBar" 
                    value={chatInput}
                    onChange={e => setChatInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        handleSendChat(e as any);
                        chatInputRef.current?.blur();
                      } else if (e.key === 'Escape') {
                        chatInputRef.current?.blur();
                      }
                    }}
                    placeholder={
                      language === 'pt' 
                        ? (showMobileControls ? 'Toque para conversar...' : 'Clique para conversar ou pressione Enter ou /...') 
                        : (showMobileControls ? 'Tap to chat...' : 'Click to chat or press Enter or /...')
                    }
                  />
                  {chatInput.trim().length > 0 && (
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleSendChat(e as any);
                        chatInputRef.current?.blur();
                      }}
                      style={{
                        backgroundColor: '#00a859',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '4px',
                        padding: '4px 12px',
                        fontSize: '12px',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      {language === 'pt' ? 'Enviar' : 'Send'}
                    </button>
                  )}
                </div>
              )}

            </div>
            </ErrorBoundary>
          )}
          </div>

          {/* Script Editor Panel */}
          {activeTab !== 'viewport' && (
            <div className="flex-1 relative w-full h-full bg-white z-20 flex flex-col overflow-hidden">
              <ScriptEditor 
                initialCode={blocks.find(b => b.id === activeTab)?.source || ''} 
                onChange={(code) => {
                  const targetBlock = blocks.find(b => b.id === activeTab);
                  if (targetBlock) {
                    const updatedBlock = { ...targetBlock, source: code };
                    setBlocks(prev => prev.map(b => b.id === activeTab ? updatedBlock : b));
                    if (preTestBlocksRef.current) {
                      const existsInPreTest = preTestBlocksRef.current.some(b => b.id === activeTab);
                      if (existsInPreTest) {
                        preTestBlocksRef.current = preTestBlocksRef.current.map(b =>
                          b.id === activeTab ? { ...b, source: code } : b
                        );
                      } else {
                        preTestBlocksRef.current = [...preTestBlocksRef.current, updatedBlock];
                      }
                    }
                    if (activePlayMode) {
                      const parentId = targetBlock.type === 'Script' ? targetBlock.parentId : targetBlock.id;
                      if (parentId) {
                        const wrappedParent = activeSession.wrappedBlocksMap.get(parentId);
                        if (wrappedParent && wrappedParent._events) {
                          wrappedParent._events['touch'] = [];
                        }
                      }
                    }
                    if (p2pRef.current && computeHostAuthority()) {
                      p2pRef.current.sendBlockUpdate('update', updatedBlock);
                    }
                  }
                }}
              />
            </div>
          )}

          {/* RETRO COMMAND BAR (Brickla Studio command line) */}
          {mode === 'edit' && (
            <div 
              className="relative shrink-0 w-full bg-[#f0f0f0] border-t border-[#ababab] px-3 py-1.5 flex items-center gap-2 text-black font-sans z-20" 
              style={{ fontSize: '11px' }}
            >
              <span className="font-bold shrink-0 text-[#333]">Command Bar:</span>
              <form onSubmit={handleCommandSubmit} className="flex-1 flex gap-2" onClick={e => e.stopPropagation()}>
                <input 
                  type="text"
                  value={commandText}
                  onChange={e => setCommandText(e.target.value)}
                  placeholder=""
                  style={{ width: '100%', padding: '2px 6px', fontSize: '11px', fontFamily: 'monospace' }}
                />
                <button 
                  type="submit" 
                  className="px-4 default"
                  style={{ minWidth: '60px', height: '23px', padding: '0 12px', fontSize: '11px' }}
                >
                  {language === 'pt' ? 'Executar' : 'Run'}
                </button>
              </form>
            </div>
          )}

        </main>

        {/* D. EXPLORER AND PROPERTIES SIDEPANELS (Only in Studio Edit mode) */}
        {mode === 'edit' && (
          <aside className="w-[320px] bg-[#f0f0f0] border-l border-[#ababab] flex flex-col h-full shrink-0 z-10 text-black">
            <div className="flex-1 h-1/2 border-b border-[#ababab] flex flex-col overflow-hidden">
              <Explorer 
                blocks={blocks} 
                selectedId={selectedBlockId} 
                selectedIds={selectedBlockIds}
                onSelect={handleSelectBlock}
                onDelete={handleDeleteBlock}
                onContextMenu={(e, id, location) => {
                  e.preventDefault();
                  setContextMenu({
                    visible: true,
                    x: e.clientX,
                    y: e.clientY,
                    targetBlockId: id,
                    targetType: 'explorer',
                    location: location
                  });
                }}
                onOpenScript={(id) => {
                  const b = blocks.find(x => x.id === id);
                  if (b) {
                     if (!openTabs.find(t => t.id === id)) {
                        setOpenTabs([...openTabs, { id, name: b.name || 'Script', type: 'script' }]);
                     }
                     setActiveTab(id);
                  }
                }}
                onAddBlock={(newBlock) => {
                  setBlocks(prev => [...prev, newBlock]);
                  if (newBlock.type === 'Script') {
                    if (!openTabs.find(t => t.id === newBlock.id)) {
                      setOpenTabs(prev => [...prev, { id: newBlock.id, name: newBlock.name || 'Script', type: 'script' }]);
                    }
                    setActiveTab(newBlock.id);
                  }
                }}
                onReparent={(draggedIds, newParentId) => {
                  const normalizedParent = (!newParentId || newParentId === 'Base' || newParentId === 'Workspace' || newParentId === 'ROOT_BASE') ? undefined : newParentId;
                  setBlocks(prev => prev.map(b => draggedIds.includes(b.id) ? { ...b, parentId: normalizedParent } : b));
                }}
              />
            </div>
            <div className="flex-1 h-1/2 overflow-y-auto bg-white flex flex-col">
              <Properties 
                selectedId={selectedBlockId}
                block={selectedBlock} 
                onChange={handleBlockChange} 
                baseplate={baseplate}
                onChangeBaseplate={setBaseplate}
                userAvatar={profile?.avatar}
                allBlocks={blocks}
                onUpdateBlocksBatch={handleUpdateBlocksBatch}
                onAddBlock={(newBlock) => setBlocks(prev => [...prev, newBlock])}
                onOpenScript={(id) => {
                  const b = blocks.find(x => x.id === id);
                  if (b) {
                     if (!openTabs.find(t => t.id === id)) {
                        setOpenTabs(prev => [...prev, { id, name: b.name || 'Script', type: 'script' }]);
                     }
                     setActiveTab(id);
                  }
                }}
              />
            </div>
          </aside>
        )}

          </div>

        </div>

        {/* WINDOW STATUS BAR */}
        {mode === 'edit' && (
          <div className="status-bar" style={{ minHeight: '22px', fontSize: '11.5px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 8px', userSelect: 'none', borderTop: '1px solid #ababab', backgroundColor: '#f0f0f0' }}>
            <p className="status-bar-field" style={{ margin: 0, padding: '2px 4px' }}>
              Active parts: {blocks.length} | Tool selected: {activeTool.toUpperCase()}
            </p>
            <p className="status-bar-field" style={{ margin: 0, padding: '2px 4px', textAlign: 'right' }}>
              Brickla Studio v1.4.2
            </p>
          </div>
        )}

        {/* FLOATING RETRO RIGHT-CLICK CONTEXT MENU */}
        {contextMenu && contextMenu.visible && (
          <div 
            className="absolute bg-[#f0f0f0] border-2 shadow-[2px_2px_10px_rgba(0,0,0,0.35)] text-[11px] font-sans text-black z-[99999] select-none py-1"
            style={{
              left: `${contextMenu.x}px`,
              top: `${contextMenu.y}px`,
              minWidth: '160px',
              borderStyle: 'outset',
              borderColor: '#ffffff #808080 #808080 #ffffff',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {contextMenu.targetType === 'explorer' ? (
                <>
                    {contextMenu.targetBlockId && (
                        <>
                            <div className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer" onClick={() => {
                                const b = blocks.find(x => x.id === contextMenu.targetBlockId);
                                if (b) {
                                    const name = prompt("Enter new name:", b.name || '');
                                    if (name !== null) {
                                        const updated = [...blocks];
                                        const idx = updated.findIndex(x => x.id === b.id);
                                        updated[idx] = { ...b, name };
                                        setBlocks(updated);
                                    }
                                }
                                setContextMenu(null);
                            }}>Rename</div>
                            <div className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer" onClick={() => { handleDeleteBlock(contextMenu.targetBlockId!); setContextMenu(null); }}>Delete</div>
                            <div className="border-t border-[#ababab] my-1" />
                        </>
                    )}
                    <div 
                      className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer flex items-center justify-between"
                      onClick={() => {
                        handleSaveModel();
                        setContextMenu(null);
                      }}
                    >
                      <span>{language === 'pt' ? 'Salvar Modelo' : 'Save As Model'}</span>
                      <span className="text-[9px] text-gray-400">.brkm</span>
                    </div>
                    <div className="border-t border-[#ababab] my-1" />
                    <div className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer" onClick={() => {
                        const targetParent = contextMenu.targetBlockId || contextMenu.location;
                        const parentId = (!targetParent || targetParent === 'Base' || targetParent === 'Workspace') ? undefined : targetParent;
                        const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Script', parentId, name: 'Script', source: 'print("Hello World!")', x: 0, y: 0, z: 0, color: '#ffffff' };
                        setBlocks(prev => [...prev, newBlock as any]);
                        if (!openTabs.find(t => t.id === newBlock.id)) {
                           setOpenTabs(prev => [...prev, { id: newBlock.id, name: 'Script', type: 'script' }]);
                        }
                        setActiveTab(newBlock.id);
                        setContextMenu(null);
                    }}>Add Script</div>
                    {(contextMenu.location === 'InitialItems' || contextMenu.targetBlockId === 'InitialItems') && (
                      <div className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer" onClick={() => {
                          const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Tool', parentId: 'InitialItems', name: 'Tool', has3DModel: false, x: 0, y: 0, z: 0, color: '#ffffff' };
                          setBlocks(prev => [...prev, newBlock as any]);
                          setContextMenu(null);
                      }}>Add Tool</div>
                    )}
                    <div className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer" onClick={() => {
                        const targetParent = contextMenu.targetBlockId || contextMenu.location;
                        const parentId = (!targetParent || targetParent === 'Base' || targetParent === 'Workspace') ? undefined : targetParent;
                        const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Folder', parentId, name: 'Folder', x: 0, y: 0, z: 0, color: '#ffffff' };
                        setBlocks(prev => [...prev, newBlock as any]);
                        setContextMenu(null);
                    }}>Add Folder</div>
                    <div className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer" onClick={() => {
                        const targetParent = contextMenu.targetBlockId || contextMenu.location;
                        const parentId = (!targetParent || targetParent === 'Base' || targetParent === 'Workspace') ? undefined : targetParent;
                        const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Image', parentId, name: 'Image', face: 'Front', textureUrl: '', x: 0, y: 0, z: 0, color: '#ffffff' };
                        setBlocks(prev => [...prev, newBlock as any]);
                        setContextMenu(null);
                    }}>Add Image</div>
                    <div className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer" onClick={() => {
                        const targetParent = contextMenu.targetBlockId || contextMenu.location;
                        const parentId = (!targetParent || targetParent === 'Base' || targetParent === 'Workspace') ? undefined : targetParent;
                        const newBlock = { id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 4), type: 'Model', parentId, name: 'Object', modelAssetId: '', scale: [1, 1, 1], x: 0, y: 2, z: 0, color: '#ffffff', solid: true, anchored: true, pinned: true };
                        setBlocks(prev => [...prev, newBlock as any]);
                        setContextMenu(null);
                    }}>Add Object</div>
                </>
            ) : (
                <>
                    <div 
                      className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer flex items-center justify-between"
                      onClick={() => {
                        handleDuplicateSelected();
                        setContextMenu(null);
                      }}
                    >
                      <span>{language === 'pt' ? 'Duplicar' : 'Duplicate'}</span>
                      <span className="text-[9px] text-gray-500 hover:text-white">Ctrl+D</span>
                    </div>
                    <div 
                      className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer flex items-center justify-between"
                      onClick={() => {
                        handleDeleteSelected();
                        setContextMenu(null);
                      }}
                    >
                      <span>{language === 'pt' ? 'Excluir' : 'Delete'}</span>
                      <span className="text-[9px] text-gray-500 hover:text-white">Del</span>
                    </div>
                    <div className="border-t border-[#ababab] my-1" />
                    <div 
                      className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer flex items-center justify-between"
                      onClick={() => {
                        handleSaveModel();
                        setContextMenu(null);
                      }}
                    >
                      <span>{language === 'pt' ? 'Salvar Modelo' : 'Save As Model'}</span>
                      <span className="text-[9px] text-gray-400">.brkm</span>
                    </div>
                    <div className="border-t border-[#ababab] my-1" />
                    <div 
                      className="px-4 py-1 hover:bg-[#000080] hover:text-white cursor-pointer"
                      onClick={() => {
                        handleSelectBlock(null);
                        setContextMenu(null);
                      }}
                    >
                      {language === 'pt' ? 'Desmarcar Tudo' : 'Deselect All'}
                    </div>
                </>
            )}
          </div>
        )}
        {/* BRICKLA DEVELOPER CONSOLE (Exclusive to Map Owner & Brickla Admins, or Studio Edit Mode) */}
        {(isOwnerOrAdmin || mode === 'edit') && createPortal(
          <DeveloperConsole
            visible={showDevConsole}
            onClose={() => setShowDevConsole(false)}
            game={game}
            profile={profile}
            blocks={blocks}
            onBlockUpdate={(action, updatedBlock) => {
              blockApplierRef.current?.applyLocalMutation(action, updatedBlock);
            }}
            remotePlayers={remotePlayers}
            health={health}
            setHealth={setHealth}
            walkSpeedRef={walkSpeedRef}
            onReloadMap={reloadMap}
            onKickPlayer={(targetUid, reason, targetName) => {
              const myUid =
                activeSession.p2pManager?.getMyUid?.() ||
                p2pRef.current?.getMyUid?.() ||
                profile?.uid ||
                '';
              const myName = resolvedDisplayName;
              const isSelf =
                (targetUid && targetUid === myUid) ||
                (targetName &&
                  (targetName.toLowerCase() === myName.toLowerCase() ||
                    targetName.toLowerCase() === 'me'));

              if (isSelf) {
                if (document.pointerLockElement) {
                  try { document.exitPointerLock(); } catch {}
                }
                p2pRef.current?.destroy();
                setShowDevConsole(false);
                setGameError({
                  type: 'kicked',
                  isFatal: true,
                  message:
                    reason ||
                    (language === 'pt'
                      ? 'Você foi expulso deste servidor.'
                      : 'You were kicked from this experience.')
                });
                return;
              }

              if (serverId && !computeHostAuthority() && !isOwnerOrAdmin) return;
              p2pRef.current?.kickPlayer(targetUid, reason, targetName);
              if (targetUid) {
                p2pRef.current?.sendNetworkMessageToUid(targetUid, 'REMOTE_PLAYER_ACTION', {
                  targetUid,
                  targetName,
                  action: 'kick',
                  reason
                });
              } else {
                p2pRef.current?.sendNetworkMessage('REMOTE_PLAYER_ACTION', {
                  targetUid,
                  targetName,
                  action: 'kick',
                  reason
                });
              }
            }}
            onOpenScriptInStudio={(scriptId) => {
              const b = blocks.find(x => x.id === scriptId);
              if (b) {
                if (mode !== 'edit') setMode('edit');
                if (isTesting) setIsTesting(false);
                if (!openTabs.find(t => t.id === scriptId)) {
                  setOpenTabs(prev => [...prev, { id: scriptId, name: b.name || 'Script', type: 'script' }]);
                }
                setActiveTab(scriptId);
                setShowDevConsole(false);
              }
            }}
            isStudioMode={mode === 'edit'}
            language={language}
          />,
          document.getElementById('root')!
        )}

        {/* Travel Confirmation Popup (330x350) & Travel Message UI via document.body Portal */}
        {teleportState.active && typeof document !== 'undefined' && createPortal(
          <>
            {(teleportState.status === 'confirming' || teleportState.status === 'failed') && (
              <div
                id="TeleportPopupOverlay"
                style={{
                  position: 'fixed',
                  inset: 0,
                  zIndex: 1000001,
                  backgroundColor: 'rgba(0, 0, 0, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  pointerEvents: 'auto',
                  userSelect: 'none'
                }}
              >
                <div
                  id="Popup"
                  style={{
                    width: teleportState.closingPopup ? '0px' : '330px',
                    height: teleportState.closingPopup ? '0px' : '350px',
                    backgroundColor: 'rgba(20, 20, 20, 0.88)',
                    border: '2px solid #555555',
                    borderRadius: '4px',
                    boxShadow: '0 10px 35px rgba(0, 0, 0, 0.85)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: teleportState.closingPopup ? '0px' : '24px 22px',
                    overflow: 'hidden',
                    transition: 'width 0.35s cubic-bezier(0.165, 0.84, 0.44, 1), height 0.35s cubic-bezier(0.165, 0.84, 0.44, 1), padding 0.35s ease',
                    fontFamily: 'Arial, sans-serif',
                    color: '#ffffff',
                    textAlign: 'center',
                    boxSizing: 'border-box'
                  }}
                >
                  <div
                    id="PopupText"
                    style={{
                      fontFamily: 'Arial, sans-serif',
                      fontWeight: 'bold',
                      fontSize: '18px',
                      lineHeight: '1.35',
                      color: '#ffffff',
                      textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000',
                      marginTop: '4px'
                    }}
                  >
                    {teleportState.status === 'failed'
                      ? (teleportState.error || (language === 'pt'
                          ? 'Falha no teletransporte. Permissão insuficiente ou o mapa de destino não existe.'
                          : 'Teleport failed. Insufficient privileges or target place does not exist.'))
                      : (teleportState.customMessage || (language === 'pt'
                          ? `Deseja sair deste jogo e ir para "${teleportState.destinationTitle || `Mapa #${teleportState.targetId}`}"?`
                          : `Would you like to leave this game and go to "${teleportState.destinationTitle || `Place #${teleportState.targetId}`}"?`))}
                  </div>

                  <div
                    id="PopupImage"
                    style={{
                      width: '150px',
                      height: '150px',
                      backgroundColor: 'rgba(0, 0, 0, 0.45)',
                      border: '1px solid rgba(255, 255, 255, 0.2)',
                      borderRadius: '2px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                      flexShrink: 0
                    }}
                  >
                    {teleportState.destinationThumb ? (
                      <img
                        src={teleportState.destinationThumb}
                        alt={teleportState.destinationTitle || 'Place'}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <img
                        src={appConfig.assets.logoIcon}
                        alt="Place"
                        style={{ width: '72px', height: '72px', objectFit: 'contain', opacity: 0.85 }}
                      />
                    )}
                  </div>

                  {teleportState.status === 'confirming' ? (
                    <div style={{ display: 'flex', gap: '16px', width: '100%', justifyContent: 'center' }}>
                      <button
                        id="AcceptButton"
                        type="button"
                        onClick={handleConfirmTeleport}
                        style={{
                          flex: 1,
                          maxWidth: '128px',
                          height: '42px',
                          backgroundColor: '#000000',
                          border: '2px solid #666666',
                          borderRadius: '4px',
                          color: '#ffffff',
                          fontFamily: 'Arial, sans-serif',
                          fontWeight: 'bold',
                          fontSize: '17px',
                          cursor: 'pointer',
                          transition: 'border-color 0.15s, background-color 0.15s'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = '#00ff00'; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = '#666666'; }}
                      >
                        {language === 'pt' ? 'Ir' : 'Leave'}
                      </button>
                      <button
                        id="DeclineButton"
                        type="button"
                        onClick={handleCancelTeleport}
                        style={{
                          flex: 1,
                          maxWidth: '128px',
                          height: '42px',
                          backgroundColor: '#000000',
                          border: '2px solid #666666',
                          borderRadius: '4px',
                          color: '#ffffff',
                          fontFamily: 'Arial, sans-serif',
                          fontWeight: 'bold',
                          fontSize: '17px',
                          cursor: 'pointer',
                          transition: 'border-color 0.15s, background-color 0.15s'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = '#ff0000'; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = '#666666'; }}
                      >
                        {language === 'pt' ? 'Ficar' : 'Stay'}
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', width: '100%', justifyContent: 'center' }}>
                      <button
                        id="OKButton"
                        type="button"
                        onClick={handleCancelTeleport}
                        style={{
                          width: '128px',
                          height: '42px',
                          backgroundColor: '#000000',
                          border: '2px solid #666666',
                          borderRadius: '4px',
                          color: '#ffffff',
                          fontFamily: 'Arial, sans-serif',
                          fontWeight: 'bold',
                          fontSize: '17px',
                          cursor: 'pointer'
                        }}
                        onMouseEnter={e => { e.currentTarget.style.borderColor = '#ffffff'; }}
                        onMouseLeave={e => { e.currentTarget.style.borderColor = '#666666'; }}
                      >
                        OK
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {(teleportState.status === 'started' ||
              teleportState.status === 'waiting_server' ||
              teleportState.status === 'teleporting') && (
              <div
                id="TeleportMessageUI"
                style={{
                  position: 'fixed',
                  inset: 0,
                  zIndex: 1000001,
                  backgroundColor: 'rgba(110, 110, 110, 0.72)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  pointerEvents: 'auto',
                  userSelect: 'none',
                  fontFamily: 'Arial, sans-serif'
                }}
              >
                <div
                  style={{
                    fontFamily: 'Arial, sans-serif',
                    fontWeight: 'bold',
                    fontSize: '24px',
                    color: '#ffffff',
                    textShadow: '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000',
                    textAlign: 'center',
                    padding: '0 24px'
                  }}
                >
                  {teleportState.status === 'started' && (language === 'pt' ? 'Teletransporte iniciado...' : 'Teleport started...')}
                  {teleportState.status === 'waiting_server' && (language === 'pt' ? 'Solicitando servidor...' : 'Requesting server...')}
                  {teleportState.status === 'teleporting' && (language === 'pt' ? 'Teletransportando...' : 'Teleporting...')}
                </div>
              </div>
            )}
          </>,
          document.body
        )}

      </div>
    </div>
  );
}
