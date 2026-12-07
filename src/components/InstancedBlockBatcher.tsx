import React, { useMemo, useRef, useEffect, useImperativeHandle, forwardRef } from 'react';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { Block } from '../types';
import appConfig from '../config/appConfig';
import { studsToUnits, unitsToStuds } from '../../Engine/constants';
import {
  dispatchEntityClick,
  dispatchEntityMouseDown,
  dispatchEntityMouseUp
} from '../api/GameApiBridge';
import {
  sharedBoxGeometry,
  sharedSphereGeometry,
  sharedCylinderGeometry,
  sharedConeGeometry,
  sharedTruncatedConeGeometry,
  getSharedWedgeGeometry,
  getSharedCornerWedgeGeometry
} from './blockRenderingShared';

const CHUNK_SIZE_STUDS = 128;

const INSTANCED_ELIGIBLE_SHAPES = new Set([
  'cube',
  'sphere',
  'cylinder',
  'cone',
  'truncated_cone',
  'ramp',
  'wedge_corner',
  'spawn',
  'lava',
  'bounce',
  'speed',
  'teleport'
]);

export function canInstanceBlock(
  block: Block,
  opts: {
    hasChildImages: boolean;
    isSelected: boolean;
    activePlayMode: boolean;
    isPinned: boolean;
  }
): boolean {
  if (!block || !block.id) return false;
  if (opts.hasChildImages || opts.isSelected) return false;
  if (block.type === 'Model' || block.type === 'Script' || block.type === 'Folder' || block.type === 'Image' || block.type === 'Sound' || block.type === 'Tool') {
    return false;
  }
  if ((block as any).isTool || block.modelAssetId || block.modelUrl) return false;
  if (block.textureUrl || block.textureId) return false;
  if (block.lightEnabled) return false;
  if (opts.activePlayMode && !opts.isPinned) return false;

  const shape = (block.shape || 'cube') as string;
  return INSTANCED_ELIGIBLE_SHAPES.has(shape);
}

export interface InstancedBlockBatcherHandle {
  hasBlock: (blockId: string) => boolean;
  updateTransform: (
    blockId: string,
    posUnits: [number, number, number],
    rotDeg: [number, number, number]
  ) => boolean;
}

interface InstancedBlockBatcherProps {
  blocks: Block[];
  isEditing: boolean;
  activeTool: 'select' | 'move' | 'grow' | 'rotate' | 'script' | 'build' | 'delete';
  onSelect: (block: Block, isMulti?: boolean) => void;
  onUpdateBlock: (updated: Block) => void;
  onDeleteBlock: (id: string) => void;
  onReadyChange?: (ready: boolean) => void;
}

interface BlockBucketData {
  key: string;
  shapeKey: string;
  matBucketKey: string;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
  isTransparent: boolean;
  opacity: number;
  baseMaterialType: string;
  specialKind: 'normal' | 'neon' | 'lava' | 'bounce' | 'speed' | 'teleport' | 'spawn';
  blocks: Block[];
  matrices: Float32Array;
  colors: Float32Array;
}

interface StudBucketData {
  key: string;
  isTransparent: boolean;
  opacity: number;
  renderOrder: number;
  blocks: Block[];
  matrices: Float32Array;
  colors: Float32Array;
  repeats: Float32Array;
}

interface InstanceEntryLocation {
  mesh: THREE.InstancedMesh;
  index: number;
  block: Block;
  scaleUnits: [number, number, number];
}

// Reusable scratch objects to prevent GC during batch building and transform updates
const _dummyObj = new THREE.Object3D();
const _scratchColor = new THREE.Color();
const _scratchMat4 = new THREE.Matrix4();
const _scratchPos = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _scratchEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _scratchScale = new THREE.Vector3();

// Shared geometry getter for primitive shapes
function getGeometryForShape(shapeKey: string): THREE.BufferGeometry {
  switch (shapeKey) {
    case 'sphere':
      return sharedSphereGeometry;
    case 'cylinder':
      return sharedCylinderGeometry;
    case 'cone':
      return sharedConeGeometry;
    case 'truncated_cone':
      return sharedTruncatedConeGeometry;
    case 'ramp':
      return getSharedWedgeGeometry();
    case 'wedge_corner':
      return getSharedCornerWedgeGeometry();
    default:
      return sharedBoxGeometry;
  }
}

