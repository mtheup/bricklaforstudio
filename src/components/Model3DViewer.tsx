import * as THREE from 'three';
import React, { Suspense, useMemo, Component, ReactNode } from 'react';
import { Canvas, useLoader } from '@react-three/fiber';
import { OrbitControls, ContactShadows, useGLTF } from '@react-three/drei';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { Block } from '../types';

interface SafeModelErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface SafeModelErrorBoundaryState {
  hasError: boolean;
  prevUrl?: string;
}

export class SafeModelErrorBoundary extends Component<SafeModelErrorBoundaryProps, SafeModelErrorBoundaryState> {
  state: SafeModelErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any) {
    console.warn('Failed to load 3D model preview:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback || (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gray-100 text-gray-500 text-[10px] p-2 text-center">
            <span>3D Model Preview Unavailable</span>
          </div>
        )
      );
    }
    return this.props.children;
  }
}

function GLTFMesh({ url, scale, offset, rotation }: {
  url: string;
  scale?: [number, number, number];
  offset?: [number, number, number];
  rotation?: [number, number, number];
}) {
  const { scene } = useGLTF(url);
  const { cloned, computedScale, computedOffset } = useMemo(() => {
    const s = scene.clone(true);
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          mats.forEach((m: any) => {
            m.metalness = 0.1;
            m.roughness = 0.6;
            m.needsUpdate = true;
          });
        }
      }
    });

    const box = new THREE.Box3().setFromObject(s);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    
    // Fit within unit radius (~2.4 units)
    const fitFactor = maxDim > 0 ? 2.4 / maxDim : 1;
    const finalScale: [number, number, number] = scale
      ? [scale[0] * fitFactor, scale[1] * fitFactor, scale[2] * fitFactor]
      : [fitFactor, fitFactor, fitFactor];

    const finalOffset: [number, number, number] = [
      -center.x * finalScale[0] + (offset ? offset[0] : 0),
      -center.y * finalScale[1] + (offset ? offset[1] : 0),
      -center.z * finalScale[2] + (offset ? offset[2] : 0)
    ];

    return { cloned: s, computedScale: finalScale, computedOffset: finalOffset };
  }, [scene, scale, offset]);

  const radRot: [number, number, number] = rotation
    ? [rotation[0] * Math.PI / 180, rotation[1] * Math.PI / 180, rotation[2] * Math.PI / 180]
    : [0, 0, 0];

  return (
    <primitive
      object={cloned}
      position={computedOffset}
      scale={computedScale}
      rotation={radRot}
    />
  );
}

function OBJMesh({ url, scale, offset, rotation }: {
  url: string;
  scale?: [number, number, number];
  offset?: [number, number, number];
  rotation?: [number, number, number];
}) {
  const obj = useLoader(OBJLoader, url);
  const { cloned, computedScale, computedOffset } = useMemo(() => {
    const s = obj.clone(true);
    s.traverse((node: any) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
      }
    });

    const box = new THREE.Box3().setFromObject(s);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);

    const fitFactor = maxDim > 0 ? 2.4 / maxDim : 1;
    const finalScale: [number, number, number] = scale
      ? [scale[0] * fitFactor, scale[1] * fitFactor, scale[2] * fitFactor]
      : [fitFactor, fitFactor, fitFactor];

    const finalOffset: [number, number, number] = [
      -center.x * finalScale[0] + (offset ? offset[0] : 0),
      -center.y * finalScale[1] + (offset ? offset[1] : 0),
      -center.z * finalScale[2] + (offset ? offset[2] : 0)
    ];

    return { cloned: s, computedScale: finalScale, computedOffset: finalOffset };
  }, [obj, scale, offset]);

  const radRot: [number, number, number] = rotation
    ? [rotation[0] * Math.PI / 180, rotation[1] * Math.PI / 180, rotation[2] * Math.PI / 180]
    : [0, 0, 0];

  return (
    <primitive
      object={cloned}
      position={computedOffset}
      scale={computedScale}
      rotation={radRot}
    />
  );
}

