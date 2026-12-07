import * as THREE from 'three';
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useTexture, Decal, useGLTF, Html } from '@react-three/drei';
import { useFrame, useThree, useLoader } from '@react-three/fiber';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { Avatar as AvatarType, Block, DEFAULT_GUEST_AVATAR } from '../src/types';
import { useResolvedAvatar } from '../src/hooks/useResolvedAvatar';
import { ShirtLayer, ShirtV2Overlay } from './ShirtOverlay';
import { isValidUrl } from '../src/utils';

export { isValidUrl };

export interface ChatBubble {
  text: string;
  timestamp: number;
}

const _charWorldPosScratch = new THREE.Vector3();
const CHAR_GROUP_POS: [number, number, number] = [0, -0.3, 0];
const ZERO_VEC3: [number, number, number] = [0, 0, 0];
const ONE_VEC3: [number, number, number] = [1, 1, 1];
const TORSO_ALIVE_POS: [number, number, number] = [0, 0.6, 0];
const TORSO_DEAD_POS: [number, number, number] = [0, 0, 0.2];
const TORSO_DEAD_ROT: [number, number, number] = [Math.PI / 2, 0, 0];
const HEAD_ALIVE_POS: [number, number, number] = [0, 1.6, 0];
const HEAD_DEAD_POS: [number, number, number] = [0.5, 0.2, 0.5];
const HEAD_DEAD_ROT: [number, number, number] = [Math.PI / 2, Math.PI / 4, 0];
const HEAD_INNER_POS: [number, number, number] = [0, 0.5, 0];
const HAT_PIVOT_POS: [number, number, number] = [0, 0.55, 0];
const LEFT_ARM_ALIVE_POS: [number, number, number] = [-1.5, 1.4, 0];
const LEFT_ARM_DEAD_POS: [number, number, number] = [-1.5, 0, 0.5];
const LEFT_ARM_DEAD_ROT: [number, number, number] = [Math.PI / 2, -Math.PI / 4, 0];
const RIGHT_ARM_ALIVE_POS: [number, number, number] = [1.5, 1.4, 0];
const RIGHT_ARM_DEAD_POS: [number, number, number] = [1.5, 0, -0.5];
const RIGHT_ARM_DEAD_ROT: [number, number, number] = [Math.PI / 2, Math.PI / 4, 0];
const LEFT_LEG_ALIVE_POS: [number, number, number] = [-0.5, -0.4, 0];
const LEFT_LEG_DEAD_POS: [number, number, number] = [-1.0, -1.0, 0.2];
const LEFT_LEG_DEAD_ROT: [number, number, number] = [Math.PI / 2, -0.2, 0];
const RIGHT_LEG_ALIVE_POS: [number, number, number] = [0.5, -0.4, 0];
const RIGHT_LEG_DEAD_POS: [number, number, number] = [1.0, -1.0, 0.2];
const RIGHT_LEG_DEAD_ROT: [number, number, number] = [Math.PI / 2, 0.2, 0];
const LIMB_ARM_MESH_POS: [number, number, number] = [0, -0.8, 0];
const LIMB_LEG_MESH_POS: [number, number, number] = [0, -0.85, 0];
const TOOL_GRIP_ROT: [number, number, number] = [Math.PI / 2, 0, 0];
const DEFAULT_TOOL_SCALE: [number, number, number] = [0.4, 0.4, 0.4];
const FORCEFIELD_CENTER_POS: [number, number, number] = [0, 0.72, 0];
const NOOP_RAYCAST = () => null;
const _ffOuterColor = new THREE.Color();
const _ffOuterEmissive = new THREE.Color();
const _ffInnerColor = new THREE.Color();
const _ffInnerEmissive = new THREE.Color();

export class SafeHatErrorBoundary extends React.Component<{ children: React.ReactNode; resetKey?: string }, { hasError: boolean; prevUrl?: string }> {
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
    console.warn("Failed to load character texture, using fallback.", error);
  }

  render() {
    if (this.state.hasError) return this.props.fallback ?? null;
    return this.props.children;
  }
}