// Shared material pool across chunks so Three.js shares shader programs and uniform state
const sharedInstancedMaterialPool = new Map<string, THREE.MeshStandardMaterial>();

function getSharedInstancedMaterial(
  specialKind: BlockBucketData['specialKind'],
  baseMaterialType: string,
  isTransparent: boolean,
  opacity: number
): THREE.MeshStandardMaterial {
  const qOpacity = isTransparent ? Math.max(0.05, Math.min(0.95, Math.round(opacity * 20) / 20)) : 1;
  const key = `${specialKind}_${baseMaterialType}_${isTransparent ? 't' : 'o'}_${qOpacity}`;
  const cached = sharedInstancedMaterialPool.get(key);
  if (cached) return cached;

  let roughness = 0.40;
  let metalness = 0.05;

  switch (baseMaterialType) {
    case 'ice':
      roughness = 0.05;
      metalness = 0.15;
      break;
    case 'glass':
      roughness = 0.08;
      metalness = 0.20;
      break;
    case 'metal':
      roughness = 0.20;
      metalness = 0.85;
      break;
    case 'neon':
      roughness = 0.20;
      metalness = 0.05;
      break;
    case 'wood':
      roughness = 0.85;
      metalness = 0.05;
      break;
    case 'rubber':
      roughness = 0.95;
      metalness = 0.05;
      break;
  }

  let emissive = '#000000';
  let emissiveIntensity = 0;
  let useInstanceColorForEmissive = false;

  if (specialKind === 'neon') {
    roughness = 0.20;
    emissive = '#ffffff';
    emissiveIntensity = 0.8;
    useInstanceColorForEmissive = true;
  } else if (specialKind === 'lava') {
    roughness = 0.20;
    emissive = '#ffffff';
    emissiveIntensity = 0.8;
    useInstanceColorForEmissive = true;
  } else if (specialKind === 'bounce') {
    roughness = 0.30;
    emissive = '#ffffff';
    emissiveIntensity = 0.5;
    useInstanceColorForEmissive = true;
  } else if (specialKind === 'speed') {
    roughness = 0.30;
    emissive = '#ffffff';
    emissiveIntensity = 0.6;
    useInstanceColorForEmissive = true;
  } else if (specialKind === 'teleport') {
    roughness = 0.20;
    emissive = '#ffffff';
    emissiveIntensity = 0.7;
    useInstanceColorForEmissive = true;
  } else if (specialKind === 'spawn') {
    roughness = 0.50;
    emissive = '#1d4ed8';
    emissiveIntensity = 0.1;
  }

  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness,
    metalness,
    transparent: isTransparent,
    opacity: qOpacity,
    depthWrite: !isTransparent,
    emissive,
    emissiveIntensity
  });

  if (useInstanceColorForEmissive) {
    mat.customProgramCacheKey = () => 'instanced_emissive_vcolor_v1';
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
          totalEmissiveRadiance *= vColor.rgb;
        #endif`
      );
    };
  }

  sharedInstancedMaterialPool.set(key, mat);
  return mat;
}

const sharedStudsMaterialPool = new Map<string, THREE.MeshStandardMaterial>();
let _configuredStudsBaseTexture: THREE.Texture | null = null;

function getSharedInstancedStudsMaterial(
  baseStudsTexture: THREE.Texture,
  opacity: number
): THREE.MeshStandardMaterial {
  if (_configuredStudsBaseTexture !== baseStudsTexture) {
    baseStudsTexture.wrapS = THREE.RepeatWrapping;
    baseStudsTexture.wrapT = THREE.RepeatWrapping;
    baseStudsTexture.colorSpace = THREE.SRGBColorSpace;
    baseStudsTexture.needsUpdate = true;
    _configuredStudsBaseTexture = baseStudsTexture;
  }

  const qOpacity = Math.max(0.01, Math.min(1, Math.round(opacity * 20) / 20));
  const key = `studs_${baseStudsTexture.uuid}_${qOpacity}`;
  const cached = sharedStudsMaterialPool.get(key);
  if (cached) return cached;

  const mat = new THREE.MeshStandardMaterial({
    map: baseStudsTexture,
    color: '#ffffff',
    roughness: 0.45,
    metalness: 0.02,
    transparent: true,
    opacity: qOpacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });

  mat.customProgramCacheKey = () => 'instanced_studs_repeat_v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <uv_pars_vertex>',
        `#include <uv_pars_vertex>
        attribute vec2 aStudRepeat;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        #ifdef USE_MAP
          vMapUv *= aStudRepeat;
        #endif`
      );
  };

  sharedStudsMaterialPool.set(key, mat);
  return mat;
}

