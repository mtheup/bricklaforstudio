import * as THREE from 'three';

// Pre-allocated shared Three.js geometries to eliminate duplicate BufferGeometry allocations across thousands of blocks
export const sharedBoxGeometry = new THREE.BoxGeometry(1, 1, 1);
export const sharedPlaneGeometry = new THREE.PlaneGeometry(1, 1);
export const sharedSphereGeometry = new THREE.SphereGeometry(0.5, 20, 20);
export const sharedCylinderGeometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
export const sharedConeGeometry = new THREE.ConeGeometry(0.5, 1, 20);
export const sharedTruncatedConeGeometry = new THREE.CylinderGeometry(0.25, 0.5, 1, 20);

let _sharedWedgeGeom: THREE.BufferGeometry | null = null;
export function getSharedWedgeGeometry(): THREE.BufferGeometry {
  if (_sharedWedgeGeom) return _sharedWedgeGeom;
  const geometry = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    -0.5, -0.5, -0.5,   0.5, 0.5, -0.5,   0.5, -0.5, -0.5,
    -0.5, -0.5, -0.5,  -0.5, 0.5, -0.5,   0.5, 0.5, -0.5,

    -0.5, -0.5, -0.5,   0.5, -0.5, -0.5,   0.5, -0.5, 0.5,
    -0.5, -0.5, -0.5,   0.5, -0.5, 0.5,   -0.5, -0.5, 0.5,

    -0.5, 0.5, -0.5,    0.5, -0.5, 0.5,    0.5, 0.5, -0.5,
    -0.5, 0.5, -0.5,   -0.5, -0.5, 0.5,    0.5, -0.5, 0.5,

    -0.5, -0.5, -0.5,  -0.5, -0.5, 0.5,   -0.5, 0.5, -0.5,
    -0.5, -0.5, 0.5,   -0.5, 0.5, -0.5,   -0.5, -0.5, -0.5,

    0.5, -0.5, -0.5,   0.5, 0.5, -0.5,    0.5, -0.5, 0.5,
    0.5, 0.5, -0.5,    0.5, -0.5, 0.5,    0.5, -0.5, -0.5,
  ]);

  const uvs = new Float32Array([
    0, 0, 1, 1, 1, 0,   0, 0, 0, 1, 1, 1,
    0, 0, 1, 0, 1, 1,   0, 0, 1, 1, 0, 1,
    0, 1, 1, 0, 1, 1,   0, 1, 0, 0, 1, 0,
    0, 0, 1, 0, 0, 1,   1, 0, 1, 1, 0, 1,
    0, 0, 0, 1, 1, 0,   0, 1, 1, 0, 1, 1,
  ]);

  geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  _sharedWedgeGeom = geometry;
  return geometry;
}

let _sharedCornerWedgeGeom: THREE.BufferGeometry | null = null;
export function getSharedCornerWedgeGeometry(): THREE.BufferGeometry {
  if (_sharedCornerWedgeGeom) return _sharedCornerWedgeGeom;
  const geometry = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    -0.5, -0.5, -0.5,   0.5, -0.5, -0.5,   0.5, -0.5,  0.5,
    -0.5, -0.5, -0.5,   0.5, -0.5,  0.5,  -0.5, -0.5,  0.5,

    -0.5, -0.5, -0.5,   0.5,  0.5, -0.5,   0.5, -0.5, -0.5,

     0.5, -0.5, -0.5,   0.5,  0.5, -0.5,   0.5, -0.5,  0.5,

    -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,   0.5,  0.5, -0.5,

    -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,   0.5,  0.5, -0.5,
  ]);

  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1,   0, 0, 1, 1, 0, 1,
    0, 0, 1, 1, 1, 0,
    0, 0, 1, 1, 1, 0,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 0, 1, 1,
  ]);

  geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  _sharedCornerWedgeGeom = geometry;
  return geometry;
}

let _sharedTubeGeom: THREE.BufferGeometry | null = null;
export function getSharedTubeGeometry(): THREE.BufferGeometry {
  if (_sharedTubeGeom) return _sharedTubeGeom;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, 0.5, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.35, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const extrudeSettings = { depth: 1, bevelEnabled: false, curveSegments: 32 };
  const geometry = new THREE.ExtrudeGeometry(shape, extrudeSettings);
  geometry.center();
  geometry.rotateX(Math.PI / 2);
  _sharedTubeGeom = geometry;
  return geometry;
}

export const blockTextureCache = new Map<string, THREE.Texture>();

// Global shared studs texture pool (quantized by repeatX and repeatY)
const sharedStudsTextureCache = new Map<string, THREE.Texture>();
export function getSharedStudsTexture(baseTexture: THREE.Texture | null, repeatX: number, repeatY: number): THREE.Texture | null {
  if (!baseTexture) return null;
  const rx = Math.max(0.5, Math.round(repeatX * 2) / 2);
  const ry = Math.max(0.5, Math.round(repeatY * 2) / 2);
  const key = `${rx}_${ry}`;
  let cached = sharedStudsTextureCache.get(key);
  if (!cached) {
    cached = baseTexture.clone();
    cached.wrapS = THREE.RepeatWrapping;
    cached.wrapT = THREE.RepeatWrapping;
    cached.repeat.set(rx, ry);
    cached.colorSpace = THREE.SRGBColorSpace;
    cached.needsUpdate = true;
    sharedStudsTextureCache.set(key, cached);
  }
  return cached;
}

// Global shared custom texture pool (quantized by shape and repeat)
const sharedCustomTextureCache = new Map<string, THREE.Texture>();
export function getSharedCustomTexture(
  baseTex: THREE.Texture | null,
  shape: string,
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  urlKey: string
): THREE.Texture | null {
  if (!baseTex) return null;
  let repX = Math.max(0.5, Math.round(scaleX * 2) / 2);
  let repY = Math.max(0.5, Math.round(scaleZ * 2) / 2);
  if (shape === 'sphere') {
    repX = Math.max(1, Math.round(scaleX * 4) / 2);
    repY = Math.max(1, Math.round(scaleY * 4) / 2);
  } else if (shape === 'cylinder' || shape === 'cone' || shape === 'truncated_cone' || shape === 'tube') {
    repX = Math.max(1, Math.round(scaleX * Math.PI));
    repY = Math.max(1, Math.round(scaleY * 2) / 2);
  }
  const key = `${urlKey}_${repX}_${repY}`;
  let cached = sharedCustomTextureCache.get(key);
  if (!cached) {
    cached = baseTex.clone();
    cached.wrapS = THREE.RepeatWrapping;
    cached.wrapT = THREE.RepeatWrapping;
    cached.repeat.set(repX, repY);
    cached.colorSpace = THREE.SRGBColorSpace;
    cached.needsUpdate = true;
    sharedCustomTextureCache.set(key, cached);
  }
  return cached;
}
