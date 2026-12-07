import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { Block } from '../src/types';
import { studsToUnits, unitsToStuds } from './constants';
import { activeSession } from '../src/api/GameApiBridge';
import { isLocalOnlyBlock } from '../src/runtime/blockReplication';

export interface PhysicsBlockState {
  id: string;
  block: Block;
  body: CANNON.Body;
  isPinned: boolean;
  isSolid: boolean;
  lastPropPinned?: boolean;
  inWorld: boolean;
  isLargeStatic?: boolean;
  gridMinCx?: number;
  gridMaxCx?: number;
  gridMinCz?: number;
  gridMaxCz?: number;
  initialPos: { x: number; y: number; z: number };
  initialRot: { x: number; y: number; z: number };
}

export interface DynamicPhysicsState {
  id: string;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  avx: number;
  avy: number;
  avz: number;
  sleeping?: boolean;
}

export const COLLISION_GROUP_STATIC = 1;
export const COLLISION_GROUP_DYNAMIC = 2;

interface RemoteSyncTarget {
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  targetVel: THREE.Vector3;
  targetAngVel: THREE.Vector3;
  sleeping: boolean;
  receivedAt: number;
}

// Pre-allocated scratch objects to achieve Zero-GC in physics & render loop
const _scratchVec3A = new THREE.Vector3();
const _scratchVec3B = new THREE.Vector3();
const _scratchQuatA = new THREE.Quaternion();
const _scratchQuatB = new THREE.Quaternion();
const _scratchEulerA = new THREE.Euler(0, 0, 0, 'XYZ');
const _scratchCannonVecA = new CANNON.Vec3();
const _scratchCannonVecB = new CANNON.Vec3();
const _scratchPlatformVel = new CANNON.Vec3();
const _scratchGroundNormal = new THREE.Vector3(0, 1, 0);
const _groundRaycastOptions = { collisionFilterMask: ~0, skipBackfaces: true };

export function isBlockSolid(block: Block): boolean {
  if (block.shape === 'spawn') return false; // Spawn pads are non-collidable
  if (block.solid !== undefined) return block.solid === true || (block.solid as any) === 'true';
  if ((block as any).canCollide !== undefined) return (block as any).canCollide === true || (block as any).canCollide === 'true';
  if ((block as any).CanCollide !== undefined) return (block as any).CanCollide === true || (block as any).CanCollide === 'true';
  return true;
}

export function isBlockPinned(block: Block): boolean {
  if (block.pinned !== undefined) return block.pinned === true || (block.pinned as any) === 'true';
  if (block.pin !== undefined) return block.pin === true || (block.pin as any) === 'true';
  if (block.anchored !== undefined) return block.anchored === true || (block.anchored as any) === 'true';
  return true;
}

const STATIC_STREAM_THRESHOLD = 300;
const STATIC_CELL_SIZE = 10; // 10 world units = 50 studs
const STATIC_STREAM_RADIUS = 30; // 30 world units = 150 studs around each player/dynamic body
const LARGE_STATIC_HALF_EXTENT = 15; // Blocks wider than 30 units (150 studs) stay permanently active

function staticCellKey(cx: number, cz: number): number {
  return (cx + 1048576) * 2097152 + (cz + 1048576);
}

export class PhysicsEngine {
  public world: CANNON.World;
  public bodies: Map<string, CANNON.Body> = new Map();
  public blockStates: Map<string, PhysicsBlockState> = new Map();
  public playerBody: CANNON.Body | null = null;
  public remotePlayerBodies: Map<string, CANNON.Body> = new Map();
  public isHost: boolean = true;
  
  public playerMaterial: CANNON.Material;
  public worldMaterial: CANNON.Material;
  
  public isInitialized = false;
  private remoteSyncTargets: Map<string, RemoteSyncTarget> = new Map();
  private cannonBodyToBlockId: Map<number, string> = new Map();
  private lastLocalPushTime: Map<string, number> = new Map();
  private lastPushSentTime: Map<string, number> = new Map();
  private remotePlayerReceivedAt: Map<string, number> = new Map();
  private intendedVx = 0;
  private intendedVz = 0;
  private hasMoveInput = false;
  private currentPlayerScale: number = 1.0;

  // Spatial static body streaming structures
  private staticGrid: Map<number, Set<string>> = new Map();
  private staticBlockIds: Set<string> = new Set();
  private largeStaticIds: Set<string> = new Set();
  private activeStaticIds: Set<string> = new Set();
  private streamingActive = false;
  private deferWorldAddDuringInit = false;
  private lastStreamStep = -999;
  private lastStreamPlayerX = NaN;
  private lastStreamPlayerY = NaN;
  private lastStreamPlayerZ = NaN;

  // Cached raycast for ground checks
  private groundRayResult: CANNON.RaycastResult = new CANNON.RaycastResult();
  private currentPhysicsStep = 0;
  private lastGroundedStep = -1;
  private lastGroundedScale = 1.0;
  private cachedGroundedResult = {
    isGrounded: false,
    groundNormal: new THREE.Vector3(0, 1, 0),
    groundBody: null as CANNON.Body | null
  };
  private baseplateKey: string = '';