function VoxelMesh({ blocks }: { blocks: Block[] }) {
  const { meshes, centerOffset } = useMemo(() => {
    if (!blocks || blocks.length === 0) return { meshes: [], centerOffset: [0, 0, 0] as [number, number, number] };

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

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const centerZ = (minZ + maxZ) / 2;

    const sizeX = maxX - minX + 1;
    const sizeY = maxY - minY + 1;
    const sizeZ = maxZ - minZ + 1;
    const maxDim = Math.max(sizeX, sizeY, sizeZ);
    const fitFactor = maxDim > 0 ? 2.4 / maxDim : 1;

    return {
      meshes: blocks,
      centerOffset: [-centerX * fitFactor, -centerY * fitFactor, -centerZ * fitFactor] as [number, number, number],
      fitFactor
    };
  }, [blocks]);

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
    return maxDim > 0 ? 2.4 / maxDim : 1;
  }, [blocks]);

  return (
    <group position={centerOffset} scale={[fitFactor, fitFactor, fitFactor]}>
      {meshes.map((b, idx) => (
        <mesh
          key={b.id || idx}
          position={[b.x, b.y, b.z]}
          scale={b.scale || [1, 1, 1]}
          castShadow
          receiveShadow
        >
          {b.shape === 'sphere' ? (
            <sphereGeometry args={[0.5, 16, 16]} />
          ) : b.shape === 'cylinder' ? (
            <cylinderGeometry args={[0.5, 0.5, 1, 16]} />
          ) : (
            <boxGeometry args={[1, 1, 1]} />
          )}
          <meshStandardMaterial color={b.color || '#cccccc'} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

function ModelContent({
  url,
  blocks,
  scale,
  offset,
  rotation
}: {
  url?: string | null;
  blocks?: Block[] | null;
  scale?: [number, number, number];
  offset?: [number, number, number];
  rotation?: [number, number, number];
}) {
  if (blocks && blocks.length > 0) {
    return <VoxelMesh blocks={blocks} />;
  }

  if (url) {
    const clean = url.split('?')[0].toLowerCase();
    const isObj = clean.endsWith('.obj');
    if (isObj) {
      return <OBJMesh url={url} scale={scale} offset={offset} rotation={rotation} />;
    }
    return <GLTFMesh url={url} scale={scale} offset={offset} rotation={rotation} />;
  }

  return null;
}

export function Model3DViewer({
  url,
  blocks,
  scale,
  offset,
  rotation,
  isInteractive = false,
  autoRotate = true,
  fallbackImage
}: {
  url?: string | null;
  blocks?: Block[] | null;
  scale?: [number, number, number];
  offset?: [number, number, number];
  rotation?: [number, number, number];
  isInteractive?: boolean;
  autoRotate?: boolean;
  fallbackImage?: string;
}) {
  const fallbackUI = fallbackImage ? (
    <img src={fallbackImage} alt="3D Model Fallback" className="w-full h-full object-contain p-2" />
  ) : (
    <div className="w-full h-full flex flex-col items-center justify-center bg-gray-100 text-gray-400 text-[10px]">
      <span>No 3D Data</span>
    </div>
  );

  if (!url && (!blocks || blocks.length === 0)) {
    return fallbackUI;
  }

  return (
    <SafeModelErrorBoundary fallback={fallbackUI}>
      <div className="w-full h-full relative overflow-hidden bg-transparent select-none">
        <Canvas
          gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true }}
          camera={{ position: [3, 2.5, 4], fov: 35 }}
          style={{ width: '100%', height: '100%', display: 'block' }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener('webglcontextlost', (e) => {
              e.preventDefault();
            });
          }}
        >
          <Suspense fallback={null}>
            <ambientLight intensity={1.5} />
            <directionalLight position={[5, 10, 5]} intensity={1.8} castShadow />
            <pointLight position={[-5, -5, -5]} intensity={0.5} />

            <ModelContent
              url={url}
              blocks={blocks}
              scale={scale}
              offset={offset}
              rotation={rotation}
            />

            <ContactShadows
              frames={1}
              opacity={0.3}
              scale={6}
              blur={2}
              far={5}
              resolution={128}
              color="#000000"
              position={[0, -1.2, 0]}
            />

            <OrbitControls
              enabled={isInteractive}
              enableZoom={isInteractive}
              enablePan={false}
              autoRotate={autoRotate}
              autoRotateSpeed={1.5}
              target={[0, 0, 0]}
            />
          </Suspense>
        </Canvas>
      </div>
    </SafeModelErrorBoundary>
  );
}