function getBlockAppearance(block: Block) {
  let blockTransparency = 0;
  if (block.visible === false) blockTransparency = 1;
  else if (block.transparency !== undefined) blockTransparency = Math.max(0, Math.min(1, Number(block.transparency)));
  else if (block.opacity !== undefined) blockTransparency = Math.max(0, Math.min(1, 1 - Number(block.opacity)));
  else if (block.material === 'glass') blockTransparency = 0.5;
  else if (block.material === 'ice') blockTransparency = 0.2;

  const blockOpacity = Math.max(0, Math.min(1, 1 - blockTransparency));
  const isTransparent = blockTransparency > 0.001;
  const qOpacity = isTransparent ? Math.max(0.05, Math.min(0.95, Math.round(blockOpacity * 20) / 20)) : 1;

  const shape = (block.shape || 'cube') as string;
  let specialKind: BlockBucketData['specialKind'] = 'normal';
  let renderShapeKey = shape;
  let hasStuds = false;
  let colorHex = block.color || '#cccccc';

  if (shape === 'lava' || block.action === 'lava') {
    specialKind = 'lava';
    renderShapeKey = 'cube';
    colorHex = block.color || '#ef4444';
  } else if (shape === 'bounce' || block.action === 'bounce') {
    specialKind = 'bounce';
    renderShapeKey = 'cube';
    colorHex = block.color || '#eab308';
  } else if (shape === 'speed' || block.action === 'speed_boost') {
    specialKind = 'speed';
    renderShapeKey = 'cube';
    colorHex = block.color || '#06b6d4';
  } else if (shape === 'teleport' || block.action === 'teleport') {
    specialKind = 'teleport';
    renderShapeKey = 'cube';
    colorHex = block.color || '#a855f7';
  } else if (shape === 'spawn') {
    specialKind = 'spawn';
    renderShapeKey = 'cube';
    colorHex = block.color || '#3b82f6';
  } else {
    if (block.material === 'neon') {
      specialKind = 'neon';
    }
    if (shape === 'cube') {
      hasStuds = true;
    }
  }

  return {
    blockOpacity,
    isTransparent,
    qOpacity,
    specialKind,
    renderShapeKey,
    hasStuds,
    colorHex,
    baseMaterialType: block.material || 'plastic'
  };
}