  constructor() {
    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -22, 0),
    });

    // Use SAPBroadphase (Sweep and Prune) instead of default NaiveBroadphase (O(N^2))
    // This reduces broadphase collision tests from O(N^2) down to O(N log N) / O(N)
    const sap = new CANNON.SAPBroadphase(this.world);
    this.world.broadphase = sap;

    // Solver iteration and sleep optimizations for large block sandbox maps
    (this.world.solver as CANNON.GSSolver).iterations = 7;
    this.world.defaultContactMaterial.contactEquationStiffness = 1e6;
    this.world.defaultContactMaterial.contactEquationRelaxation = 3;
    this.world.defaultContactMaterial.friction = 0.4;
    this.world.defaultContactMaterial.restitution = 0.1;
    this.world.allowSleep = true;

    this.playerMaterial = new CANNON.Material('player');
    this.worldMaterial = new CANNON.Material('world');

    // Slippery contact material for player to prevent catching/sticking on vertical walls and ramp edges
    const playerWorldContact = new CANNON.ContactMaterial(this.playerMaterial, this.worldMaterial, {
      friction: 0.0,
      restitution: 0.0,
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 3,
    });
    this.world.addContactMaterial(playerWorldContact);

    // Default world-world contact material
    const worldWorldContact = new CANNON.ContactMaterial(this.worldMaterial, this.worldMaterial, {
      friction: 0.4,
      restitution: 0.15,
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 3,
    });
    this.world.addContactMaterial(worldWorldContact);
  }

  public setGravity(g: number) {
    const gravY = isNaN(g) ? -22 : -Math.abs(g);
    if (this.world.gravity.y !== gravY) {
      this.world.gravity.set(0, gravY, 0);
    }
  }

  public init(blocks: Block[], baseplate?: { visible: boolean; size: [number, number, number] }) {
    this.cleanup();

    // 1. Baseplate Ground Static Body
    this.syncBaseplate(baseplate);

    // 2. Local Player Dynamic Body
    const spawnBlock = blocks.find(b => b.shape === 'spawn');
    let spawnX = 0;
    let spawnY = 0.7;
    let spawnZ = 0;
    if (spawnBlock) {
      const bScale = spawnBlock.scale || [4, 1, 4];
      spawnX = studsToUnits(spawnBlock.x);
      spawnY = studsToUnits(spawnBlock.y) + (studsToUnits(bScale[1]) / 2) + 0.6;
      spawnZ = studsToUnits(spawnBlock.z);
    }
    this.initPlayerBody(new THREE.Vector3(spawnX, spawnY, spawnZ));

    // 3. Register All Blocks (deferring static world insertion until spatial streaming selects active region)
    this.deferWorldAddDuringInit = true;
    for (const block of blocks) {
      this.addBlockBody(block);
    }
    this.deferWorldAddDuringInit = false;

    this.syncActiveStaticBodies(true);
    this.isInitialized = true;
  }

  public initPlayerBody(spawnPos: { x: number; y: number; z: number }, playerScale: number = 1.0) {
    if (this.playerBody) {
      this.world.removeBody(this.playerBody);
      this.playerBody = null;
    }

    const s = Math.max(0.2, Math.min(5.0, Number(playerScale) || 1.0));
    this.currentPlayerScale = s;

    // Dynamic Player Body:
    // Uses a rounded base (Sphere) + Torso Box + Head Sphere.
    const bottomSphere = new CANNON.Sphere(0.22 * s);
    const torsoBox = new CANNON.Box(new CANNON.Vec3(0.20 * s, 0.20 * s, 0.12 * s));
    const topSphere = new CANNON.Sphere(0.18 * s);

    this.playerBody = new CANNON.Body({
      mass: 15,
      type: CANNON.Body.DYNAMIC,
      position: new CANNON.Vec3(spawnPos.x, spawnPos.y, spawnPos.z),
      fixedRotation: true,
      linearDamping: 0.02,
      angularDamping: 1.0,
      material: this.playerMaterial,
      allowSleep: false,
      collisionFilterGroup: COLLISION_GROUP_DYNAMIC,
      collisionFilterMask: COLLISION_GROUP_STATIC | COLLISION_GROUP_DYNAMIC,
    });

    this.playerBody.addShape(bottomSphere, new CANNON.Vec3(0, -0.23 * s, 0));
    this.playerBody.addShape(torsoBox, new CANNON.Vec3(0, 0.08 * s, 0));
    this.playerBody.addShape(topSphere, new CANNON.Vec3(0, 0.35 * s, 0));

    this.world.addBody(this.playerBody);
  }

  public updatePlayerScale(playerScale: number) {
    if (!this.playerBody) return;
    const s = Math.max(0.2, Math.min(5.0, Number(playerScale) || 1.0));
    if (Math.abs(s - this.currentPlayerScale) < 0.02) return;
    this.currentPlayerScale = s;

    this.playerBody.shapes = [];
    this.playerBody.shapeOffsets = [];
    this.playerBody.shapeOrientations = [];
    this.playerBody.addShape(new CANNON.Sphere(0.22 * s), new CANNON.Vec3(0, -0.23 * s, 0));
    this.playerBody.addShape(new CANNON.Box(new CANNON.Vec3(0.20 * s, 0.20 * s, 0.12 * s)), new CANNON.Vec3(0, 0.08 * s, 0));
    this.playerBody.addShape(new CANNON.Sphere(0.18 * s), new CANNON.Vec3(0, 0.35 * s, 0));
    this.playerBody.updateMassProperties();
    this.playerBody.updateBoundingRadius();
  }

  public addBlockBody(block: Block) {
    if (block.type === 'Script' || block.type === 'Folder' || block.type === 'Image' || block.type === 'Tool' || block.parentId === 'InitialItems') {
      return;
    }

    if (this.blockStates.has(block.id)) {
      return;
    }

    const isPinned = isBlockPinned(block);
    const solid = isBlockSolid(block);

    // If pinned and non-solid (CanCollide = false), no physical body needed at all
    if (!solid && isPinned) {
      return;
    }

    const rawScale = block.scale || [1, 1, 1];
    const sx = studsToUnits(rawScale[0]);
    const sy = studsToUnits(rawScale[1]);
    const sz = studsToUnits(rawScale[2]);

    const hx = Math.max(0.04, sx / 2);
    const hy = Math.max(0.04, sy / 2);
    const hz = Math.max(0.04, sz / 2);

    const posX = studsToUnits(block.x || 0);
    const posY = studsToUnits(block.y || 0);
    const posZ = studsToUnits(block.z || 0);

    const rotX = THREE.MathUtils.degToRad(block.rotation?.[0] || 0);
    const rotY = THREE.MathUtils.degToRad(block.rotation?.[1] || 0);
    const rotZ = THREE.MathUtils.degToRad(block.rotation?.[2] || 0);

    const euler = new THREE.Euler(rotX, rotY, rotZ, 'XYZ');
    const quat = new THREE.Quaternion().setFromEuler(euler);

    const volume = Math.max(0.1, (rawScale[0] * rawScale[1] * rawScale[2]));
    const bodyType = isPinned
      ? CANNON.Body.STATIC
      : (this.isHost ? CANNON.Body.DYNAMIC : CANNON.Body.KINEMATIC);
    const mass = (isPinned || !this.isHost) ? 0 : Math.min(5.0, Math.max(0.5, volume * 0.12));

    const body = new CANNON.Body({
      mass,
      type: bodyType,
      position: new CANNON.Vec3(posX, posY, posZ),
      quaternion: new CANNON.Quaternion(quat.x, quat.y, quat.z, quat.w),
      linearDamping: 0.05,
      angularDamping: 0.15,
      material: this.worldMaterial,
      allowSleep: true,
      sleepSpeedLimit: 0.1,
      sleepTimeLimit: 0.5,
      collisionResponse: solid, // Honor CanCollide (if false, passes through without collision)
      collisionFilterGroup: isPinned ? COLLISION_GROUP_STATIC : COLLISION_GROUP_DYNAMIC,
      collisionFilterMask: isPinned ? COLLISION_GROUP_DYNAMIC : (COLLISION_GROUP_STATIC | COLLISION_GROUP_DYNAMIC),
    });

    if (block.shape === 'sphere' || block.shape === 'light') {
      const radius = Math.max(0.05, Math.max(sx, sy, sz) / 2);
      body.addShape(new CANNON.Sphere(radius));
    } else if (block.shape === 'cylinder' || block.shape === 'cone' || block.shape === 'truncated_cone') {
      const bottomRadius = Math.max(0.05, sx / 2);
      const topRadius =
        block.shape === 'cone'
          ? 0.01
          : block.shape === 'truncated_cone'
            ? Math.max(0.03, sx / 4)
            : bottomRadius;
      const cylShape = new CANNON.Cylinder(topRadius, bottomRadius, Math.max(0.05, sy), 16);
      const qShape = new CANNON.Quaternion();
      // Rotate around X-axis by -90 deg so Cannon Cylinder aligns with Three.js Y-axis cylinder
      qShape.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
      body.addShape(cylShape, new CANNON.Vec3(0, 0, 0), qShape);
    } else if (block.shape === 'ramp') {
      // Exact Ramp ConvexPolyhedron with verified counter-clockwise outer normals
      const vertices = [
        new CANNON.Vec3(-hx, -hy, -hz), // 0: back-bottom-left
        new CANNON.Vec3( hx, -hy, -hz), // 1: back-bottom-right
        new CANNON.Vec3( hx,  hy, -hz), // 2: back-top-right
        new CANNON.Vec3(-hx,  hy, -hz), // 3: back-top-left
        new CANNON.Vec3(-hx, -hy,  hz), // 4: front-bottom-left
        new CANNON.Vec3( hx, -hy,  hz), // 5: front-bottom-right
      ];
      const faces = [
        [0, 1, 5, 4], // bottom: normal (0, -1, 0)
        [0, 3, 2, 1], // back: normal (0, 0, -1)
        [4, 5, 2, 3], // sloped face: normal (0, +ny, +nz)
        [0, 4, 3],    // left face: normal (-1, 0, 0)
        [1, 2, 5],    // right face: normal (1, 0, 0)
      ];
      const rampPoly = new CANNON.ConvexPolyhedron({ vertices, faces });
      rampPoly.computeNormals();
      rampPoly.computeEdges();
      rampPoly.updateBoundingSphereRadius();
      body.addShape(rampPoly);
    } else if (block.shape === 'wedge_corner') {
      // Corner Wedge Polyhedron
      const vertices = [
        new CANNON.Vec3(-hx, -hy, -hz), // 0: back-left bottom
        new CANNON.Vec3( hx, -hy, -hz), // 1: back-right bottom
        new CANNON.Vec3( hx, -hy,  hz), // 2: front-right bottom
        new CANNON.Vec3(-hx, -hy,  hz), // 3: front-left bottom
        new CANNON.Vec3( hx,  hy, -hz), // 4: back-right top peak
      ];
      const faces = [
        [0, 1, 2, 3], // bottom
        [0, 4, 1],    // back
        [1, 4, 2],    // right
        [3, 2, 4],    // front slope
        [0, 3, 4],    // left slope
      ];
      const cornerPoly = new CANNON.ConvexPolyhedron({ vertices, faces });
      cornerPoly.computeNormals();
      cornerPoly.computeEdges();
      cornerPoly.updateBoundingSphereRadius();
      body.addShape(cornerPoly);
    } else if (block.shape === 'stair') {
      // Solid 3-step staircase compound
      const step1 = new CANNON.Box(new CANNON.Vec3(hx, Math.max(0.02, sy / 6), Math.max(0.02, sz / 6)));
      const step2 = new CANNON.Box(new CANNON.Vec3(hx, Math.max(0.02, 2 * sy / 6), Math.max(0.02, sz / 6)));
      const step3 = new CANNON.Box(new CANNON.Vec3(hx, Math.max(0.02, 3 * sy / 6), Math.max(0.02, sz / 6)));
      body.addShape(step1, new CANNON.Vec3(0, -sy / 2 + sy / 6, sz / 2 - sz / 6));
      body.addShape(step2, new CANNON.Vec3(0, -sy / 2 + 2 * sy / 6, 0));
      body.addShape(step3, new CANNON.Vec3(0, 0, -sz / 2 + sz / 6));
    } else {
      // Default Box
      body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
    }

    const state: PhysicsBlockState = {
      id: block.id,
      block,
      body,
      isPinned,
      isSolid: solid,
      lastPropPinned: isPinned,
      inWorld: false,
      initialPos: { x: posX, y: posY, z: posZ },
      initialRot: { x: block.rotation?.[0] || 0, y: block.rotation?.[1] || 0, z: block.rotation?.[2] || 0 }
    };

    this.bodies.set(block.id, body);
    this.cannonBodyToBlockId.set(body.id, block.id);
    this.blockStates.set(block.id, state);

    if (isPinned) {
      this.staticBlockIds.add(block.id);
      this.registerStaticSpatial(state);
      if (!this.deferWorldAddDuringInit) {
        if (this.staticBlockIds.size > STATIC_STREAM_THRESHOLD) {
          this.syncActiveStaticBodies(true);
        } else {
          this.world.addBody(body);
          state.inWorld = true;
          this.activeStaticIds.add(block.id);
        }
      }
    } else {
      this.world.addBody(body);
      state.inWorld = true;
    }

    const wrapped = activeSession.wrappedBlocksMap.get(block.id);
    if (wrapped) {
      wrapped._physicsBody = body;
    }
  }

  private unregisterStaticSpatial(state: PhysicsBlockState) {
    if (state.isLargeStatic) {
      this.largeStaticIds.delete(state.id);
      state.isLargeStatic = false;
    }
    if (state.gridMinCx !== undefined && state.gridMaxCx !== undefined && state.gridMinCz !== undefined && state.gridMaxCz !== undefined) {
      for (let cx = state.gridMinCx; cx <= state.gridMaxCx; cx++) {
        for (let cz = state.gridMinCz; cz <= state.gridMaxCz; cz++) {
          const key = staticCellKey(cx, cz);
          const bucket = this.staticGrid.get(key);
          if (bucket) {
            bucket.delete(state.id);
            if (bucket.size === 0) {
              this.staticGrid.delete(key);
            }
          }
        }
      }
      state.gridMinCx = undefined;
      state.gridMaxCx = undefined;
      state.gridMinCz = undefined;
      state.gridMaxCz = undefined;
    }
  }

  private registerStaticSpatial(state: PhysicsBlockState) {
    this.unregisterStaticSpatial(state);
    const rawScale = state.block?.scale || [1, 1, 1];
    const hx = Math.max(0.04, studsToUnits(rawScale[0]) / 2);
    const hy = Math.max(0.04, studsToUnits(rawScale[1]) / 2);
    const hz = Math.max(0.04, studsToUnits(rawScale[2]) / 2);

    if (hx > LARGE_STATIC_HALF_EXTENT || hy > LARGE_STATIC_HALF_EXTENT || hz > LARGE_STATIC_HALF_EXTENT) {
      state.isLargeStatic = true;
      this.largeStaticIds.add(state.id);
      return;
    }

    // Use conservative bounding radius so rotated beams are indexed in every cell they intersect
    const pad = Math.hypot(hx, hy, hz);
    const px = state.body.position.x;
    const pz = state.body.position.z;
    const minCx = Math.floor((px - pad) / STATIC_CELL_SIZE);
    const maxCx = Math.floor((px + pad) / STATIC_CELL_SIZE);
    const minCz = Math.floor((pz - pad) / STATIC_CELL_SIZE);
    const maxCz = Math.floor((pz + pad) / STATIC_CELL_SIZE);

    state.gridMinCx = minCx;
    state.gridMaxCx = maxCx;
    state.gridMinCz = minCz;
    state.gridMaxCz = maxCz;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = staticCellKey(cx, cz);
        let bucket = this.staticGrid.get(key);
        if (!bucket) {
          bucket = new Set();
          this.staticGrid.set(key, bucket);
        }
        bucket.add(state.id);
      }
    }
  }

  public syncActiveStaticBodies(force: boolean = false) {
    if (this.staticBlockIds.size <= STATIC_STREAM_THRESHOLD) {
      if (this.streamingActive || force) {
        this.streamingActive = false;
        for (const id of this.staticBlockIds) {
          const state = this.blockStates.get(id);
          if (state && state.isPinned && !state.inWorld) {
            this.world.addBody(state.body);
            state.inWorld = true;
            this.activeStaticIds.add(id);
          }
        }
      }
      return;
    }

    this.streamingActive = true;

    if (!force && this.playerBody) {
      const px = this.playerBody.position.x;
      const py = this.playerBody.position.y;
      const pz = this.playerBody.position.z;
      const dx = px - this.lastStreamPlayerX;
      const dy = py - this.lastStreamPlayerY;
      const dz = pz - this.lastStreamPlayerZ;
      const movedSq = dx * dx + dy * dy + dz * dz;
      const stepsSince = this.currentPhysicsStep - this.lastStreamStep;
      if (movedSq < 9.0 && stepsSince < 10) {
        return;
      }
    }

    this.lastStreamStep = this.currentPhysicsStep;
    if (this.playerBody) {
      this.lastStreamPlayerX = this.playerBody.position.x;
      this.lastStreamPlayerY = this.playerBody.position.y;
      this.lastStreamPlayerZ = this.playerBody.position.z;
    }

    const desiredIds = new Set<string>(this.largeStaticIds);

    const addFocusRegion = (fx: number, fz: number) => {
      const minCx = Math.floor((fx - STATIC_STREAM_RADIUS) / STATIC_CELL_SIZE);
      const maxCx = Math.floor((fx + STATIC_STREAM_RADIUS) / STATIC_CELL_SIZE);
      const minCz = Math.floor((fz - STATIC_STREAM_RADIUS) / STATIC_CELL_SIZE);
      const maxCz = Math.floor((fz + STATIC_STREAM_RADIUS) / STATIC_CELL_SIZE);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const bucket = this.staticGrid.get(staticCellKey(cx, cz));
          if (bucket) {
            for (const id of bucket) {
              desiredIds.add(id);
            }
          }
        }
      }
    };

    if (this.playerBody) {
      addFocusRegion(this.playerBody.position.x, this.playerBody.position.z);
    }

    for (const rBody of this.remotePlayerBodies.values()) {
      addFocusRegion(rBody.position.x, rBody.position.z);
    }

    for (const state of this.blockStates.values()) {
      if (!state.isPinned && state.body.type === CANNON.Body.DYNAMIC && state.body.sleepState !== CANNON.Body.SLEEPING) {
        addFocusRegion(state.body.position.x, state.body.position.z);
      }
    }

    for (const id of this.activeStaticIds) {
      if (!desiredIds.has(id)) {
        const state = this.blockStates.get(id);
        if (state && state.inWorld) {
          this.world.removeBody(state.body);
          state.inWorld = false;
        }
      }
    }

    for (const id of desiredIds) {
      if (!this.activeStaticIds.has(id)) {
        const state = this.blockStates.get(id);
        if (state && state.isPinned && !state.inWorld) {
          this.world.addBody(state.body);
          state.inWorld = true;
        }
      }
    }

    this.activeStaticIds = desiredIds;
  }

  public syncBaseplate(baseplate?: { visible: boolean; size: [number, number, number] }) {
    const visible = baseplate?.visible !== false;
    const bSize = baseplate?.size || [100, 1, 100];
    const nextKey = visible ? `${bSize[0]}:${bSize[1]}:${bSize[2]}` : 'hidden';
    if (this.baseplateKey === nextKey) return;
    this.baseplateKey = nextKey;

    const existing = this.bodies.get('__baseplate__');
    if (existing) {
      this.world.removeBody(existing);
      this.bodies.delete('__baseplate__');
    }

    if (visible) {
      const hw = studsToUnits(bSize[0]) / 2;
      const ht = studsToUnits(bSize[1]) / 2;
      const hd = studsToUnits(bSize[2]) / 2;

      const groundBody = new CANNON.Body({
        type: CANNON.Body.STATIC,
        shape: new CANNON.Box(new CANNON.Vec3(hw, ht, hd)),
        position: new CANNON.Vec3(0, -ht, 0),
        material: this.worldMaterial,
        collisionFilterGroup: COLLISION_GROUP_STATIC,
        collisionFilterMask: COLLISION_GROUP_DYNAMIC,
      });
      this.world.addBody(groundBody);
      this.bodies.set('__baseplate__', groundBody);
    }
  }

  public syncBlocks(blocks: Block[]) {
    const incomingIds = new Set<string>();
    let structureChanged = false;

    for (const block of blocks) {
      if (block.type === 'Script' || block.type === 'Folder' || block.type === 'Image' || block.type === 'Tool' || block.parentId === 'InitialItems') {
        continue;
      }
      incomingIds.add(block.id);

      const wrapped = activeSession.wrappedBlocksMap.get(block.id);
      const existing = this.blockStates.get(block.id);
      const propPinned = isBlockPinned(block);
      const effectiveBlock = wrapped && wrapped._raw ? wrapped._raw : block;
      const isPinned = wrapped && wrapped._raw
        ? isBlockPinned(wrapped._raw)
        : existing && propPinned === existing.lastPropPinned
          ? existing.isPinned
          : propPinned;
      const solid = isBlockSolid(effectiveBlock);

      if (!existing) {
        if (solid || !isPinned) {
          this.addBlockBody(effectiveBlock);
          structureChanged = true;
        }
      } else {
        existing.block = effectiveBlock;
        existing.lastPropPinned = propPinned;
        if (wrapped) {
          wrapped._physicsBody = existing.body;
        }
        // If block became static and non-solid (CanCollide = false), remove body
        if (!solid && isPinned) {
          this.removeBlockBody(block.id);
          structureChanged = true;
          continue;
        }

        if (existing.isSolid !== solid) {
          existing.isSolid = solid;
          existing.body.collisionResponse = solid;
        }

        if (existing.isPinned !== isPinned) {
          this.setBlockPinned(block.id, isPinned);
          structureChanged = true;
        }

        if (existing.isPinned) {
          const posX = studsToUnits(effectiveBlock.x ?? block.x ?? 0);
          const posY = studsToUnits(effectiveBlock.y ?? block.y ?? 0);
          const posZ = studsToUnits(effectiveBlock.z ?? block.z ?? 0);

          const rotArr = effectiveBlock.rotation || block.rotation || [0, 0, 0];
          const rotX = THREE.MathUtils.degToRad(rotArr[0] || 0);
          const rotY = THREE.MathUtils.degToRad(rotArr[1] || 0);
          const rotZ = THREE.MathUtils.degToRad(rotArr[2] || 0);

          _scratchEulerA.set(rotX, rotY, rotZ, 'XYZ');
          _scratchQuatA.setFromEuler(_scratchEulerA);

          const moved =
            Math.abs(existing.body.position.x - posX) > 0.001 ||
            Math.abs(existing.body.position.z - posZ) > 0.001;

          existing.body.position.set(posX, posY, posZ);
          existing.body.quaternion.set(_scratchQuatA.x, _scratchQuatA.y, _scratchQuatA.z, _scratchQuatA.w);

          if (moved) {
            this.registerStaticSpatial(existing);
            structureChanged = true;
          }
        }
      }
    }

    for (const id of Array.from(this.blockStates.keys())) {
      if (!incomingIds.has(id)) {
        this.removeBlockBody(id);
        structureChanged = true;
      }
    }

    if (structureChanged) {
      this.syncActiveStaticBodies(true);
    }
  }

  public onStaticBodyMoved(blockId: string) {
    const state = this.blockStates.get(blockId);
    if (!state || !state.isPinned) return;
    this.registerStaticSpatial(state);

    if (!this.streamingActive || state.isLargeStatic || this.staticBlockIds.size <= STATIC_STREAM_THRESHOLD) {
      if (!state.inWorld) {
        this.world.addBody(state.body);
        state.inWorld = true;
      }
      this.activeStaticIds.add(blockId);
      return;
    }

    const bx = state.body.position.x;
    const bz = state.body.position.z;
    const activeMargin = STATIC_STREAM_RADIUS + STATIC_CELL_SIZE;
    let shouldBeInWorld = false;

    if (this.playerBody) {
      if (
        Math.abs(this.playerBody.position.x - bx) <= activeMargin &&
        Math.abs(this.playerBody.position.z - bz) <= activeMargin
      ) {
        shouldBeInWorld = true;
      }
    }
    if (!shouldBeInWorld) {
      for (const rBody of this.remotePlayerBodies.values()) {
        if (
          Math.abs(rBody.position.x - bx) <= activeMargin &&
          Math.abs(rBody.position.z - bz) <= activeMargin
        ) {
          shouldBeInWorld = true;
          break;
        }
      }
    }

    if (shouldBeInWorld && !state.inWorld) {
      this.world.addBody(state.body);
      state.inWorld = true;
      this.activeStaticIds.add(blockId);
    }
  }

  public getBlockIdForBody(body: CANNON.Body | null | undefined): string | undefined {
    if (!body) return undefined;
    return this.cannonBodyToBlockId.get(body.id);
  }

  public removeBlockBody(blockId: string) {
    const state = this.blockStates.get(blockId);
    if (state) {
      if (state.inWorld) {
        this.world.removeBody(state.body);
        state.inWorld = false;
      }
      this.staticBlockIds.delete(blockId);
      this.activeStaticIds.delete(blockId);
      this.unregisterStaticSpatial(state);
      this.cannonBodyToBlockId.delete(state.body.id);
      this.blockStates.delete(blockId);
      this.bodies.delete(blockId);
      this.remoteSyncTargets.delete(blockId);
      this.lastLocalPushTime.delete(blockId);
      this.lastPushSentTime.delete(blockId);
    }
  }

  // Ground detection via contact equations and downward raycast (cached per physics step)
  public checkPlayerGrounded(playerScale: number = 1.0): { isGrounded: boolean; groundNormal: THREE.Vector3; groundBody: CANNON.Body | null } {
    if (!this.playerBody) {
      return { isGrounded: false, groundNormal: _scratchGroundNormal.set(0, 1, 0), groundBody: null };
    }

    if (this.lastGroundedStep === this.currentPhysicsStep && Math.abs(this.lastGroundedScale - playerScale) < 0.01) {
      return this.cachedGroundedResult;
    }

    const pBody = this.playerBody;
    const bestNormal = _scratchGroundNormal.set(0, 1, 0);
    let isGrounded = false;
    let groundBody: CANNON.Body | null = null;

    // 1. Inspect contact equations in the world (only solid bodies with collisionResponse !== false)
    for (let i = 0; i < this.world.contacts.length; i++) {
      const c = this.world.contacts[i];
      if (c.bi === pBody && c.bj.collisionResponse !== false) {
        if (-c.ni.y >= 0.38) {
          isGrounded = true;
          bestNormal.set(-c.ni.x, -c.ni.y, -c.ni.z).normalize();
          groundBody = c.bj;
          break;
        }
      } else if (c.bj === pBody && c.bi.collisionResponse !== false) {
        if (c.ni.y >= 0.38) {
          isGrounded = true;
          bestNormal.set(c.ni.x, c.ni.y, c.ni.z).normalize();
          groundBody = c.bi;
          break;
        }
      }
    }

    // 2. Downward raycast fallback (scaled dynamically to character height)
    if (!isGrounded) {
      const rayLen = 0.68 * Math.max(0.5, playerScale);
      _scratchCannonVecA.set(pBody.position.x, pBody.position.y, pBody.position.z);
      _scratchCannonVecB.set(pBody.position.x, pBody.position.y - rayLen, pBody.position.z);
      this.groundRayResult.reset();
      
      this.world.raycastClosest(_scratchCannonVecA, _scratchCannonVecB, _groundRaycastOptions, this.groundRayResult);

      if (this.groundRayResult.hasHit && this.groundRayResult.body !== pBody && this.groundRayResult.body?.collisionResponse !== false) {
        if (this.groundRayResult.hitNormalWorld.y >= 0.38) {
          isGrounded = true;
          bestNormal.set(
            this.groundRayResult.hitNormalWorld.x,
            this.groundRayResult.hitNormalWorld.y,
            this.groundRayResult.hitNormalWorld.z
          ).normalize();
          groundBody = this.groundRayResult.body;
        }
      }
    }

    this.lastGroundedStep = this.currentPhysicsStep;
    this.lastGroundedScale = playerScale;
    this.cachedGroundedResult.isGrounded = isGrounded;
    this.cachedGroundedResult.groundNormal.copy(bestNormal);
    this.cachedGroundedResult.groundBody = groundBody;

    return this.cachedGroundedResult;
  }

  // Track recent blast/explosion knockback timestamp so ground movement doesn't immediately zero out launch velocity
  public lastPlayerBlastTime = 0;

  // Main physics-driven Player Movement Handler with Moving/Sliding Platform support
  public applyPlayerMovement(
    targetVx: number,
    targetVz: number,
    speed: number,
    inputVec: THREE.Vector3,
    isJumping: boolean,
    jumpSpeed: number,
    _dt: number,
    playerScale: number = 1.0
  ) {
    if (!this.playerBody) return;
    this.updatePlayerScale(playerScale);
    const body = this.playerBody;
    this.intendedVx = targetVx;
    this.intendedVz = targetVz;
    this.hasMoveInput = inputVec.lengthSq() > 0.001;

    // If player was just launched by an explosion/impulse (< 350ms ago), preserve upward/horizontal blast velocity!
    if (Date.now() - this.lastPlayerBlastTime < 350) {
      if (inputVec.lengthSq() > 0.001) {
        body.velocity.x = THREE.MathUtils.lerp(body.velocity.x, targetVx, 0.05);
        body.velocity.z = THREE.MathUtils.lerp(body.velocity.z, targetVz, 0.05);
      }
      return;
    }

    const { isGrounded, groundNormal, groundBody } = this.checkPlayerGrounded(playerScale);

    // Moving Platform / Sliding Dynamic Block velocity transfer:
    // Require a clear top-surface normal (>= 0.7) so side-pushing curved spheres/balls never glues player velocity to 0
    _scratchPlatformVel.set(0, 0, 0);
    const isOnDynamicPlatform =
      isGrounded &&
      groundBody &&
      (groundBody.type === CANNON.Body.DYNAMIC || groundBody.type === CANNON.Body.KINEMATIC) &&
      groundNormal.y >= 0.7;

    if (isOnDynamicPlatform) {
      groundBody.getVelocityAtWorldPoint(body.position, _scratchPlatformVel);
      groundBody.wakeUp(); // Keep dynamic platform active under player
    }

    if (isGrounded) {
      if (isJumping) {
        body.velocity.y = jumpSpeed + Math.max(0, _scratchPlatformVel.y);
        body.velocity.x = _scratchPlatformVel.x + targetVx;
        body.velocity.z = _scratchPlatformVel.z + targetVz;
      } else if (isOnDynamicPlatform) {
        // Player on moving/sliding block (e.g. slab sliding down a ramp or falling platform)
        if (inputVec.lengthSq() > 0.001) {
          body.velocity.x = _scratchPlatformVel.x + targetVx;
          body.velocity.z = _scratchPlatformVel.z + targetVz;
        } else {
          // Idle on platform: smoothly ride platform velocity
          body.velocity.x = _scratchPlatformVel.x;
          body.velocity.z = _scratchPlatformVel.z;
        }
        body.velocity.y = _scratchPlatformVel.y;
      } else {
        // Static ground or ramp
        const isSlope = groundNormal.y < 0.999 && groundNormal.y >= 0.38;
        if (isSlope && inputVec.lengthSq() > 0.001) {
          // Project move vector onto slope surface tangent
          const dot = inputVec.x * groundNormal.x + inputVec.z * groundNormal.z;
          const slopeVx = inputVec.x - groundNormal.x * dot;
          const slopeVz = inputVec.z - groundNormal.z * dot;
          const slopeVy = - (groundNormal.x * inputVec.x + groundNormal.z * inputVec.z) / Math.max(0.1, groundNormal.y);

          _scratchVec3A.set(slopeVx, slopeVy, slopeVz);
          if (_scratchVec3A.lengthSq() > 0.001) {
            _scratchVec3A.normalize().multiplyScalar(speed);
            body.velocity.set(_scratchVec3A.x, _scratchVec3A.y, _scratchVec3A.z);
          } else {
            body.velocity.set(0, 0, 0);
          }
        } else if (inputVec.lengthSq() > 0.001) {
          body.velocity.x = targetVx;
          body.velocity.z = targetVz;
          if (body.velocity.y > 0.5) {
            // Keep upward bounce
          } else {
            // Downward snap to prevent airborne pops when moving down slight inclines
            body.velocity.y = -1.2;
          }
        } else {
          // Standing still on flat or slope: completely eliminate sliding
          if (body.velocity.y <= 1.5) {
            body.velocity.x = 0;
            body.velocity.z = 0;
          }
          if (body.velocity.y < 0 && body.velocity.y > -2) {
            body.velocity.y = 0;
          }
        }
      }
    } else {
      // In Air: responsive air control steering + full Cannon gravity
      body.velocity.x = THREE.MathUtils.lerp(body.velocity.x, targetVx, 0.18);
      body.velocity.z = THREE.MathUtils.lerp(body.velocity.z, targetVz, 0.18);
    }
  }

  public teleportPlayer(pos: { x: number; y: number; z: number; vx?: number; vy?: number; vz?: number }) {
    if (this.playerBody) {
      this.playerBody.position.set(pos.x, pos.y, pos.z);
      this.playerBody.velocity.set(pos.vx ?? 0, pos.vy ?? 0, pos.vz ?? 0);
      this.playerBody.angularVelocity.set(0, 0, 0);
      this.syncActiveStaticBodies(true);
    }
  }

  public updateRemotePlayer(
    uid: string,
    pos: { x: number; y: number; z: number },
    vel?: { x: number; y: number; z: number },
    receivedAt?: number
  ) {
    let body = this.remotePlayerBodies.get(uid);
    if (!body) {
      const bottomSphere = new CANNON.Sphere(0.22);
      const torsoBox = new CANNON.Box(new CANNON.Vec3(0.20, 0.20, 0.12));
      const topSphere = new CANNON.Sphere(0.18);

      body = new CANNON.Body({
        type: CANNON.Body.KINEMATIC,
        mass: 0,
        position: new CANNON.Vec3(pos.x, pos.y, pos.z),
        material: this.playerMaterial,
        collisionFilterGroup: COLLISION_GROUP_DYNAMIC,
        collisionFilterMask: COLLISION_GROUP_STATIC | COLLISION_GROUP_DYNAMIC,
      });
      body.addShape(bottomSphere, new CANNON.Vec3(0, -0.23, 0));
      body.addShape(torsoBox, new CANNON.Vec3(0, 0.08, 0));
      body.addShape(topSphere, new CANNON.Vec3(0, 0.35, 0));

      if (vel) {
        body.velocity.set(vel.x, vel.y, vel.z);
      }
      this.world.addBody(body);
      this.remotePlayerBodies.set(uid, body);
      if (receivedAt !== undefined) {
        this.remotePlayerReceivedAt.set(uid, receivedAt);
      }
    } else {
      if (vel) {
        body.velocity.set(vel.x, vel.y, vel.z);
      } else {
        const vx = (pos.x - body.position.x) * 20;
        const vy = (pos.y - body.position.y) * 20;
        const vz = (pos.z - body.position.z) * 20;
        body.velocity.set(vx, vy, vz);
      }
      const prevAt = this.remotePlayerReceivedAt.get(uid) || 0;
      const dx = pos.x - body.position.x;
      const dy = pos.y - body.position.y;
      const dz = pos.z - body.position.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      const isFreshPacket = receivedAt === undefined || receivedAt > prevAt;

      if (distSq > 4.0) {
        body.position.set(pos.x, pos.y, pos.z);
      } else if (isFreshPacket) {
        body.position.x = THREE.MathUtils.lerp(body.position.x, pos.x, 0.65);
        body.position.y = THREE.MathUtils.lerp(body.position.y, pos.y, 0.65);
        body.position.z = THREE.MathUtils.lerp(body.position.z, pos.z, 0.65);
      }
      if (receivedAt !== undefined && receivedAt > prevAt) {
        this.remotePlayerReceivedAt.set(uid, receivedAt);
      }
    }
  }

  public removeRemotePlayer(uid: string) {
    const body = this.remotePlayerBodies.get(uid);
    if (body) {
      this.world.removeBody(body);
      this.remotePlayerBodies.delete(uid);
    }
    this.remotePlayerReceivedAt.delete(uid);
  }

  public pruneRemotePlayers(activeUids: string[]) {
    const activeSet = new Set(activeUids);
    for (const [uid, body] of this.remotePlayerBodies.entries()) {
      if (!activeSet.has(uid)) {
        this.world.removeBody(body);
        this.remotePlayerBodies.delete(uid);
        this.remotePlayerReceivedAt.delete(uid);
      }
    }
  }

  public getDynamicStates(): DynamicPhysicsState[] {
    const states: DynamicPhysicsState[] = [];
    for (const [id, state] of this.blockStates.entries()) {
      if (isLocalOnlyBlock(state.block)) continue;
      if (!state.isPinned && state.body.type === CANNON.Body.DYNAMIC) {
        const body = state.body;
        const isSleeping = body.sleepState === CANNON.Body.SLEEPING;
        states.push({
          id,
          x: body.position.x,
          y: body.position.y,
          z: body.position.z,
          qx: body.quaternion.x,
          qy: body.quaternion.y,
          qz: body.quaternion.z,
          qw: body.quaternion.w,
          vx: body.velocity.x,
          vy: body.velocity.y,
          vz: body.velocity.z,
          avx: body.angularVelocity.x,
          avy: body.angularVelocity.y,
          avz: body.angularVelocity.z,
          sleeping: isSleeping
        });
      }
    }
    return states;
  }

  public setIsHost(isHost: boolean) {
    if (this.isHost === isHost) return;
    this.isHost = isHost;

    for (const [, state] of this.blockStates.entries()) {
      if (!state.isPinned) {
        const body = state.body;
        if (isHost) {
          if (body.type !== CANNON.Body.DYNAMIC || body.mass <= 0) {
            const rawScale = state.block.scale || [1, 1, 1];
            const volume = Math.max(0.1, (rawScale[0] * rawScale[1] * rawScale[2]));
            const mass = Math.min(5.0, Math.max(0.5, volume * 0.12));
            body.type = CANNON.Body.DYNAMIC;
            body.mass = mass;
            body.updateMassProperties();
          }
          body.wakeUp();
        } else {
          body.type = CANNON.Body.KINEMATIC;
          body.mass = 0;
          body.updateMassProperties();
        }
      }
    }
  }

  public collectLocalPlayerPushImpulses(): Array<{ blockId: string; impulse: { x: number; y: number; z: number } }> {
    const pushes: Array<{ blockId: string; impulse: { x: number; y: number; z: number } }> = [];
    if (this.isHost || !this.playerBody) return pushes;

    const pBody = this.playerBody;
    const now = Date.now();
    const seen = new Set<string>();
    const useVx = this.hasMoveInput ? this.intendedVx : pBody.velocity.x;
    const useVz = this.hasMoveInput ? this.intendedVz : pBody.velocity.z;

    for (let i = 0; i < this.world.contacts.length; i++) {
      const c = this.world.contacts[i];
      let other: CANNON.Body | null = null;
      if (c.bi === pBody) other = c.bj;
      else if (c.bj === pBody) other = c.bi;
      if (!other || other.collisionResponse === false) continue;

      const blockId = this.cannonBodyToBlockId.get(other.id);
      if (!blockId || seen.has(blockId)) continue;
      const bState = this.blockStates.get(blockId);
      if (!bState || bState.isPinned) continue;
      seen.add(blockId);

      const dx = other.position.x - pBody.position.x;
      const dz = other.position.z - pBody.position.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist < 0.001) continue;

      const dirX = dx / horizDist;
      const dirZ = dz / horizDist;
      const pSpeedAlong = useVx * dirX + useVz * dirZ;
      const actualSpeedAlong = pBody.velocity.x * dirX + pBody.velocity.z * dirZ;
      const bestPlayerSpeed = Math.max(pSpeedAlong, actualSpeedAlong);
      const relSpeedAlong = (useVx - other.velocity.x) * dirX + (useVz - other.velocity.z) * dirZ;

      // Only treat as push if player is moving or pushing horizontally toward the dynamic block
      if (bestPlayerSpeed <= 0.25 && relSpeedAlong <= 0.25) continue;

      this.lastLocalPushTime.set(blockId, now);

      const lastSent = this.lastPushSentTime.get(blockId) || 0;
      if (now - lastSent < 40) continue;
      this.lastPushSentTime.set(blockId, now);

      const closing = Math.max(bestPlayerSpeed, relSpeedAlong, 1.4);
      const rawScale = bState.block?.scale || [1, 1, 1];
      const volume = Math.max(0.1, rawScale[0] * rawScale[1] * rawScale[2]);
      const nominalMass = other.mass > 0 ? other.mass : Math.min(5.0, Math.max(0.5, volume * 0.12));
      const mass = Math.max(0.5, Math.min(5.0, nominalMass));
      const pushMag = Math.min(12.0, Math.max(1.2, mass * closing * 0.65));
      pushes.push({
        blockId,
        impulse: {
          x: Math.round(dirX * pushMag * 1000) / 1000,
          y: Math.round(Math.min(1.0, pushMag * 0.05) * 1000) / 1000,
          z: Math.round(dirZ * pushMag * 1000) / 1000
        }
      });
    }

    return pushes;
  }

  public applyRemotePhysicsSync(states: DynamicPhysicsState[]) {
    const now = Date.now();
    for (const s of states) {
      let state = this.blockStates.get(s.id);
      if (!state) {
        const wrapped = activeSession.wrappedBlocksMap.get(s.id);
        if (wrapped && wrapped._raw) {
          this.addBlockBody(wrapped._raw);
          state = this.blockStates.get(s.id);
        }
      }
      if (!state || state.isPinned) continue;
      const body = state.body;

      if (!this.isHost) {
        const dx = s.x - body.position.x;
        const dy = s.y - body.position.y;
        const dz = s.z - body.position.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        const locallyPushed = (now - (this.lastLocalPushTime.get(s.id) || 0)) < 450;
        const hostStationary = Boolean(s.sleeping) || (s.vx * s.vx + s.vz * s.vz) < 0.04;

        if (distSq > 16.0) {
          // Large desync: snap immediately
          body.position.set(s.x, s.y, s.z);
          _scratchQuatB.set(s.qx, s.qy, s.qz, s.qw);
          if (!isNaN(_scratchQuatB.x) && _scratchQuatB.lengthSq() > 0.0001) {
            _scratchQuatB.normalize();
            body.quaternion.set(_scratchQuatB.x, _scratchQuatB.y, _scratchQuatB.z, _scratchQuatB.w);
          }
          body.velocity.set(s.vx, s.vy, s.vz);
          body.angularVelocity.set(s.avx, s.avy, s.avz);
          if (s.sleeping && !locallyPushed) body.sleep();
          else body.wakeUp();
        } else if (locallyPushed && hostStationary) {
          // Zero stale kinematic velocity so client body doesn't drift while waiting for host impulse response
          body.velocity.set(0, 0, 0);
          body.angularVelocity.set(0, 0, 0);
          body.wakeUp();
        } else if (s.sleeping && !locallyPushed) {
          if (distSq > 0.0025) {
            body.position.x += dx * 0.35;
            body.position.y += dy * 0.35;
            body.position.z += dz * 0.35;
            _scratchQuatA.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
            _scratchQuatB.set(s.qx, s.qy, s.qz, s.qw);
            if (!isNaN(_scratchQuatB.x) && _scratchQuatB.lengthSq() > 0.0001) {
              _scratchQuatB.normalize();
              _scratchQuatA.slerp(_scratchQuatB, 0.35);
              body.quaternion.set(_scratchQuatA.x, _scratchQuatA.y, _scratchQuatA.z, _scratchQuatA.w);
            }
          }
          body.velocity.set(0, 0, 0);
          body.angularVelocity.set(0, 0, 0);
        } else {
          // Moving on Host or actively pushed locally: gently reconcile without fighting local prediction
          body.wakeUp();
          const posAlpha = locallyPushed ? 0.14 : 0.35;
          const velAlpha = locallyPushed ? 0.22 : 0.55;

          body.position.x += dx * posAlpha;
          body.position.y += dy * posAlpha;
          body.position.z += dz * posAlpha;

          _scratchQuatA.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
          _scratchQuatB.set(s.qx, s.qy, s.qz, s.qw);
          if (!isNaN(_scratchQuatB.x) && _scratchQuatB.lengthSq() > 0.0001) {
            _scratchQuatB.normalize();
            _scratchQuatA.slerp(_scratchQuatB, posAlpha);
            body.quaternion.set(_scratchQuatA.x, _scratchQuatA.y, _scratchQuatA.z, _scratchQuatA.w);
          }

          body.velocity.set(
            THREE.MathUtils.lerp(body.velocity.x, s.vx, velAlpha),
            THREE.MathUtils.lerp(body.velocity.y, s.vy, velAlpha),
            THREE.MathUtils.lerp(body.velocity.z, s.vz, velAlpha)
          );
          body.angularVelocity.set(
            THREE.MathUtils.lerp(body.angularVelocity.x, s.avx, velAlpha),
            THREE.MathUtils.lerp(body.angularVelocity.y, s.avy, velAlpha),
            THREE.MathUtils.lerp(body.angularVelocity.z, s.avz, velAlpha)
          );
        }
      }
    }
  }

  public step(delta: number): Map<string, { position: [number, number, number]; rotation: [number, number, number] }> {
    this.currentPhysicsStep++;
    this.syncActiveStaticBodies(false);
    const fixedTimeStep = 1 / 60;
    const maxSubSteps = 2;
    const dt = Math.min(delta, 0.05);

    // Step physics world (Host steps dynamic bodies; Client steps player & kinematic collisions)
    this.world.step(fixedTimeStep, dt, maxSubSteps);

    const transforms = new Map<string, { position: [number, number, number]; rotation: [number, number, number] }>();

    for (const [id, state] of this.blockStates.entries()) {
      if (!state.isPinned && (state.body.type === CANNON.Body.DYNAMIC || state.body.type === CANNON.Body.KINEMATIC)) {
        const body = state.body;
        
        const posX = body.position.x;
        const posY = body.position.y;
        const posZ = body.position.z;

        // Void cleanup for fallen dynamic blocks to save CPU simulation cost
        if (posY < -40 && body.sleepState !== CANNON.Body.SLEEPING) {
          body.velocity.set(0, 0, 0);
          body.angularVelocity.set(0, 0, 0);
          body.sleep();
        }

        // Zero-GC quaternion normalization and Euler conversion with NaN prevention
        _scratchQuatA.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
        if (isNaN(_scratchQuatA.x) || isNaN(_scratchQuatA.y) || isNaN(_scratchQuatA.z) || isNaN(_scratchQuatA.w) || _scratchQuatA.lengthSq() < 0.0001) {
          _scratchQuatA.set(0, 0, 0, 1);
          body.quaternion.set(0, 0, 0, 1);
        } else {
          _scratchQuatA.normalize();
        }
        _scratchEulerA.setFromQuaternion(_scratchQuatA, 'XYZ');

        const rotX = THREE.MathUtils.radToDeg(_scratchEulerA.x);
        const rotY = THREE.MathUtils.radToDeg(_scratchEulerA.y);
        const rotZ = THREE.MathUtils.radToDeg(_scratchEulerA.z);

        transforms.set(id, {
          position: [posX, posY, posZ],
          rotation: [rotX, rotY, rotZ],
        });

        const wrapped = activeSession.wrappedBlocksMap.get(id);
        if (wrapped && wrapped._raw) {
          wrapped._raw.x = unitsToStuds(posX);
          wrapped._raw.y = unitsToStuds(posY);
          wrapped._raw.z = unitsToStuds(posZ);
          wrapped._raw.rotation = [rotX, rotY, rotZ];
        }
      }
    }

    return transforms;
  }

  public setBlockPinned(blockId: string, isPinned: boolean): CANNON.Body | null {
    const wrapped = activeSession.wrappedBlocksMap.get(blockId);
    if (wrapped && wrapped._raw) {
      wrapped._raw.pinned = isPinned;
      wrapped._raw.anchored = isPinned;
      wrapped._raw.pin = isPinned;
    }

    let state = this.blockStates.get(blockId);
    if (!state) {
      // If the block didn't have a body yet (e.g. spawned during runtime or was non-solid), create it now!
      if (wrapped && wrapped._raw) {
        this.addBlockBody(wrapped._raw);
        state = this.blockStates.get(blockId);
      }
    }
    if (!state) return null;

    if (wrapped) {
      wrapped._physicsBody = state.body;
    }

    state.isPinned = isPinned;
    state.lastPropPinned = isPinned;
    if (state.block) {
      state.block.pinned = isPinned;
      (state.block as any).anchored = isPinned;
      (state.block as any).pin = isPinned;
    }
    if (isPinned) {
      state.body.type = CANNON.Body.STATIC;
      state.body.mass = 0;
      state.body.velocity.set(0, 0, 0);
      state.body.angularVelocity.set(0, 0, 0);
      state.body.collisionFilterGroup = COLLISION_GROUP_STATIC;
      state.body.collisionFilterMask = COLLISION_GROUP_DYNAMIC;
      state.body.updateMassProperties();
      this.staticBlockIds.add(blockId);
      this.registerStaticSpatial(state);
      if (state.inWorld) {
        this.activeStaticIds.add(blockId);
      }
      this.syncActiveStaticBodies(true);
    } else if (this.isHost) {
      this.staticBlockIds.delete(blockId);
      this.activeStaticIds.delete(blockId);
      this.unregisterStaticSpatial(state);
      state.body.type = CANNON.Body.DYNAMIC;
      state.body.collisionFilterGroup = COLLISION_GROUP_DYNAMIC;
      state.body.collisionFilterMask = COLLISION_GROUP_STATIC | COLLISION_GROUP_DYNAMIC;
      if (state.body.mass <= 0) {
        const rawScale = state.block?.scale || [1, 1, 1];
        const volume = Math.max(0.1, rawScale[0] * rawScale[1] * rawScale[2]);
        state.body.mass = Math.min(5.0, Math.max(0.5, volume * 0.12));
      }
      state.body.updateMassProperties();
      if (!state.inWorld) {
        this.world.addBody(state.body);
        state.inWorld = true;
      }
      state.body.wakeUp();
      this.syncActiveStaticBodies(true);
    } else {
      this.staticBlockIds.delete(blockId);
      this.activeStaticIds.delete(blockId);
      this.unregisterStaticSpatial(state);
      state.body.type = CANNON.Body.KINEMATIC;
      state.body.mass = 0;
      state.body.updateMassProperties();
      if (!state.inWorld) {
        this.world.addBody(state.body);
        state.inWorld = true;
      }
    }
    return state.body;
  }

  public setBlockSolid(blockId: string, isSolid: boolean) {
    let state = this.blockStates.get(blockId);
    if (!state) {
      const wrapped = activeSession.wrappedBlocksMap.get(blockId);
      if (wrapped && wrapped._raw) {
        wrapped._raw.solid = isSolid;
        this.addBlockBody(wrapped._raw);
        state = this.blockStates.get(blockId);
      }
    }
    if (!state) return;
    state.isSolid = isSolid;
    state.body.collisionResponse = isSolid;
  }

  public setBlockSize(blockId: string, scale: [number, number, number]) {
    let state = this.blockStates.get(blockId);
    if (!state) {
      const wrapped = activeSession.wrappedBlocksMap.get(blockId);
      if (wrapped && wrapped._raw) {
        wrapped._raw.scale = scale;
        this.addBlockBody(wrapped._raw);
        state = this.blockStates.get(blockId);
      }
    }
    if (!state) return;
    if (state.block) {
      state.block.scale = scale;
    }
    const sx = Math.max(0.05, studsToUnits(scale[0] || 1));
    const sy = Math.max(0.05, studsToUnits(scale[1] || 1));
    const sz = Math.max(0.05, studsToUnits(scale[2] || 1));
    const hx = Math.max(0.04, sx / 2);
    const hy = Math.max(0.04, sy / 2);
    const hz = Math.max(0.04, sz / 2);

    const shape = state.body.shapes[0];
    if (shape instanceof CANNON.Box) {
      shape.halfExtents.set(hx, hy, hz);
      shape.updateConvexPolyhedronRepresentation();
      shape.updateBoundingSphereRadius();
      state.body.updateBoundingRadius();
    } else if (shape instanceof CANNON.Sphere) {
      shape.radius = Math.max(sx, sy, sz) / 2;
      shape.updateBoundingSphereRadius();
      state.body.updateBoundingRadius();
    } else {
      // Re-create specialized shapes (cylinder, ramp, wedge_corner, stair)
      while (state.body.shapes.length > 0) {
        state.body.removeShape(state.body.shapes[0]);
      }
      const blockShape = state.block.shape;
      if (blockShape === 'cylinder' || blockShape === 'cone' || blockShape === 'truncated_cone') {
        const cylShape = new CANNON.Cylinder(Math.max(0.05, sx / 2), Math.max(0.05, sx / 2), Math.max(0.05, sy), 16);
        const qShape = new CANNON.Quaternion();
        qShape.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
        state.body.addShape(cylShape, new CANNON.Vec3(0, 0, 0), qShape);
      } else if (blockShape === 'ramp') {
        const vertices = [
          new CANNON.Vec3(-hx, -hy, -hz),
          new CANNON.Vec3( hx, -hy, -hz),
          new CANNON.Vec3( hx,  hy, -hz),
          new CANNON.Vec3(-hx,  hy, -hz),
          new CANNON.Vec3(-hx, -hy,  hz),
          new CANNON.Vec3( hx, -hy,  hz),
        ];
        const faces = [
          [0, 1, 5, 4],
          [0, 3, 2, 1],
          [4, 5, 2, 3],
          [0, 4, 3],
          [1, 2, 5],
        ];
        const rampPoly = new CANNON.ConvexPolyhedron({ vertices, faces });
        rampPoly.computeNormals();
        rampPoly.computeEdges();
        rampPoly.updateBoundingSphereRadius();
        state.body.addShape(rampPoly);
      } else if (blockShape === 'wedge_corner') {
        const vertices = [
          new CANNON.Vec3(-hx, -hy, -hz),
          new CANNON.Vec3( hx, -hy, -hz),
          new CANNON.Vec3( hx, -hy,  hz),
          new CANNON.Vec3(-hx, -hy,  hz),
          new CANNON.Vec3( hx,  hy, -hz),
        ];
        const faces = [
          [0, 1, 2, 3],
          [0, 4, 1],
          [1, 4, 2],
          [3, 2, 4],
          [0, 3, 4],
        ];
        const cornerPoly = new CANNON.ConvexPolyhedron({ vertices, faces });
        cornerPoly.computeNormals();
        cornerPoly.computeEdges();
        cornerPoly.updateBoundingSphereRadius();
        state.body.addShape(cornerPoly);
      } else if (blockShape === 'stair') {
        const step1 = new CANNON.Box(new CANNON.Vec3(hx, Math.max(0.02, sy / 6), Math.max(0.02, sz / 6)));
        const step2 = new CANNON.Box(new CANNON.Vec3(hx, Math.max(0.02, 2 * sy / 6), Math.max(0.02, sz / 6)));
        const step3 = new CANNON.Box(new CANNON.Vec3(hx, Math.max(0.02, 3 * sy / 6), Math.max(0.02, sz / 6)));
        state.body.addShape(step1, new CANNON.Vec3(0, -sy / 2 + sy / 6, sz / 2 - sz / 6));
        state.body.addShape(step2, new CANNON.Vec3(0, -sy / 2 + 2 * sy / 6, 0));
        state.body.addShape(step3, new CANNON.Vec3(0, 0, -sz / 2 + sz / 6));
      } else {
        state.body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
      }
      state.body.updateBoundingRadius();
    }
    if (state.isPinned) {
      this.registerStaticSpatial(state);
      this.syncActiveStaticBodies(true);
    }
  }

  public applyImpulse(
    blockId: string,
    impulse: { x: number; y: number; z: number },
    angularImpulse?: { x: number; y: number; z: number },
    fromRemoteClient: boolean = false
  ) {
    if (!this.isHost) return;
    let body = this.bodies.get(blockId);
    if (!body) {
      body = this.setBlockPinned(blockId, false) || undefined;
    } else if (body.type !== CANNON.Body.DYNAMIC) {
      if (fromRemoteClient) return;
      body = this.setBlockPinned(blockId, false) || body;
    }
    if (body && body.type === CANNON.Body.DYNAMIC) {
      let ix = Number(impulse?.x) || 0;
      let iy = Number(impulse?.y) || 0;
      let iz = Number(impulse?.z) || 0;
      if (fromRemoteClient) {
        const mag = Math.hypot(ix, iy, iz);
        if (!isFinite(mag) || mag <= 0.0001) return;
        const maxMag = 20;
        if (mag > maxMag) {
          const s = maxMag / mag;
          ix *= s;
          iy *= s;
          iz *= s;
        }
      }
      body.wakeUp();
      body.applyImpulse(new CANNON.Vec3(ix, iy, iz));
      if (angularImpulse) {
        body.angularVelocity.x += angularImpulse.x;
        body.angularVelocity.y += angularImpulse.y;
        body.angularVelocity.z += angularImpulse.z;
      }
    }
  }

  public cleanup() {
    for (const [id, body] of this.bodies.entries()) {
      const st = this.blockStates.get(id);
      if (!st || st.inWorld) {
        this.world.removeBody(body);
      }
    }
    if (this.playerBody) {
      this.world.removeBody(this.playerBody);
      this.playerBody = null;
    }
    for (const body of this.remotePlayerBodies.values()) {
      this.world.removeBody(body);
    }
    this.remotePlayerBodies.clear();
    this.remotePlayerReceivedAt.clear();
    this.bodies.clear();
    this.cannonBodyToBlockId.clear();
    this.blockStates.clear();
    this.staticGrid.clear();
    this.staticBlockIds.clear();
    this.largeStaticIds.clear();
    this.activeStaticIds.clear();
    this.streamingActive = false;
    this.deferWorldAddDuringInit = false;
    this.lastStreamStep = -999;
    this.lastStreamPlayerX = NaN;
    this.lastStreamPlayerY = NaN;
    this.lastStreamPlayerZ = NaN;
    this.remoteSyncTargets.clear();
    this.lastLocalPushTime.clear();
    this.lastPushSentTime.clear();
    this.isInitialized = false;
  }
}

