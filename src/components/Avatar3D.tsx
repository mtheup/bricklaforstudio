import * as THREE from 'three';
import React, { Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Canvas, useLoader, useThree } from '@react-three/fiber';
import { OrbitControls, ContactShadows, useTexture, Decal, useGLTF } from '@react-three/drei';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { Avatar as AvatarType } from '../types';
import { useResolvedAvatarState, useUserProfile } from '../hooks/useResolvedAvatar';
import { ResolvedAvatar, resolveAvatar } from '../services/assetService';
import appConfig from '../config/appConfig';
import { ShirtLayer, ShirtV2Overlay, ShirtTemplateOverlay, isShirtTemplateTexture } from '../../Engine/ShirtOverlay';
import { isValidUrl } from '../utils';

export { isValidUrl };
export const USER_FALLBACK_AVATAR_URL = appConfig.assets.defaultAvatarPlaceholder;

export class SafeHatErrorBoundary extends React.Component<{ children: React.ReactNode; resetKey?: string }, { hasError: boolean, prevUrl?: string }> {
  state: { hasError: boolean; prevUrl?: string } = { hasError: false, prevUrl: undefined };
  
  static getDerivedStateFromProps(props: any, state: any) {
    const hatModelNode = props.children?.props?.children?.props?.children;
    const url = props.resetKey ?? hatModelNode?.props?.url;
    if (url !== state.prevUrl) {
      return { hasError: false, prevUrl: url };
    }
    return null;
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.warn("Failed to load 3D hat model, hiding it.", error);
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

class SafeTextureErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey?: string; fallback?: React.ReactNode },
  { hasError: boolean; prevKey?: string }
> {
  state: { hasError: boolean; prevKey?: string } = { hasError: false, prevKey: undefined };

  static getDerivedStateFromProps(props: any, state: any) {
    if (props.resetKey !== state.prevKey) {
      return { hasError: false, prevKey: props.resetKey };
    }
    return null;
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.warn("Failed to load avatar texture, using fallback.", error);
  }

  render() {
    if (this.state.hasError) return this.props.fallback ?? null;
    return this.props.children;
  }
}

export class Avatar3DErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: any, info: any) {
    console.error("3D Avatar Render Failed", error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-transparent select-none">
          <img
            src={USER_FALLBACK_AVATAR_URL}
            alt="User Avatar"
            className="w-full h-full object-contain pointer-events-none"
            loading="lazy"
          />
        </div>
      );
    }
    return this.props.children;
  }
}

function TexturedFace({ url }: { url: string }) {
  const texture = useTexture(url);

  useEffect(() => {
    if (texture) {
      texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
    }
  }, [texture]);

  return (
    <Decal
      position={[0, -0.05, 0.58]}
      rotation={[0, 0, 0]}
      scale={[0.95, 0.95, 0.95]}
    >
      <meshStandardMaterial 
        map={texture} 
        transparent={true} 
        alphaTest={0.5} 
        depthWrite={false}
        polygonOffset 
        polygonOffsetFactor={-10}
      />
    </Decal>
  );
}

function OptionalSuspense({ defer, children }: { defer?: boolean; children: React.ReactNode }) {
  if (defer) return <>{children}</>;
  return <Suspense fallback={null}>{children}</Suspense>;
}

function Face({ faceUrl, deferSuspense = false }: { faceUrl?: string; deferSuspense?: boolean }) {
  const DEFAULT_FACE_URL = appConfig.assets.defaultFaceUrl;
  const url = faceUrl && isValidUrl(faceUrl) ? faceUrl : DEFAULT_FACE_URL;

  return (
    <SafeTextureErrorBoundary resetKey={url}>
      <OptionalSuspense defer={deferSuspense}><TexturedFace url={url} /></OptionalSuspense>
    </SafeTextureErrorBoundary>
  );
}