const InstancedChunkMesh: React.FC<{
  bucket: BlockBucketData;
  isEditing: boolean;
  activeTool: InstancedBlockBatcherProps['activeTool'];
  onSelect: InstancedBlockBatcherProps['onSelect'];
  onUpdateBlock: InstancedBlockBatcherProps['onUpdateBlock'];
  onDeleteBlock: InstancedBlockBatcherProps['onDeleteBlock'];
  registerInstanceLocations: (mesh: THREE.InstancedMesh, blocks: Block[], add: boolean) => void;
}> = React.memo(({
  bucket,
  isEditing,
  activeTool,
  onSelect,
  onUpdateBlock,
  onDeleteBlock,
  registerInstanceLocations
}) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const pointerDownInfoRef = useRef<{ time: number; x: number; y: number; instanceId: number } | null>(null);
  const lastDispatchedClickAtRef = useRef<number>(0);

  const geometry = useMemo(() => getGeometryForShape(bucket.shapeKey), [bucket.shapeKey]);
  const material = useMemo(
    () =>
      getSharedInstancedMaterial(
        bucket.specialKind,
        bucket.baseMaterialType,
        bucket.isTransparent,
        bucket.opacity
      ),
    [bucket.specialKind, bucket.baseMaterialType, bucket.isTransparent, bucket.opacity]
  );

  const count = bucket.blocks.length;

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || count === 0) return;

    mesh.count = count;
    mesh.frustumCulled = false;
    mesh.renderOrder = bucket.renderOrder;

    // Copy precomputed matrices and colors directly into the InstancedMesh buffers
    const matArr = mesh.instanceMatrix.array as Float32Array;
    if (matArr.length >= bucket.matrices.length) {
      matArr.set(bucket.matrices);
    }
    mesh.instanceMatrix.needsUpdate = true;

    if (!mesh.instanceColor || mesh.instanceColor.count < count) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    }
    (mesh.instanceColor.array as Float32Array).set(bucket.colors);
    mesh.instanceColor.needsUpdate = true;

    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();

    registerInstanceLocations(mesh, bucket.blocks, true);
    return () => {
      registerInstanceLocations(mesh, bucket.blocks, false);
    };
  }, [bucket, count, registerInstanceLocations]);

  const handleClick = (e: any) => {
    const idx = e.instanceId;
    if (idx === undefined || idx < 0 || idx >= bucket.blocks.length) return;
    const block = bucket.blocks[idx];
    if (!block) return;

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
    const idx = e.instanceId;
    if (idx === undefined || idx < 0 || idx >= bucket.blocks.length) return;
    const block = bucket.blocks[idx];
    if (!block) return;

    if (!isEditing) {
      e.stopPropagation();
      if (document.pointerLockElement) return;
      const cx = e.clientX ?? e.nativeEvent?.changedTouches?.[0]?.clientX ?? 0;
      const cy = e.clientY ?? e.nativeEvent?.changedTouches?.[0]?.clientY ?? 0;
      pointerDownInfoRef.current = { time: Date.now(), x: cx, y: cy, instanceId: idx };
      const hitPoint = e.point
        ? { x: unitsToStuds(e.point.x), y: unitsToStuds(e.point.y), z: unitsToStuds(e.point.z) }
        : undefined;
      dispatchEntityMouseDown(block.id, hitPoint, e.button ?? 0);
      return;
    }

    if (e.button === 2 && isEditing) {
      e.stopPropagation();
      onSelect(block);
    }
  };

  const handlePointerUp = (e: any) => {
    const idx = e.instanceId;
    if (idx === undefined || idx < 0 || idx >= bucket.blocks.length) return;
    const block = bucket.blocks[idx];
    if (!block) return;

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

      if (pointerDownInfoRef.current && pointerDownInfoRef.current.instanceId === idx && (e.button ?? 0) === 0) {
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

  if (count === 0) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, material, count]}
      frustumCulled={false}
      castShadow={bucket.castShadow}
      receiveShadow={bucket.receiveShadow}
      renderOrder={bucket.renderOrder}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      dispose={null}
    />
  );
});

const InstancedStudsChunkMesh: React.FC<{
  bucket: StudBucketData;
  baseStudsTexture: THREE.Texture;
  registerStudLocations: (mesh: THREE.InstancedMesh, blocks: Block[], add: boolean) => void;
}> = React.memo(({ bucket, baseStudsTexture, registerStudLocations }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const count = bucket.blocks.length;

  const geometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(1, 1);
    geom.rotateX(-Math.PI / 2);
    geom.translate(0, 0.506, 0);
    geom.setAttribute('aStudRepeat', new THREE.InstancedBufferAttribute(bucket.repeats, 2));
    return geom;
  }, [bucket.repeats]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const material = useMemo(
    () => getSharedInstancedStudsMaterial(baseStudsTexture, 0.7 * bucket.opacity),
    [baseStudsTexture, bucket.opacity]
  );

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || count === 0) return;

    mesh.count = count;
    mesh.frustumCulled = false;
    mesh.renderOrder = bucket.renderOrder;

    const matArr = mesh.instanceMatrix.array as Float32Array;
    if (matArr.length >= bucket.matrices.length) {
      matArr.set(bucket.matrices);
    }
    mesh.instanceMatrix.needsUpdate = true;

    if (!mesh.instanceColor || mesh.instanceColor.count < count) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    }
    (mesh.instanceColor.array as Float32Array).set(bucket.colors);
    mesh.instanceColor.needsUpdate = true;

    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();

    registerStudLocations(mesh, bucket.blocks, true);
    return () => {
      registerStudLocations(mesh, bucket.blocks, false);
    };
  }, [bucket, count, registerStudLocations]);

  if (count === 0) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, material, count]}
      frustumCulled={false}
      castShadow={false}
      receiveShadow={false}
      renderOrder={bucket.renderOrder}
      raycast={() => null}
      dispose={null}
    />
  );
});