function TexturedFace({ url }: { url: string }) {
  const sourceTexture = useTexture(url);

  const texture = useMemo(() => {
    if (!sourceTexture) return null;
    const t = sourceTexture.clone();
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [sourceTexture]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  if (!texture) return null;

  return (
    <Decal
      position={[0, -0.05, 0.58]}
      rotation={ZERO_VEC3}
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

function Face({ faceUrl }: { faceUrl?: string }) {
  const DEFAULT_FACE_URL = 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png';
  const url = faceUrl && isValidUrl(faceUrl) ? faceUrl : DEFAULT_FACE_URL;

  return (
    <SafeTextureErrorBoundary resetKey={url} fallback={null}>
      <Suspense fallback={null}><TexturedFace url={url} /></Suspense>
    </SafeTextureErrorBoundary>
  );
}

function ShirtDecalOverlay({ url }: { url: string }) {
  const sourceTexture = useTexture(url);

  const texture = useMemo(() => {
    if (!sourceTexture) return null;
    const t = sourceTexture.clone();
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [sourceTexture]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  if (!texture) return null;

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

function ShoulderStudsOverlay({ leftArmColor, rightArmColor, side }: { leftArmColor: string, rightArmColor: string, side?: 'left'|'right' }) {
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
    <group>
      {armStuds && (!side || side === 'left') && (
        <mesh position={side ? [0, 0.202, 0] : [-1.5, 1.602, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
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

      {armStuds && (!side || side === 'right') && (
        <mesh position={side ? [0, 0.202, 0] : [1.5, 1.602, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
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
  const { scene: cloned, clonedMaterials } = useMemo(() => {
    const s = obj.clone(true);
    const matsToDispose: THREE.Material[] = [];
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material) {
          if (Array.isArray(node.material)) {
            node.material = node.material.map((m: any) => {
              const cm = m.clone();
              cm.metalness = 0;
              cm.roughness = 1;
              cm.needsUpdate = true;
              matsToDispose.push(cm);
              return cm;
            });
          } else {
            const cm = node.material.clone();
            cm.metalness = 0;
            cm.roughness = 1;
            cm.needsUpdate = true;
            matsToDispose.push(cm);
            node.material = cm;
          }
        }
      }
    });
    return { scene: s, clonedMaterials: matsToDispose };
  }, [obj]);

  useEffect(() => {
    return () => {
      clonedMaterials.forEach(m => m.dispose());
    };
  }, [clonedMaterials]);

  const rotVec = useMemo<[number, number, number]>(
    () => rotation ? [rotation[0] * Math.PI / 180, rotation[1] * Math.PI / 180, rotation[2] * Math.PI / 180] : ZERO_VEC3,
    [rotation?.[0], rotation?.[1], rotation?.[2]]
  );

  return (
    <primitive 
      object={cloned} 
      dispose={null}
      position={offset || ZERO_VEC3} 
      scale={scale || ONE_VEC3} 
      rotation={rotVec} 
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
  const { scene: cloned, clonedMaterials } = useMemo(() => {
    const s = scene.clone();
    const matsToDispose: THREE.Material[] = [];
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material) {
          if (Array.isArray(node.material)) {
            node.material = node.material.map((m: any) => {
              const cm = m.clone();
              cm.metalness = 0;
              cm.roughness = 1;
              cm.needsUpdate = true;
              matsToDispose.push(cm);
              return cm;
            });
          } else {
            const cm = node.material.clone();
            cm.metalness = 0;
            cm.roughness = 1;
            cm.needsUpdate = true;
            matsToDispose.push(cm);
            node.material = cm;
          }
        }
      }
    });
    return { scene: s, clonedMaterials: matsToDispose };
  }, [scene]);

  useEffect(() => {
    return () => {
      clonedMaterials.forEach(m => m.dispose());
    };
  }, [clonedMaterials]);

  const rotVec = useMemo<[number, number, number]>(
    () => rotation ? [rotation[0] * Math.PI / 180, rotation[1] * Math.PI / 180, rotation[2] * Math.PI / 180] : ZERO_VEC3,
    [rotation?.[0], rotation?.[1], rotation?.[2]]
  );

  return (
    <primitive 
      object={cloned} 
      dispose={null}
      position={offset || ZERO_VEC3} 
      scale={scale || ONE_VEC3} 
      rotation={rotVec} 
    />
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

export function Character({ avatar, userId, isDead, animationRef, animation, equippedTool, chatBubbles = [], lastToolSwing, isPreview = false, isLocalPlayer = false, forceField = false }: { avatar?: AvatarType, userId?: string, isDead?: boolean, animationRef?: React.MutableRefObject<string>, animation?: 'idle' | 'walk' | 'jump' | 'armsDown' | 'sit', equippedTool?: Block, chatBubbles?: ChatBubble[], lastToolSwing?: number, isPreview?: boolean, isLocalPlayer?: boolean, forceField?: boolean }) {
  const { camera } = useThree();
  const [chatVisible, setChatVisible] = useState(true);
  const chatVisibleRef = useRef(true);
  const defaultAvatar: AvatarType = DEFAULT_GUEST_AVATAR;
  
  const rawAv = avatar || defaultAvatar;
  const av = useResolvedAvatar(rawAv, userId);

  const headColor = av.headColor || '#FFFFFF';
  const torsoColor = av.torsoColor || '#1B1B1B';
  const leftArmColor = av.leftArmColor || headColor;
  const rightArmColor = av.rightArmColor || headColor;
  const leftLegColor = av.leftLegColor || av.legsColor || '#F97316';
  const rightLegColor = av.rightLegColor || av.legsColor || '#F97316';

  const groupRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const torsoRef = useRef<THREE.Group>(null);
  const forceFieldMeshRef = useRef<THREE.Mesh>(null);
  const forceFieldMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const forceFieldInnerMeshRef = useRef<THREE.Mesh>(null);
  const forceFieldInnerMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const jumpStartTimeRef = useRef<number>(0);
  const lastAnimRef = useRef<string>('idle');

  useFrame((state) => {
    if (isDead) return;
    const t = state.clock.getElapsedTime();

    if (forceField) {
      const cycle = t * 2.8;
      const flash = Math.pow(Math.max(0, Math.sin(t * 4.6)), 2.6); // rhythmic shield blink
      const shimmer = Math.sin(t * 12.0) * 0.06;
      const pulse = 0.5 + 0.5 * Math.sin(cycle);

      // Outer faceted shell: rotates and flashes between electric blue, vibrant cyan, and periwinkle
      if (forceFieldMeshRef.current && forceFieldMatRef.current) {
        forceFieldMeshRef.current.rotation.y = t * 0.22;
        forceFieldMeshRef.current.rotation.x = Math.sin(t * 0.16) * 0.08;

        const outerHue = 0.58 + 0.08 * Math.sin(cycle * 0.85); // 0.50 (cyan) to 0.66 (purple-blue)
        const outerSat = Math.min(1, Math.max(0, 0.82 + 0.15 * Math.sin(cycle * 1.3)));
        const outerLum = Math.min(1, Math.max(0, 0.52 + 0.20 * pulse + 0.26 * flash));

        _ffOuterColor.setHSL(outerHue, outerSat, outerLum);
        _ffOuterEmissive.setHSL(outerHue, 0.95, 0.28 + 0.35 * pulse + 0.35 * flash);

        forceFieldMatRef.current.color.copy(_ffOuterColor);
        forceFieldMatRef.current.emissive.copy(_ffOuterEmissive);
        forceFieldMatRef.current.opacity = Math.min(0.72, 0.38 + 0.14 * pulse + 0.18 * flash + shimmer);
        forceFieldMatRef.current.emissiveIntensity = 0.32 + 0.45 * pulse + 0.45 * flash;
      }

      // Inner lighter shell: counter-rotates with soft glowing white-cyan/lavender tone ("cor mais leve")
      if (forceFieldInnerMeshRef.current && forceFieldInnerMatRef.current) {
        forceFieldInnerMeshRef.current.rotation.y = -t * 0.26;
        forceFieldInnerMeshRef.current.rotation.z = Math.cos(t * 0.18) * 0.1;

        const innerHue = 0.55 + 0.05 * Math.sin(cycle * 0.85 + 0.5);
        const innerSat = Math.max(0, 0.42 - 0.22 * flash);
        const innerLum = Math.min(1, 0.80 + 0.16 * flash + 0.08 * pulse);

        _ffInnerColor.setHSL(innerHue, innerSat, innerLum);
        _ffInnerEmissive.setHSL(innerHue, 0.70, 0.40 + 0.35 * flash);

        forceFieldInnerMatRef.current.color.copy(_ffInnerColor);
        forceFieldInnerMatRef.current.emissive.copy(_ffInnerEmissive);
        forceFieldInnerMatRef.current.opacity = Math.min(0.60, 0.25 + 0.12 * (1 - pulse) + 0.22 * flash);
        forceFieldInnerMatRef.current.emissiveIntensity = 0.35 + 0.50 * flash;
      }
    }
    
    if (!headRef.current || !leftArmRef.current || !rightArmRef.current || !leftLegRef.current || !rightLegRef.current || !torsoRef.current || !groupRef.current) return;

    // Bubble Chat Visibility (zero-GC, only re-render on state change)
    const distance = camera.position.distanceTo(groupRef.current.getWorldPosition(_charWorldPosScratch));
    const nextChatVis = distance < 50;
    if (nextChatVis !== chatVisibleRef.current) {
      chatVisibleRef.current = nextChatVis;
      setChatVisible(nextChatVis);
    }

    // Reset positions and rotations (clears any leftover dead ragdoll offsets)
    groupRef.current.position.y = -0.3;
    torsoRef.current.position.set(0, 0.6, 0);
    torsoRef.current.scale.set(1, 1, 1);
    torsoRef.current.rotation.set(0, 0, 0);
    headRef.current.position.set(0, 1.6, 0);
    headRef.current.rotation.set(0, 0, 0);
    leftArmRef.current.position.set(-1.5, 1.4, 0);
    leftArmRef.current.rotation.set(0, 0, 0);
    rightArmRef.current.position.set(1.5, 1.4, 0);
    rightArmRef.current.rotation.set(0, 0, 0);
    leftLegRef.current.position.set(-0.5, -0.4, 0);
    leftLegRef.current.rotation.set(0, 0, 0);
    rightLegRef.current.position.set(0.5, -0.4, 0);
    rightLegRef.current.rotation.set(0, 0, 0);

    const anim = animationRef?.current || animation || 'idle';

    if (anim !== lastAnimRef.current) {
      if (anim === 'jump' || anim === 'armsDown') {
        jumpStartTimeRef.current = t;
      }
      lastAnimRef.current = anim;
    }

    const jumpTime = Math.max(0, t - jumpStartTimeRef.current);

    if (anim === 'sit') {
      groupRef.current.position.y = -0.7;
      leftLegRef.current.rotation.x = -Math.PI / 2;
      rightLegRef.current.rotation.x = -Math.PI / 2;
      leftArmRef.current.rotation.x = -0.2;
      rightArmRef.current.rotation.x = -0.2;
    }
    else if (anim === 'idle') {
      // Still / No idle motion
    } 
    else if (anim === 'walk') {
      groupRef.current.position.y = -0.3;
      torsoRef.current.rotation.set(0, 0, 0);
      headRef.current.rotation.set(0, 0, 0);
      leftArmRef.current.rotation.x = Math.sin(t * 10) * 0.8;
      rightArmRef.current.rotation.x = -Math.sin(t * 10) * 0.8;
      leftLegRef.current.rotation.x = -Math.sin(t * 10) * 0.8;
      rightLegRef.current.rotation.x = Math.sin(t * 10) * 0.8;
    }
    else if (anim === 'jump') {
      let armAngleX = 0;

      // Total cycle loop time if in standalone preview or held airborne
      const cycleTime = jumpTime % 1.25;

      if (cycleTime <= 0.25) {
        // Phase 1 (0 to 0.25s): "jump" clip - arms raise straight up
        const p1 = cycleTime / 0.25;
        armAngleX = -Math.PI * p1;
      } else {
        // Phase 2 (0.25s to 1.25s): "armsDown" clip - arms lower back down to sides
        const p2 = Math.min(1, (cycleTime - 0.25) / 1.0);
        armAngleX = -Math.PI * (1 - p2);
      }

      leftArmRef.current.rotation.x = armAngleX;
      rightArmRef.current.rotation.x = armAngleX;
      leftArmRef.current.rotation.y = 0;
      rightArmRef.current.rotation.y = 0;
      leftArmRef.current.rotation.z = 0;
      rightArmRef.current.rotation.z = 0;

      // Legs flex slightly in air without lateral rotation
      leftLegRef.current.rotation.x = -0.25;
      rightLegRef.current.rotation.x = 0.25;
      leftLegRef.current.rotation.y = 0;
      rightLegRef.current.rotation.y = 0;
      leftLegRef.current.rotation.z = 0;
      rightLegRef.current.rotation.z = 0;

      // Standalone animation preview jump arc only (never hijack live remote player Y position)
      if (isPreview && animation === 'jump') {
        const arcProgress = (t * 2.5) % Math.PI;
        groupRef.current.position.y = -0.3 + Math.abs(Math.sin(arcProgress)) * 1.5;
      }
    }
    else if (anim === 'armsDown') {
      const p = Math.min(1, jumpTime / 1.0);
      const armAngleX = -Math.PI * (1 - p);
      leftArmRef.current.rotation.x = armAngleX;
      rightArmRef.current.rotation.x = armAngleX;
      leftArmRef.current.rotation.y = 0;
      rightArmRef.current.rotation.y = 0;
      leftArmRef.current.rotation.z = 0;
      rightArmRef.current.rotation.z = 0;
      leftLegRef.current.rotation.set(0, 0, 0);
      rightLegRef.current.rotation.set(0, 0, 0);
    }

    if (equippedTool && rightArmRef.current) {
      const swingTimestamp = lastToolSwing !== undefined ? lastToolSwing : (isLocalPlayer ? ((window as any).__bricklaLastToolSwing || 0) : 0);
      const elapsedSwing = (Date.now() - swingTimestamp) / 1000;
      if (elapsedSwing >= 0 && elapsedSwing < 0.28) {
        const swingPhase = Math.sin((elapsedSwing / 0.28) * Math.PI);
        rightArmRef.current.rotation.x = -Math.PI / 2 + swingPhase * 1.15;
      } else {
        rightArmRef.current.rotation.x = -Math.PI / 2;
      }
    }
  });

  const headPoints = useMemo(() => {
    const points = [];
    const radius = 0.58; 
    const height = 1.05; 
    const cornerRadius = 0.12;
    
    points.push(new THREE.Vector2(0, -height / 2));
    points.push(new THREE.Vector2(radius - cornerRadius, -height / 2));
    
    for (let i = 0; i <= 8; i++) {
      const angle = (i / 8) * (Math.PI / 2);
      points.push(new THREE.Vector2(
        radius - cornerRadius + Math.sin(angle) * cornerRadius,
        -height / 2 + cornerRadius - Math.cos(angle) * cornerRadius
      ));
    }
    
    for (let i = 0; i <= 8; i++) {
      const angle = (i / 8) * (Math.PI / 2);
      points.push(new THREE.Vector2(
        radius - cornerRadius + Math.cos(angle) * cornerRadius,
        height / 2 - cornerRadius + Math.sin(angle) * cornerRadius
      ));
    }
    
    points.push(new THREE.Vector2(0, height / 2));
    return points;
  }, []);

  return (
    <group ref={groupRef} position={CHAR_GROUP_POS}>
      {/* Torso Group - base mesh always mounted outside Suspense so torso never vanishes during texture load */}
      <group
        ref={torsoRef}
        position={isDead ? TORSO_DEAD_POS : TORSO_ALIVE_POS}
        rotation={isDead ? TORSO_DEAD_ROT : ZERO_VEC3}
      >
        <mesh castShadow>
          <boxGeometry args={[2.0, 2.0, 1.0]} />
          <meshStandardMaterial color={torsoColor} roughness={0.3} />
          {av.shirtV2Url && isValidUrl(av.shirtV2Url) && (
            <SafeTextureErrorBoundary resetKey={`shirtv2:t:${av.shirtV2Url}`} fallback={null}>
              <Suspense fallback={null}>
                <ShirtV2Overlay url={av.shirtV2Url} part="torso" />
              </Suspense>
            </SafeTextureErrorBoundary>
          )}
          {av.tshirtUrl && isValidUrl(av.tshirtUrl) && (
            <SafeTextureErrorBoundary resetKey={`tshirt:${av.tshirtUrl}`} fallback={null}>
              <Suspense fallback={null}>
                <ShirtDecalOverlay url={av.tshirtUrl} />
              </Suspense>
            </SafeTextureErrorBoundary>
          )}
          {!av.tshirtUrl && av.shirtUrl && isValidUrl(av.shirtUrl) && (
            <SafeTextureErrorBoundary resetKey={av.shirtUrl} fallback={null}>
              <Suspense fallback={null}>
                <ShirtLayer
                  url={av.shirtUrl}
                  part="torso"
                  tshirt={<ShirtDecalOverlay url={av.shirtUrl} />}
                  skipIfTemplate={!!av.shirtV2Url}
                />
              </Suspense>
            </SafeTextureErrorBoundary>
          )}
        </mesh>
      </group>

      {/* Head Pivot */}
      <group
        ref={headRef}
        position={isDead ? HEAD_DEAD_POS : HEAD_ALIVE_POS}
        rotation={isDead ? HEAD_DEAD_ROT : ZERO_VEC3}
      >
        <group position={HEAD_INNER_POS}>
          <mesh castShadow>
            <latheGeometry args={[headPoints, 64]} />
            <meshStandardMaterial color={headColor} roughness={0.3} />
            <Face faceUrl={av.faceUrl} />
          </mesh>

          {/* Custom Hat Model - relative to head */}
          {av.wornHats && av.wornHats.length > 0 ? (
            av.wornHats.map((wHat, hatIndex) => (
              <React.Fragment key={wHat.id || hatIndex}>
                {wHat.modelUrl && isValidUrl(wHat.modelUrl) && (
                  <SafeHatErrorBoundary resetKey={wHat.modelUrl}>
                    <Suspense fallback={null}>
                      <group position={HAT_PIVOT_POS}>
                        <HatModel 
                          url={wHat.modelUrl} 
                          scale={wHat.modelScale as any} 
                          offset={wHat.modelOffset as any} 
                          rotation={wHat.modelRotation as any} 
                        />
                      </group>
                    </Suspense>
                  </SafeHatErrorBoundary>
                )}
              </React.Fragment>
            ))
          ) : (
            av.hatModelUrl && isValidUrl(av.hatModelUrl) ? (
              <SafeHatErrorBoundary resetKey={av.hatModelUrl}>
                <Suspense fallback={null}>
                  <group position={HAT_PIVOT_POS}>
                    <HatModel 
                      url={av.hatModelUrl} 
                      scale={av.hatModelScale} 
                      offset={av.hatModelOffset} 
                      rotation={av.hatModelRotation} 
                    />
                  </group>
                </Suspense>
              </SafeHatErrorBoundary>
            ) : null
          )}
        </group>
      </group>

      {/* Left Arm Pivot */}
      <group
        ref={leftArmRef}
        position={isDead ? LEFT_ARM_DEAD_POS : LEFT_ARM_ALIVE_POS}
        rotation={isDead ? LEFT_ARM_DEAD_ROT : ZERO_VEC3}
      >
        <mesh position={LIMB_ARM_MESH_POS} castShadow>
          <boxGeometry args={[1.0, 2.0, 1.0]} />
          <meshStandardMaterial color={leftArmColor} roughness={0.3} />
          {av.shirtV2Url && isValidUrl(av.shirtV2Url) ? (
            <SafeTextureErrorBoundary resetKey={`shirtv2:l:${av.shirtV2Url}`} fallback={null}>
              <Suspense fallback={null}>
                <ShirtV2Overlay url={av.shirtV2Url} part="leftArm" />
              </Suspense>
            </SafeTextureErrorBoundary>
          ) : (!av.tshirtUrl && av.shirtUrl && isValidUrl(av.shirtUrl)) ? (
            <SafeTextureErrorBoundary resetKey={`shirt:l:${av.shirtUrl}`} fallback={null}>
              <Suspense fallback={null}>
                <ShirtLayer url={av.shirtUrl} part="leftArm" />
              </Suspense>
            </SafeTextureErrorBoundary>
          ) : null}
        </mesh>
        <SafeTextureErrorBoundary resetKey={`studs:l:${leftArmColor}`} fallback={null}>
          <Suspense fallback={null}>
            <ShoulderStudsOverlay leftArmColor={leftArmColor} rightArmColor={rightArmColor} side="left" />
          </Suspense>
        </SafeTextureErrorBoundary>
      </group>

      {/* Right Arm Pivot */}
      <group
        ref={rightArmRef}
        position={isDead ? RIGHT_ARM_DEAD_POS : RIGHT_ARM_ALIVE_POS}
        rotation={isDead ? RIGHT_ARM_DEAD_ROT : ZERO_VEC3}
      >
        <mesh position={LIMB_ARM_MESH_POS} castShadow>
          <boxGeometry args={[1.0, 2.0, 1.0]} />
          <meshStandardMaterial color={rightArmColor} roughness={0.3} />
          {av.shirtV2Url && isValidUrl(av.shirtV2Url) ? (
            <SafeTextureErrorBoundary resetKey={`shirtv2:r:${av.shirtV2Url}`} fallback={null}>
              <Suspense fallback={null}>
                <ShirtV2Overlay url={av.shirtV2Url} part="rightArm" />
              </Suspense>
            </SafeTextureErrorBoundary>
          ) : (!av.tshirtUrl && av.shirtUrl && isValidUrl(av.shirtUrl)) ? (
            <SafeTextureErrorBoundary resetKey={`shirt:r:${av.shirtUrl}`} fallback={null}>
              <Suspense fallback={null}>
                <ShirtLayer url={av.shirtUrl} part="rightArm" />
              </Suspense>
            </SafeTextureErrorBoundary>
          ) : null}
        </mesh>
        <SafeTextureErrorBoundary resetKey={`studs:r:${rightArmColor}`} fallback={null}>
          <Suspense fallback={null}>
            <ShoulderStudsOverlay leftArmColor={leftArmColor} rightArmColor={rightArmColor} side="right" />
          </Suspense>
        </SafeTextureErrorBoundary>

        {/* RightGripAttachment */}
        {equippedTool && (
          <group
            position={[
              (equippedTool.grip?.[0] || 0),
              -1.65 + (equippedTool.grip?.[1] || 0),
              0.35 + (equippedTool.grip?.[2] || 0)
            ]}
            rotation={TOOL_GRIP_ROT}
          >
            {(equippedTool as any).handleModelUrl && isValidUrl((equippedTool as any).handleModelUrl) ? (
              <SafeHatErrorBoundary resetKey={(equippedTool as any).handleModelUrl}>
                <Suspense fallback={null}>
                  <HatModel url={(equippedTool as any).handleModelUrl} />
                </Suspense>
              </SafeHatErrorBoundary>
            ) : (equippedTool as any).has3DModel !== false ? (
              <mesh castShadow scale={equippedTool.scale ? [equippedTool.scale[0] * 0.25, equippedTool.scale[1] * 0.25, equippedTool.scale[2] * 0.25] : DEFAULT_TOOL_SCALE}>
                {equippedTool.shape === 'cylinder' ? (
                  <cylinderGeometry args={[0.3, 0.3, 1.2, 12]} />
                ) : equippedTool.shape === 'sphere' ? (
                  <sphereGeometry args={[0.4, 12, 12]} />
                ) : (
                  <boxGeometry args={[1, 1, 1]} />
                )}
                <meshStandardMaterial color={equippedTool.color || '#4a90e2'} roughness={0.3} />
              </mesh>
            ) : null}
          </group>
        )}
      </group>

      {/* Left Leg Pivot */}
      <group
        ref={leftLegRef}
        position={isDead ? LEFT_LEG_DEAD_POS : LEFT_LEG_ALIVE_POS}
        rotation={isDead ? LEFT_LEG_DEAD_ROT : ZERO_VEC3}
      >
        <mesh position={LIMB_LEG_MESH_POS} castShadow>
          <boxGeometry args={[1.0, 1.7, 1.0]} />
          <meshStandardMaterial color={leftLegColor} roughness={0.3} />
        </mesh>
      </group>

      {/* Right Leg Pivot */}
      <group
        ref={rightLegRef}
        position={isDead ? RIGHT_LEG_DEAD_POS : RIGHT_LEG_ALIVE_POS}
        rotation={isDead ? RIGHT_LEG_DEAD_ROT : ZERO_VEC3}
      >
        <mesh position={LIMB_LEG_MESH_POS} castShadow>
          <boxGeometry args={[1.0, 1.7, 1.0]} />
          <meshStandardMaterial color={rightLegColor} roughness={0.3} />
        </mesh>
      </group>
      
      {/* Bubble Chat */}
      {chatVisible && chatBubbles.length > 0 && (
        <group position={[0, 4.2, 0]}>
          {chatBubbles.map((bubble, i) => (
            <Html key={i} position={[0, i * 0.8, 0]} center occlude="blending">
              <div style={{
                background: 'white',
                color: 'black',
                padding: '6px 12px',
                borderRadius: '12px',
                fontSize: '14px',
                whiteSpace: 'nowrap',
                border: '1px solid #ccc',
                boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
                position: 'relative'
              }}>
                {bubble.text}
                <div style={{
                  position: 'absolute',
                  bottom: '-8px',
                  left: '50%',
                  marginLeft: '-8px',
                  width: '0',
                  height: '0',
                  borderLeft: '8px solid transparent',
                  borderRight: '8px solid transparent',
                  borderTop: '8px solid white'
                }} />
              </div>
            </Html>
          ))}
        </group>
      )}
      {/* ForceField Classic Faceted Dual-Sphere (Outer Faceted + Inner Lighter Core) */}
      {forceField && !isDead && (
        <group position={FORCEFIELD_CENTER_POS}>
          {/* Outer Faceted Protective Shield */}
          <mesh
            ref={forceFieldMeshRef}
            renderOrder={20}
            castShadow={false}
            receiveShadow={false}
            raycast={NOOP_RAYCAST}
          >
            <icosahedronGeometry args={[3.55, 1]} />
            <meshStandardMaterial
              ref={forceFieldMatRef}
              color="#587ee8"
              emissive="#2f52c4"
              emissiveIntensity={0.32}
              roughness={0.18}
              metalness={0.06}
              transparent
              opacity={0.45}
              flatShading
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>

          {/* Inner Concentric Lighter Core ("cor mais leve") */}
          <mesh
            ref={forceFieldInnerMeshRef}
            renderOrder={19}
            castShadow={false}
            receiveShadow={false}
            raycast={NOOP_RAYCAST}
          >
            <icosahedronGeometry args={[2.85, 1]} />
            <meshStandardMaterial
              ref={forceFieldInnerMatRef}
              color="#d2ebff"
              emissive="#8ac2ff"
              emissiveIntensity={0.45}
              roughness={0.12}
              metalness={0.02}
              transparent
              opacity={0.32}
              flatShading
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}

export function NpcHeadAccessories({ avatar }: { avatar?: AvatarType }) {
  const av = useResolvedAvatar(avatar || DEFAULT_GUEST_AVATAR);
  return (
    <group>
      <MeshFaceDecal faceUrl={av.faceUrl} />
      {av.wornHats && av.wornHats.length > 0 ? (
        av.wornHats.map((wHat, hatIndex) => (
          <React.Fragment key={wHat.id || hatIndex}>
            {wHat.modelUrl && isValidUrl(wHat.modelUrl) && (
              <SafeHatErrorBoundary>
                <Suspense fallback={null}>
                  <group position={[0, 0.55, 0]}>
                    <HatModel
                      url={wHat.modelUrl}
                      scale={wHat.modelScale as any}
                      offset={wHat.modelOffset as any}
                      rotation={wHat.modelRotation as any}
                    />
                  </group>
                </Suspense>
              </SafeHatErrorBoundary>
            )}
          </React.Fragment>
        ))
      ) : av.hatModelUrl && isValidUrl(av.hatModelUrl) ? (
        <SafeHatErrorBoundary>
          <Suspense fallback={null}>
            <group position={[0, 0.55, 0]}>
              <HatModel
                url={av.hatModelUrl}
                scale={av.hatModelScale}
                offset={av.hatModelOffset}
                rotation={av.hatModelRotation}
              />
            </group>
          </Suspense>
        </SafeHatErrorBoundary>
      ) : null}
    </group>
  );
}

function MeshFaceDecalInner({ url }: { url: string }) {
  const sourceTexture = useTexture(url);
  const texture = useMemo(() => {
    if (!sourceTexture) return null;
    const t = sourceTexture.clone();
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [sourceTexture]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  if (!texture) return null;

  return (
    <mesh position={[0, 0, 0.61]}>
      <planeGeometry args={[0.75, 0.75]} />
      <meshStandardMaterial
        map={texture}
        transparent={true}
        alphaTest={0.1}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-4}
      />
    </mesh>
  );
}

function MeshFaceDecal({ faceUrl }: { faceUrl?: string }) {
  const DEFAULT_FACE_URL = 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png';
  const url = faceUrl && isValidUrl(faceUrl) ? faceUrl : DEFAULT_FACE_URL;
  return (
    <Suspense fallback={null}>
      <MeshFaceDecalInner url={url} />
    </Suspense>
  );
}

function MeshShirtPlaneInner({ url }: { url: string }) {
  const sourceTexture = useTexture(url);
  const texture = useMemo(() => {
    if (!sourceTexture) return null;
    const t = sourceTexture.clone();
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [sourceTexture]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  if (!texture) return null;

  return (
    <mesh position={[0, 0, 0.505]}>
      <planeGeometry args={[1, 1]} />
      <meshStandardMaterial
        map={texture}
        transparent={true}
        alphaTest={0.1}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-4}
      />
    </mesh>
  );
}

export function NpcTorsoShirtOverlay({ avatar }: { avatar?: AvatarType }) {
  const av = useResolvedAvatar(avatar || DEFAULT_GUEST_AVATAR);
  const url = av.tshirtUrl || av.shirtUrl;
  if (!url || !isValidUrl(url)) return null;
  return (
    <Suspense fallback={null}>
      <MeshShirtPlaneInner url={url} />
    </Suspense>
  );
}