function TShirtPlane({ url }: { url: string }) {
  const texture = useTexture(url);

  useEffect(() => {
    if (texture) {
      texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
    }
  }, [texture]);

  return (
    <mesh position={[0, 0, 0.518]} renderOrder={10}>
      <planeGeometry args={[1.96, 1.96]} />
      <meshStandardMaterial
        map={texture}
        transparent={true}
        alphaTest={0.05}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-16}
        polygonOffsetUnits={-16}
      />
    </mesh>
  );
}

function TexturedShirt({ url, torsoColor }: { url: string, torsoColor: string }) {
  const texture = useTexture(url);

  useEffect(() => {
    if (texture) {
      texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
    }
  }, [texture]);

  // Imagem 7:2 = camisa (template com torso + braços); qualquer outra proporção = T-shirt antiga
  const isTemplate = isShirtTemplateTexture(texture);

  return (
    <group position={[0, 0.6, 0]}>
      {/* Torso Base */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[2.0, 2.0, 1.0]} />
        <meshStandardMaterial color={torsoColor} roughness={0.3} />
        {isTemplate && <ShirtTemplateOverlay texture={texture} part="torso" />}
      </mesh>
      {/* Front Shirt - Glued to surface (T-shirt antiga) */}
      {!isTemplate && <TShirtPlane url={url} />}
    </group>
  );
}

function ShoulderStudsOverlay({ leftArmColor, rightArmColor }: { leftArmColor: string, rightArmColor: string }) {
  const studsTexture = useTexture('/coisas/studs.png');
  
  const armStuds = useMemo(() => {
    if (!studsTexture) return null;
    const t = studsTexture.clone();
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 1);
    t.needsUpdate = true;
    return t;
  }, [studsTexture]);

  useEffect(() => {
    return () => {
      armStuds?.dispose();
    };
  }, [armStuds]);

  return (
    <group position={[0, 0.6, 0]}>
      {armStuds && (
        <mesh position={[-1.5, 1.002, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[0.98, 0.98]} />
          <meshStandardMaterial 
            map={armStuds} 
            color={leftArmColor}
            roughness={0.4}
            metalness={0.15}
            transparent={true}
            opacity={0.22}
          />
        </mesh>
      )}

      {armStuds && (
        <mesh position={[1.5, 1.002, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[0.98, 0.98]} />
          <meshStandardMaterial 
            map={armStuds} 
            color={rightArmColor}
            roughness={0.4}
            metalness={0.15}
            transparent={true}
            opacity={0.22}
          />
        </mesh>
      )}
    </group>
  );
}

function OBJHatModel({ url, scale, offset, rotation }: { 
  url: string; 
  scale?: [number, number, number]; 
  offset?: [number, number, number]; 
  rotation?: [number, number, number]; 
}) {
  const obj = useLoader(OBJLoader, url);
  const cloned = useMemo(() => {
    const s = obj.clone(true);
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach((m: any) => {
            m.metalness = 0;
            m.roughness = 1;
            m.needsUpdate = true;
          });
        }
      }
    });
    return s;
  }, [obj]);

  return (
    <primitive 
      object={cloned} 
      position={offset || [0, 0, 0]} 
      scale={scale || [1, 1, 1]} 
      rotation={rotation ? [rotation[0] * Math.PI / 180, rotation[1] * Math.PI / 180, rotation[2] * Math.PI / 180] : [0, 0, 0]} 
    />
  );
}

function GLTFHatModel({ url, scale, offset, rotation }: { 
  url: string; 
  scale?: [number, number, number]; 
  offset?: [number, number, number]; 
  rotation?: [number, number, number]; 
}) {
  const { scene } = useGLTF(url);
  const cloned = useMemo(() => {
    const s = scene.clone();
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach((m: any) => {
            m.metalness = 0;
            m.roughness = 1;
            m.needsUpdate = true;
          });
        }
      }
    });
    return s;
  }, [scene]);

  return (
    <primitive 
      object={cloned} 
      position={offset || [0, 0, 0]} 
      scale={scale || [1, 1, 1]} 
      rotation={rotation ? [rotation[0] * Math.PI / 180, rotation[1] * Math.PI / 180, rotation[2] * Math.PI / 180] : [0, 0, 0]} 
    />
  );
}