export const InstancedBlockBatcher = forwardRef<InstancedBlockBatcherHandle, InstancedBlockBatcherProps>(
  function InstancedBlockBatcher(
    {
      blocks,
      isEditing,
      activeTool,
      onSelect,
      onUpdateBlock,
      onDeleteBlock,
      onReadyChange
    },
    ref
  ) {
    const baseStudsTexture = useTexture(appConfig.assets.studsTexture);

    const blockLocationsRef = useRef<Map<string, InstanceEntryLocation>>(new Map());
    const studLocationsRef = useRef<Map<string, InstanceEntryLocation>>(new Map());
    const liveTransformsRef = useRef<Map<string, {
      sourceBlock: Block;
      posUnits: [number, number, number];
      rotDeg: [number, number, number];
    }>>(new Map());

    const registerInstanceLocations = React.useCallback(
      (mesh: THREE.InstancedMesh, chunkBlocks: Block[], add: boolean) => {
        const map = blockLocationsRef.current;
        if (add) {
          for (let i = 0; i < chunkBlocks.length; i++) {
            const b = chunkBlocks[i];
            const s = b.scale || [1, 1, 1];
            const live = liveTransformsRef.current.get(b.id);
            if (live && live.sourceBlock !== b) {
              liveTransformsRef.current.delete(b.id);
            }
            map.set(b.id, {
              mesh,
              index: i,
              block: b,
              scaleUnits: [studsToUnits(s[0]), studsToUnits(s[1]), studsToUnits(s[2])]
            });
          }
        } else {
          for (let i = 0; i < chunkBlocks.length; i++) {
            const cur = map.get(chunkBlocks[i].id);
            if (cur && cur.mesh === mesh) {
              map.delete(chunkBlocks[i].id);
            }
          }
        }
      },
      []
    );

    const registerStudLocations = React.useCallback(
      (mesh: THREE.InstancedMesh, chunkBlocks: Block[], add: boolean) => {
        const map = studLocationsRef.current;
        if (add) {
          for (let i = 0; i < chunkBlocks.length; i++) {
            const b = chunkBlocks[i];
            const s = b.scale || [1, 1, 1];
            map.set(b.id, {
              mesh,
              index: i,
              block: b,
              scaleUnits: [studsToUnits(s[0]), studsToUnits(s[1]), studsToUnits(s[2])]
            });
          }
        } else {
          for (let i = 0; i < chunkBlocks.length; i++) {
            const cur = map.get(chunkBlocks[i].id);
            if (cur && cur.mesh === mesh) {
              map.delete(chunkBlocks[i].id);
            }
          }
        }
      },
      []
    );

    useImperativeHandle(
      ref,
      () => ({
        hasBlock: (blockId: string): boolean => {
          return blockLocationsRef.current.has(blockId);
        },
        updateTransform: (
          blockId: string,
          posUnits: [number, number, number],
          rotDeg: [number, number, number]
        ): boolean => {
          const loc = blockLocationsRef.current.get(blockId);
          if (!loc) return false;

          liveTransformsRef.current.set(blockId, {
            sourceBlock: loc.block,
            posUnits: [posUnits[0], posUnits[1], posUnits[2]],
            rotDeg: [rotDeg[0] || 0, rotDeg[1] || 0, rotDeg[2] || 0]
          });

          _scratchPos.set(posUnits[0], posUnits[1], posUnits[2]);
          _scratchEuler.set(
            THREE.MathUtils.degToRad(rotDeg[0] || 0),
            THREE.MathUtils.degToRad(rotDeg[1] || 0),
            THREE.MathUtils.degToRad(rotDeg[2] || 0),
            'XYZ'
          );
          _scratchQuat.setFromEuler(_scratchEuler);
          _scratchScale.set(loc.scaleUnits[0], loc.scaleUnits[1], loc.scaleUnits[2]);
          _scratchMat4.compose(_scratchPos, _scratchQuat, _scratchScale);

          loc.mesh.setMatrixAt(loc.index, _scratchMat4);
          loc.mesh.instanceMatrix.needsUpdate = true;
          loc.mesh.frustumCulled = false;
          loc.mesh.boundingSphere = null;
          loc.mesh.boundingBox = null;

          const studLoc = studLocationsRef.current.get(blockId);
          if (studLoc) {
            studLoc.mesh.setMatrixAt(studLoc.index, _scratchMat4);
            studLoc.mesh.instanceMatrix.needsUpdate = true;
            studLoc.mesh.frustumCulled = false;
            studLoc.mesh.boundingSphere = null;
            studLoc.mesh.boundingBox = null;
          }
          return true;
        }
      }),
      []
    );

    const { blockBuckets, studBuckets } = useMemo(() => {
      const grouped = new Map<string, {
        shapeKey: string;
        matBucketKey: string;
        castShadow: boolean;
        receiveShadow: boolean;
        renderOrder: number;
        isTransparent: boolean;
        opacity: number;
        baseMaterialType: string;
        specialKind: BlockBucketData['specialKind'];
        blocks: Block[];
      }>();

      const groupedStuds = new Map<string, {
        isTransparent: boolean;
        opacity: number;
        renderOrder: number;
        blocks: Block[];
      }>();

      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const app = getBlockAppearance(b);

        // Skip completely invisible blocks to eliminate pointless GPU draw/fill cost
        if (app.blockOpacity <= 0.001) continue;

        const cx = Math.floor((b.x || 0) / CHUNK_SIZE_STUDS);
        const cz = Math.floor((b.z || 0) / CHUNK_SIZE_STUDS);
        const rawScale = b.scale || [1, 1, 1];
        const volume = rawScale[0] * rawScale[1] * rawScale[2];

        const castShadow = app.specialKind === 'spawn' ? false : (app.blockOpacity > 0.5 && volume >= 0.01);
        const receiveShadow = !app.isTransparent;
        const renderOrder = app.isTransparent ? 10 : 0;

        const matBucketKey = `${app.specialKind}_${app.baseMaterialType}_${app.isTransparent ? 't' : 'o'}_${app.qOpacity}`;
        const bucketKey = `${cx}_${cz}|${app.renderShapeKey}|${matBucketKey}|${castShadow ? 1 : 0}`;

        let entry = grouped.get(bucketKey);
        if (!entry) {
          entry = {
            shapeKey: app.renderShapeKey,
            matBucketKey,
            castShadow,
            receiveShadow,
            renderOrder,
            isTransparent: app.isTransparent,
            opacity: app.qOpacity,
            baseMaterialType: app.baseMaterialType,
            specialKind: app.specialKind,
            blocks: []
          };
          grouped.set(bucketKey, entry);
        }
        entry.blocks.push(b);

        if (app.hasStuds && app.blockOpacity > 0.01) {
          const studsRenderOrder = app.isTransparent ? 11 : 1;
          const studKey = `${cx}_${cz}|${app.isTransparent ? 't' : 'o'}_${app.qOpacity}`;
          let studEntry = groupedStuds.get(studKey);
          if (!studEntry) {
            studEntry = {
              isTransparent: app.isTransparent,
              opacity: app.qOpacity,
              renderOrder: studsRenderOrder,
              blocks: []
            };
            groupedStuds.set(studKey, studEntry);
          }
          studEntry.blocks.push(b);
        }
      }

      const builtBuckets: BlockBucketData[] = [];
      for (const [key, g] of grouped.entries()) {
        const count = g.blocks.length;
        const matrices = new Float32Array(count * 16);
        const colors = new Float32Array(count * 3);

        for (let i = 0; i < count; i++) {
          const b = g.blocks[i];
          const app = getBlockAppearance(b);
          const s = b.scale || [1, 1, 1];
          const live = liveTransformsRef.current.get(b.id);
          const useLive = Boolean(live && live.sourceBlock === b);
          if (useLive && live) {
            _dummyObj.position.set(live.posUnits[0], live.posUnits[1], live.posUnits[2]);
            _dummyObj.rotation.set(
              THREE.MathUtils.degToRad(live.rotDeg[0] || 0),
              THREE.MathUtils.degToRad(live.rotDeg[1] || 0),
              THREE.MathUtils.degToRad(live.rotDeg[2] || 0),
              'XYZ'
            );
          } else {
            _dummyObj.position.set(studsToUnits(b.x || 0), studsToUnits(b.y || 0), studsToUnits(b.z || 0));
            _dummyObj.rotation.set(
              THREE.MathUtils.degToRad(b.rotation?.[0] || 0),
              THREE.MathUtils.degToRad(b.rotation?.[1] || 0),
              THREE.MathUtils.degToRad(b.rotation?.[2] || 0),
              'XYZ'
            );
          }
          _dummyObj.scale.set(studsToUnits(s[0]), studsToUnits(s[1]), studsToUnits(s[2]));
          _dummyObj.updateMatrix();
          _dummyObj.matrix.toArray(matrices, i * 16);

          _scratchColor.set(app.colorHex);
          colors[i * 3] = _scratchColor.r;
          colors[i * 3 + 1] = _scratchColor.g;
          colors[i * 3 + 2] = _scratchColor.b;
        }

        builtBuckets.push({
          key,
          shapeKey: g.shapeKey,
          matBucketKey: g.matBucketKey,
          castShadow: g.castShadow,
          receiveShadow: g.receiveShadow,
          renderOrder: g.renderOrder,
          isTransparent: g.isTransparent,
          opacity: g.opacity,
          baseMaterialType: g.baseMaterialType,
          specialKind: g.specialKind,
          blocks: g.blocks,
          matrices,
          colors
        });
      }

      const builtStuds: StudBucketData[] = [];
      for (const [key, g] of groupedStuds.entries()) {
        const count = g.blocks.length;
        const matrices = new Float32Array(count * 16);
        const colors = new Float32Array(count * 3);
        const repeats = new Float32Array(count * 2);

        for (let i = 0; i < count; i++) {
          const b = g.blocks[i];
          const s = b.scale || [1, 1, 1];
          const live = liveTransformsRef.current.get(b.id);
          const useLive = Boolean(live && live.sourceBlock === b);
          if (useLive && live) {
            _dummyObj.position.set(live.posUnits[0], live.posUnits[1], live.posUnits[2]);
            _dummyObj.rotation.set(
              THREE.MathUtils.degToRad(live.rotDeg[0] || 0),
              THREE.MathUtils.degToRad(live.rotDeg[1] || 0),
              THREE.MathUtils.degToRad(live.rotDeg[2] || 0),
              'XYZ'
            );
          } else {
            _dummyObj.position.set(studsToUnits(b.x || 0), studsToUnits(b.y || 0), studsToUnits(b.z || 0));
            _dummyObj.rotation.set(
              THREE.MathUtils.degToRad(b.rotation?.[0] || 0),
              THREE.MathUtils.degToRad(b.rotation?.[1] || 0),
              THREE.MathUtils.degToRad(b.rotation?.[2] || 0),
              'XYZ'
            );
          }
          _dummyObj.scale.set(studsToUnits(s[0]), studsToUnits(s[1]), studsToUnits(s[2]));
          _dummyObj.updateMatrix();
          _dummyObj.matrix.toArray(matrices, i * 16);

          _scratchColor.set(b.color || '#cccccc');
          colors[i * 3] = _scratchColor.r;
          colors[i * 3 + 1] = _scratchColor.g;
          colors[i * 3 + 2] = _scratchColor.b;

          repeats[i * 2] = Math.max(0.5, Math.round(s[0] * 2) / 2);
          repeats[i * 2 + 1] = Math.max(0.5, Math.round(s[2] * 2) / 2);
        }

        builtStuds.push({
          key,
          isTransparent: g.isTransparent,
          opacity: g.opacity,
          renderOrder: g.renderOrder,
          blocks: g.blocks,
          matrices,
          colors,
          repeats
        });
      }

      return { blockBuckets: builtBuckets, studBuckets: builtStuds };
    }, [blocks]);

    useEffect(() => {
      onReadyChange?.(true);
    }, [blockBuckets, onReadyChange]);

    return (
      <group>
        {blockBuckets.map(bucket => (
          <InstancedChunkMesh
            key={bucket.key}
            bucket={bucket}
            isEditing={isEditing}
            activeTool={activeTool}
            onSelect={onSelect}
            onUpdateBlock={onUpdateBlock}
            onDeleteBlock={onDeleteBlock}
            registerInstanceLocations={registerInstanceLocations}
          />
        ))}
        {baseStudsTexture && studBuckets.map(bucket => (
          <InstancedStudsChunkMesh
            key={bucket.key}
            bucket={bucket}
            baseStudsTexture={baseStudsTexture}
            registerStudLocations={registerStudLocations}
          />
        ))}
      </group>
    );
  }
);