function VoxelHatMesh({ blocks }: { blocks: any[] }) {
  const fitFactor = useMemo(() => {
    if (!blocks || blocks.length === 0) return 1;
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    blocks.forEach(b => {
      if (b.x < minX) minX = b.x;
      if (b.x > maxX) maxX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.y > maxY) maxY = b.y;
      if (b.z < minZ) minZ = b.z;
      if (b.z > maxZ) maxZ = b.z;
    });
    const maxDim = Math.max(maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1);
    return maxDim > 0 ? 1.5 / maxDim : 1;
  }, [blocks]);

  return (
    <group scale={[fitFactor, fitFactor, fitFactor]}>
      {blocks.map((b, idx) => (
        <mesh key={b.id || idx} position={[b.x, b.y, b.z]} scale={b.scale || [1, 1, 1]} castShadow receiveShadow>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color={b.color || '#cccccc'} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

function HatModel({ url, scale, offset, rotation }: { 
  url: string; 
  scale?: [number, number, number]; 
  offset?: [number, number, number]; 
  rotation?: [number, number, number]; 
}) {
  const cleanUrl = (url || '').split('?')[0].toLowerCase();
  const isObj = cleanUrl.endsWith('.obj') || url.toLowerCase().includes('.obj');

  if (isObj) {
    return <OBJHatModel url={url} scale={scale} offset={offset} rotation={rotation} />;
  }
  return <GLTFHatModel url={url} scale={scale} offset={offset} rotation={rotation} />;
}

function CharacterMesh({ avatar, deferSuspenseToParent = false }: { avatar: ResolvedAvatar; deferSuspenseToParent?: boolean }) {
  const headColor = avatar.headColor || '#FFD700';
  const torsoColor = avatar.torsoColor || '#1B1B1B';
  const leftArmColor = avatar.leftArmColor || '#E5E5E5';
  const rightArmColor = avatar.rightArmColor || '#E5E5E5';
  const leftLegColor = avatar.leftLegColor || '#1B1B1B';
  const rightLegColor = avatar.rightLegColor || '#1B1B1B';

  const headPoints = useMemo(() => {
    const points = [];
    const radius = 0.58; // Slightly smaller than 0.65, larger than 0.5
    const height = 1.05; // Slightly smaller than 1.15, taller than 0.9
    const cornerRadius = 0.12;
    
    // Bottom
    points.push(new THREE.Vector2(0, -height / 2));
    points.push(new THREE.Vector2(radius - cornerRadius, -height / 2));
    
    // Bottom corner
    for (let i = 0; i <= 8; i++) {
      const angle = (i / 8) * (Math.PI / 2);
      points.push(new THREE.Vector2(
        radius - cornerRadius + Math.sin(angle) * cornerRadius,
        -height / 2 + cornerRadius - Math.cos(angle) * cornerRadius
      ));
    }
    
    // Top corner
    for (let i = 0; i <= 8; i++) {
      const angle = (i / 8) * (Math.PI / 2);
      points.push(new THREE.Vector2(
        radius - cornerRadius + Math.cos(angle) * cornerRadius,
        height / 2 - cornerRadius + Math.sin(angle) * cornerRadius
      ));
    }
    
    // Top
    points.push(new THREE.Vector2(0, height / 2));
    return points;
  }, []);

  return (
    <group position={[0, -0.3, 0]}>
      {/* Head Group */}
      <group position={[0, 2.1, 0]}>
        {/* Main Head Body */}
        <mesh castShadow>
          <latheGeometry args={[headPoints, 64]} />
          <meshStandardMaterial color={headColor} roughness={0.3} />
          {/* Face Decal (Stuck to surface) */}
          <Face faceUrl={avatar.faceUrl} deferSuspense={deferSuspenseToParent} />
        </mesh>
      </group>

      {/* Torso */}
      <mesh position={[0, 0.6, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.0, 2.0, 1.0]} />
        <meshStandardMaterial color={torsoColor} roughness={0.3} />
        {avatar.shirtV2Url && isValidUrl(avatar.shirtV2Url) && (
          <SafeTextureErrorBoundary resetKey={`shirtv2:t:${avatar.shirtV2Url}`}>
            <OptionalSuspense defer={deferSuspenseToParent}>
              <ShirtV2Overlay url={avatar.shirtV2Url} part="torso" />
            </OptionalSuspense>
          </SafeTextureErrorBoundary>
        )}
        {avatar.tshirtUrl && isValidUrl(avatar.tshirtUrl) && (
          <SafeTextureErrorBoundary resetKey={`tshirt:${avatar.tshirtUrl}`}>
            <OptionalSuspense defer={deferSuspenseToParent}>
              <TShirtPlane url={avatar.tshirtUrl} />
            </OptionalSuspense>
          </SafeTextureErrorBoundary>
        )}
        {!avatar.tshirtUrl && avatar.shirtUrl && isValidUrl(avatar.shirtUrl) && (
          <SafeTextureErrorBoundary resetKey={`shirt:t:${avatar.shirtUrl}`}>
            <OptionalSuspense defer={deferSuspenseToParent}>
              <ShirtLayer
                url={avatar.shirtUrl}
                part="torso"
                tshirt={<TShirtPlane url={avatar.shirtUrl} />}
                skipIfTemplate={!!avatar.shirtV2Url}
              />
            </OptionalSuspense>
          </SafeTextureErrorBoundary>
        )}
      </mesh>

      {/* Arms */}
      <mesh position={[-1.5, 0.6, 0]} castShadow>
        <boxGeometry args={[1.0, 2.0, 1.0]} />
        <meshStandardMaterial color={leftArmColor} roughness={0.3} />
        {avatar.shirtV2Url && isValidUrl(avatar.shirtV2Url) ? (
          <SafeTextureErrorBoundary resetKey={`shirtv2:l:${avatar.shirtV2Url}`}>
            <OptionalSuspense defer={deferSuspenseToParent}>
              <ShirtV2Overlay url={avatar.shirtV2Url} part="leftArm" />
            </OptionalSuspense>
          </SafeTextureErrorBoundary>
        ) : (!avatar.tshirtUrl && avatar.shirtUrl && isValidUrl(avatar.shirtUrl)) ? (
          <SafeTextureErrorBoundary resetKey={`shirt:l:${avatar.shirtUrl}`}>
            <OptionalSuspense defer={deferSuspenseToParent}>
              <ShirtLayer url={avatar.shirtUrl} part="leftArm" />
            </OptionalSuspense>
          </SafeTextureErrorBoundary>
        ) : null}
      </mesh>
      <mesh position={[1.5, 0.6, 0]} castShadow>
        <boxGeometry args={[1.0, 2.0, 1.0]} />
        <meshStandardMaterial color={rightArmColor} roughness={0.3} />
        {avatar.shirtV2Url && isValidUrl(avatar.shirtV2Url) ? (
          <SafeTextureErrorBoundary resetKey={`shirtv2:r:${avatar.shirtV2Url}`}>
            <OptionalSuspense defer={deferSuspenseToParent}>
              <ShirtV2Overlay url={avatar.shirtV2Url} part="rightArm" />
            </OptionalSuspense>
          </SafeTextureErrorBoundary>
        ) : (!avatar.tshirtUrl && avatar.shirtUrl && isValidUrl(avatar.shirtUrl)) ? (
          <SafeTextureErrorBoundary resetKey={`shirt:r:${avatar.shirtUrl}`}>
            <OptionalSuspense defer={deferSuspenseToParent}>
              <ShirtLayer url={avatar.shirtUrl} part="rightArm" />
            </OptionalSuspense>
          </SafeTextureErrorBoundary>
        ) : null}
      </mesh>

      {/* Legs - Touching each other */}
      <mesh position={[-0.5, -1.25, 0]} castShadow>
        <boxGeometry args={[1.0, 1.7, 1.0]} />
        <meshStandardMaterial color={leftLegColor} roughness={0.3} />
      </mesh>
      <mesh position={[0.5, -1.25, 0]} castShadow>
        <boxGeometry args={[1.0, 1.7, 1.0]} />
        <meshStandardMaterial color={rightLegColor} roughness={0.3} />
      </mesh>

      {/* Custom Hat Model - relative to head */}
      {avatar.wornHats && avatar.wornHats.length > 0 && (
        avatar.wornHats.map((wHat, hatIndex) => (
          <React.Fragment key={wHat.id || hatIndex}>
            {wHat.modelUrl && isValidUrl(wHat.modelUrl) ? (
              <SafeHatErrorBoundary resetKey={wHat.modelUrl}>
                <OptionalSuspense defer={deferSuspenseToParent}>
                  <group position={[0, 2.65, 0]}>
                    <HatModel 
                      url={wHat.modelUrl} 
                      scale={wHat.modelScale as any} 
                      offset={wHat.modelOffset as any} 
                      rotation={wHat.modelRotation as any} 
                    />
                  </group>
                </OptionalSuspense>
              </SafeHatErrorBoundary>
            ) : wHat.modelData && wHat.modelData.length > 0 ? (
              <SafeHatErrorBoundary resetKey={wHat.id || `voxel_${hatIndex}`}>
                <OptionalSuspense defer={deferSuspenseToParent}>
                  <group position={[0, 2.65, 0]}>
                    <VoxelHatMesh blocks={wHat.modelData} />
                  </group>
                </OptionalSuspense>
              </SafeHatErrorBoundary>
            ) : null}
          </React.Fragment>
        ))
      )}

      {/* Shoulder Studs Overlay from studs.png (excluded from head) */}
      <SafeTextureErrorBoundary resetKey={`${leftArmColor}|${rightArmColor}`}>
        <OptionalSuspense defer={deferSuspenseToParent}>
          <ShoulderStudsOverlay
            leftArmColor={leftArmColor}
            rightArmColor={rightArmColor}
          />
        </OptionalSuspense>
      </SafeTextureErrorBoundary>
    </group>
  );
}

interface SnapshotJob {
  key: string;
  avatar: ResolvedAvatar;
  zoomOut: boolean;
  seq: number;
  resolvers?: Array<(dataUrl: string | null) => void>;
}

const MAX_SNAPSHOT_CACHE = 250;
const snapshotCache = new Map<string, string>();
const snapshotQueue: SnapshotJob[] = [];
const queuedKeys = new Set<string>();
const cacheListeners = new Set<() => void>();
const hostListeners = new Set<() => void>();
let currentSnapshotJob: SnapshotJob | null = null;
let snapshotSeq = 0;
let snapshotHostRoot: Root | null = null;

function getAvatarCacheKey(avatar: ResolvedAvatar, zoomOut: boolean): string {
  const hatsKey = (avatar.wornHats || [])
    .map((h) => {
      const dataLen = h.modelData ? h.modelData.length : 0;
      const sample = h.modelData && h.modelData.length > 0
        ? `${h.modelData[0]?.x},${h.modelData[0]?.y},${h.modelData[0]?.color || ''}`
        : '';
      return `${h.id || ''}:${h.modelUrl || ''}:${JSON.stringify(h.modelScale || null)}:${JSON.stringify(h.modelOffset || null)}:${JSON.stringify(h.modelRotation || null)}:${dataLen}:${sample}`;
    })
    .join('|');

  return [
    zoomOut ? '1' : '0',
    avatar.headColor || '',
    avatar.torsoColor || '',
    avatar.leftArmColor || '',
    avatar.rightArmColor || '',
    avatar.leftLegColor || '',
    avatar.rightLegColor || '',
    avatar.faceUrl || '',
    avatar.shirtUrl || '',
    avatar.tshirtUrl || '',
    avatar.shirtV2Url || '',
    hatsKey,
  ].join('::');
}

function setCachedSnapshot(key: string, dataUrl: string) {
  if (snapshotCache.has(key)) {
    snapshotCache.delete(key);
  } else if (snapshotCache.size >= MAX_SNAPSHOT_CACHE) {
    const oldestKey = snapshotCache.keys().next().value;
    if (oldestKey !== undefined) snapshotCache.delete(oldestKey);
  }
  snapshotCache.set(key, dataUrl);
}

function notifyCacheListeners() {
  cacheListeners.forEach((fn) => fn());
}

function notifyHostListeners() {
  hostListeners.forEach((fn) => fn());
}

function pumpSnapshotQueue() {
  if (!currentSnapshotJob && snapshotQueue.length > 0) {
    currentSnapshotJob = snapshotQueue.shift() || null;
    notifyHostListeners();
  }
}

function finishSnapshotJob(job: SnapshotJob, dataUrl: string | null) {
  if (!currentSnapshotJob || currentSnapshotJob.seq !== job.seq) return;
  queuedKeys.delete(job.key);
  setCachedSnapshot(job.key, dataUrl || USER_FALLBACK_AVATAR_URL);
  const jobResolvers = job.resolvers ? [...job.resolvers] : [];
  currentSnapshotJob = null;
  notifyCacheListeners();
  jobResolvers.forEach((cb) => {
    try {
      cb(dataUrl && dataUrl.startsWith('data:image/') ? dataUrl : null);
    } catch {}
  });
  pumpSnapshotQueue();
  if (!currentSnapshotJob) {
    notifyHostListeners();
  }
}

function ensureSnapshotHostMounted() {
  if (typeof document === 'undefined' || snapshotHostRoot) return;
  const hostEl = document.createElement('div');
  hostEl.setAttribute('data-avatar-snapshot-host', 'true');
  hostEl.style.cssText =
    'position:fixed;left:-9999px;top:0;width:280px;height:280px;opacity:0;pointer-events:none;overflow:hidden;';
  document.body.appendChild(hostEl);
  snapshotHostRoot = createRoot(hostEl);
  snapshotHostRoot.render(<AvatarSnapshotHost />);
}

function requestAvatarSnapshot(key: string, avatar: ResolvedAvatar, zoomOut: boolean) {
  if (snapshotCache.has(key)) return;
  ensureSnapshotHostMounted();
  if (queuedKeys.has(key)) return;
  queuedKeys.add(key);
  snapshotQueue.push({ key, avatar, zoomOut, seq: ++snapshotSeq });
  pumpSnapshotQueue();
}

export async function renderAvatarSnapshotDataUrl(
  avatar: AvatarType,
  zoomOut = false
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const resolved = await resolveAvatar(avatar);
  const key = getAvatarCacheKey(resolved, zoomOut);
  const cached = snapshotCache.get(key);
  if (cached && cached.startsWith('data:image/')) {
    return cached;
  }
  if (cached) {
    snapshotCache.delete(key);
  }

  ensureSnapshotHostMounted();

  return new Promise<string | null>((resolve) => {
    if (currentSnapshotJob && currentSnapshotJob.key === key) {
      currentSnapshotJob.resolvers = currentSnapshotJob.resolvers || [];
      currentSnapshotJob.resolvers.push(resolve);
      return;
    }

    const existingQueued = snapshotQueue.find((j) => j.key === key);
    if (existingQueued) {
      existingQueued.resolvers = existingQueued.resolvers || [];
      existingQueued.resolvers.push(resolve);
      return;
    }

    queuedKeys.add(key);
    snapshotQueue.push({
      key,
      avatar: resolved,
      zoomOut,
      seq: ++snapshotSeq,
      resolvers: [resolve],
    });
    pumpSnapshotQueue();
  });
}

function SnapshotCamera({ zoomOut, jobSeq }: { zoomOut: boolean; jobSeq: number }) {
  const { camera } = useThree();
  useLayoutEffect(() => {
    if (zoomOut) {
      camera.position.set(5.8, 4.2, 12.5);
    } else {
      camera.position.set(5.2, 3.8, 11.2);
    }
    camera.lookAt(0, 0.4, 0);
    camera.updateMatrixWorld();
  }, [camera, zoomOut, jobSeq]);
  return null;
}

function SnapshotCaptureTrigger({
  job,
  onCapture,
}: {
  job: SnapshotJob;
  onCapture: (dataUrl: string | null) => void;
}) {
  const { gl, scene, camera } = useThree();
  const onCaptureRef = React.useRef(onCapture);
  onCaptureRef.current = onCapture;

  useEffect(() => {
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let raf3 = 0;

    raf1 = requestAnimationFrame(() => {
      if (cancelled) return;
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        raf3 = requestAnimationFrame(() => {
          if (cancelled) return;
          try {
            const ctx = gl.getContext();
            if (ctx && ctx.isContextLost()) {
              onCaptureRef.current(null);
              return;
            }
            gl.render(scene, camera);
            const dataUrl = gl.domElement.toDataURL('image/png');
            onCaptureRef.current(dataUrl && dataUrl.length > 64 ? dataUrl : null);
          } catch (err) {
            console.warn('Avatar snapshot capture failed:', err);
            onCaptureRef.current(null);
          }
        });
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      cancelAnimationFrame(raf3);
    };
  }, [job.seq, gl, scene, camera]);

  return null;
}

class SnapshotJobErrorBoundary extends React.Component<
  { resetKey: number; onError: () => void; children: React.ReactNode },
  { hasError: boolean; prevKey: number }
> {
  state = { hasError: false, prevKey: -1 };

  static getDerivedStateFromProps(props: { resetKey: number }, state: { hasError: boolean; prevKey: number }) {
    if (props.resetKey !== state.prevKey) {
      return { hasError: false, prevKey: props.resetKey };
    }
    return null;
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.warn('Avatar snapshot job failed:', error);
    this.props.onError();
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

function AvatarSnapshotHost() {
  const [job, setJob] = useState<SnapshotJob | null>(() => currentSnapshotJob);

  useEffect(() => {
    const sync = () => setJob(currentSnapshotJob);
    hostListeners.add(sync);
    sync();
    return () => {
      hostListeners.delete(sync);
    };
  }, []);

  useEffect(() => {
    if (!job) return;
    const timer = window.setTimeout(() => {
      finishSnapshotJob(job, null);
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [job]);

  return (
    <Canvas
      shadows={{ type: THREE.PCFShadowMap }}
      dpr={2}
      gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true }}
      camera={{ position: [5.2, 3.8, 11.2], fov: 24 }}
      style={{ width: '100%', height: '100%', display: 'block' }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
        });
      }}
    >
      <ambientLight intensity={1.5} />
      <spotLight position={[10, 15, 10]} angle={0.25} penumbra={1} intensity={2} castShadow />
      <pointLight position={[-10, 5, -10]} intensity={1} />
      {job && (
        <>
          <SnapshotCamera zoomOut={job.zoomOut} jobSeq={job.seq} />
          <SnapshotJobErrorBoundary
            resetKey={job.seq}
            onError={() => finishSnapshotJob(job, null)}
          >
            <Suspense key={job.seq} fallback={null}>
              <CharacterMesh avatar={job.avatar} deferSuspenseToParent={true} />
              <ContactShadows
                key={job.seq}
                frames={1}
                opacity={0.3}
                scale={12}
                blur={2.5}
                far={10}
                resolution={256}
                color="#000000"
                position={[0, -2.4, 0]}
              />
              <SnapshotCaptureTrigger
                job={job}
                onCapture={(url) => finishSnapshotJob(job, url)}
              />
            </Suspense>
          </SnapshotJobErrorBoundary>
        </>
      )}
    </Canvas>
  );
}

export function Avatar3D({
  avatar,
  userId,
  isInteractive = false,
  role,
  zoomOut = false,
  autoRotate
}: {
  avatar?: AvatarType | null;
  userId?: string | null;
  isInteractive?: boolean;
  role?: 'co' | 'dev' | 'mod' | 'admin' | 'user' | null;
  zoomOut?: boolean;
  autoRotate?: boolean;
}) {
  const userProfile = useUserProfile(userId);
  const { resolved: resolvedAvatar, isReady } = useResolvedAvatarState(avatar, userId);
  const effectiveRole = role !== undefined ? role : (userProfile?.role || (userProfile?.isAdmin ? 'co' : null));

  const sashUrl = (effectiveRole && effectiveRole !== 'user') ? appConfig.assets.staffBadges[effectiveRole] : undefined;
  const cacheKey = useMemo(() => getAvatarCacheKey(resolvedAvatar, zoomOut), [resolvedAvatar, zoomOut]);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(() => snapshotCache.get(cacheKey) || null);

  useEffect(() => {
    if (isInteractive || !isReady) return;
    const cached = snapshotCache.get(cacheKey);
    if (cached) {
      setSnapshotUrl(cached);
      return;
    }

    const onUpdate = () => {
      const next = snapshotCache.get(cacheKey);
      if (next) {
        setSnapshotUrl(next);
      }
    };
    cacheListeners.add(onUpdate);
    requestAvatarSnapshot(cacheKey, resolvedAvatar, zoomOut);

    return () => {
      cacheListeners.delete(onUpdate);
    };
  }, [isInteractive, isReady, cacheKey, resolvedAvatar, zoomOut]);

  return (
    <Avatar3DErrorBoundary>
      <div className="w-full h-full bg-transparent overflow-hidden relative">
        {isInteractive ? (
          <Canvas 
            shadows={{ type: THREE.PCFShadowMap }}
            gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true }}
            camera={{ position: zoomOut ? [5.8, 4.2, 12.5] : [5.2, 3.8, 11.2], fov: 24 }}
            style={{ width: '100%', height: '100%', display: 'block' }}
            onCreated={({ gl }) => {
              gl.domElement.addEventListener('webglcontextlost', (e) => {
                e.preventDefault();
              });
            }}
          >
            <Suspense fallback={null}>
              <ambientLight intensity={1.5} />
              <spotLight position={[10, 15, 10]} angle={0.25} penumbra={1} intensity={2} castShadow />
              <pointLight position={[-10, 5, -10]} intensity={1} />
              
              <CharacterMesh avatar={resolvedAvatar} />
              
              <ContactShadows 
                frames={1}
                opacity={0.3} 
                scale={12} 
                blur={2.5} 
                far={10} 
                resolution={256} 
                color="#000000" 
                position={[0, -2.4, 0]}
              />
              
              <OrbitControls 
                enabled={isInteractive}
                enableZoom={isInteractive} 
                enablePan={false} 
                minPolarAngle={Math.PI / 4}
                maxPolarAngle={Math.PI / 1.7}
                autoRotate={autoRotate !== undefined ? autoRotate : isInteractive}
                autoRotateSpeed={0.8}
                target={[0, 0.4, 0]}
              />
            </Suspense>
          </Canvas>
        ) : snapshotUrl ? (
          <img
            src={snapshotUrl}
            alt="User Avatar"
            className="w-full h-full object-contain pointer-events-none select-none"
          />
        ) : (
          <div className="w-full h-full bg-transparent" />
        )}
        {sashUrl && (
          <img 
            src={sashUrl} 
            className="absolute bottom-0 left-0 w-[55%] max-w-[68px] h-auto pointer-events-none z-20 select-none object-contain" 
            alt={`${role} sash`}
            referrerPolicy="no-referrer"
          />
        )}
      </div>
    </Avatar3DErrorBoundary>
  );
}
