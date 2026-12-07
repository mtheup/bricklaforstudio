import { useRef, useState, useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { Character } from './Character';
import { Block, Game, DEFAULT_GUEST_AVATAR } from '../src/types';
import { studsToUnits, unitsToStuds, STUD_TO_UNITS } from './constants';
import { dispatchEntityTouched, dispatchFrameUpdate, activeSession } from '../src/api/GameApiBridge';
import { notifyLocalHealth, isLocalForceFielded, isLocalForceFieldVisible } from '../src/api/extendedApi';
import { playerStateStore } from '../src/runtime/playerStateStore';
import { mobileTouchState } from './mobileTouchState';

const KEYS = {
  w: false,
  a: false,
  s: false,
  d: false,
  space: false,
};

// Module-level pre-allocated scratch objects to eliminate per-frame GC allocations
const _camDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _inputVec = new THREE.Vector3();
const _touchBlockPos = new THREE.Vector3();
const _touchBlockRot = new THREE.Quaternion();
const _touchInvRot = new THREE.Quaternion();
const _touchLocalPos = new THREE.Vector3();
const _touchEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _scratchLiveBlocksMap = new Map<string, Block>();
const _scratchRawById = new Map<string, Block>();
const _scratchChildrenByParent = new Map<string, Block[]>();
const _scratchTouchOwners = new Set<string>();
const _scratchDispatchedTouchIds = new Set<string>();
const _triggerCandidatesCache = {
  lastSource: null as any,
  lastWrappedCount: -1,
  lastTouchVersion: -1,
  lastRebuiltAt: 0,
  candidates: [] as Block[],
  candidateIds: new Set<string>(),
};
const _camFollowTarget = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const _camDeltaMove = new THREE.Vector3();
const _camIdealOffset = new THREE.Vector3();
const _camRayOrigin = new THREE.Vector3();
const _camRayDir = new THREE.Vector3();
const _worldToScreenVec = new THREE.Vector3();

export function PlayerController({ 
  game, 
  profile,
  health,
  setHealth,
  onTrigger,
  onBlockUpdate,
  walkSpeedRef,
  shiftLock,
  onPositionUpdate,
  disabled = false,
  inputLocked = false,
  equippedTool = null
}: { 
  game: Game; 
  profile: any;
  health: number;
  setHealth: React.Dispatch<React.SetStateAction<number>>;
  onTrigger?: (type: string, message: string, blockName?: string) => void;
  onBlockUpdate?: (action: 'add' | 'update' | 'delete', b: Block) => void;
  walkSpeedRef?: React.MutableRefObject<number>;
  shiftLock?: boolean;
  onPositionUpdate?: (pos: { x: number; y: number; z: number; rotY: number; anim: 'idle' | 'walk' | 'jump' | 'sit'; vx?: number; vy?: number; vz?: number }) => void;
  disabled?: boolean;
  inputLocked?: boolean;
  equippedTool?: Block | null;
}) {
  const group = useRef<THREE.Group>(null);
  const velocity = useRef(new THREE.Vector3(0, 0, 0));
  const { camera, gl } = useThree();
  const [isGrounded, setIsGrounded] = useState(false);
  
  // Powerup walkspeed state ref
  const localWalkSpeed = useRef(16);
  const walkSpeed = walkSpeedRef || localWalkSpeed;
  const activeSpeedBoost = useRef<number | null>(null);
  const speedBoostPreSpeedRef = useRef<number | null>(null);
  const isRespawningRef = useRef(false);

  // Touch trigger cooldowns (to avoid firing scripts 60 times a second)
  const triggerCooldowns = useRef<{ [blockId: string]: number }>({});

  // Character dimensions
  const charHeight = 1.0; // approx 1 unit tall (= 5 studs)
  const charRadius = 0.22; // approx 0.22 units radius

  const hasSpawned = useRef(false);
  const previousPosition = useRef<THREE.Vector3 | null>(null);
  const animationRef = useRef<'idle' | 'walk' | 'jump' | 'sit'>('idle');
  const wasGroundedRef = useRef(false);
  const prevVelYRef = useRef(0);

  // Shift Lock camera control refs
  const shiftLockYaw = useRef(0);
  const shiftLockPitch = useRef(0.2);
  const shiftLockDistance = useRef(14);
  const wasShiftLockActive = useRef(false);

  useEffect(() => {
    return () => {
      if (activeSpeedBoost.current) {
        clearTimeout(activeSpeedBoost.current);
        activeSpeedBoost.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const isTyping = () => {
      const activeEl = document.activeElement;
      if (!activeEl) return false;
      const tag = activeEl.tagName.toUpperCase();
      return tag === 'INPUT' || tag === 'TEXTAREA' || activeEl.hasAttribute('contenteditable');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTyping()) {
        KEYS.w = false;
        KEYS.a = false;
        KEYS.s = false;
        KEYS.d = false;
        KEYS.space = false;
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'w') KEYS.w = true;
      if (key === 'a') KEYS.a = true;
      if (key === 's') KEYS.s = true;
      if (key === 'd') KEYS.d = true;
      if (key === ' ') KEYS.space = true;
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (isTyping()) {
        KEYS.w = false;
        KEYS.a = false;
        KEYS.s = false;
        KEYS.d = false;
        KEYS.space = false;
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'w') KEYS.w = false;
      if (key === 'a') KEYS.a = false;
      if (key === 's') KEYS.s = false;
      if (key === 'd') KEYS.d = false;
      if (key === ' ') KEYS.space = false;
    };

    const clearAllKeys = () => {
      KEYS.w = false;
      KEYS.a = false;
      KEYS.s = false;
      KEYS.d = false;
      KEYS.space = false;
      mobileTouchState.moveX = 0;
      mobileTouchState.moveY = 0;
      mobileTouchState.jump = false;
    };

    const handleFocusIn = () => {
      if (isTyping()) {
        clearAllKeys();
      }
    };

    const handleBlur = () => {
      clearAllKeys();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearAllKeys();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Compute safe spawn position above spawn block or baseplate
  const computeSpawnPosition = (): THREE.Vector3 => {
    if (game.mapData) {
      let requestedSpawn = activeSession.pendingSpawnName || '';
      if (!requestedSpawn && typeof window !== 'undefined') {
        try {
          requestedSpawn = new URLSearchParams(window.location.search).get('spawn') || '';
        } catch {}
      }
      let spawnBlock: Block | undefined;
      if (requestedSpawn) {
        const lowerSpawn = requestedSpawn.trim().toLowerCase();
        spawnBlock =
          game.mapData.find(b => b.shape === 'spawn' && (b.name || '').trim().toLowerCase() === lowerSpawn) ||
          game.mapData.find(b => (b.name || '').trim().toLowerCase() === lowerSpawn);
      }
      if (!spawnBlock) {
        spawnBlock = game.mapData.find(b => b.shape === 'spawn');
      }
      if (spawnBlock) {
        const bScale = spawnBlock.scale || [4, 1, 4];
        const scaleFactor = activeSession.localPlayerScale || 1.0;
        const topY = studsToUnits(spawnBlock.y) + (studsToUnits(bScale[1]) / 2);
        return new THREE.Vector3(
          studsToUnits(spawnBlock.x), 
          topY + (charHeight * scaleFactor) / 2 + 0.1,
          studsToUnits(spawnBlock.z)
        );
      }
    }
    const scaleFactor = activeSession.localPlayerScale || 1.0;
    return new THREE.Vector3(0, (charHeight * scaleFactor) / 2 + 0.2, 0);
  };

  // Dynamic avatar state for real-time script modifications
  const [dynamicAvatar, setDynamicAvatar] = useState<any>(() => profile?.avatar || DEFAULT_GUEST_AVATAR);
  const [playerScale, setPlayerScale] = useState<number>(() => activeSession.localPlayerScale || 1.0);
  const prePhysicsSteppedRef = useRef<boolean>(false);
  const jumpRequestedThisFrameRef = useRef<boolean>(false);
  const lastServerInputSentAtRef = useRef<number>(0);
  const lastServerMoveZeroRef = useRef<boolean>(true);

  useEffect(() => {
    if (profile?.avatar) {
      setDynamicAvatar(profile.avatar);
      activeSession.localPlayerAvatar = { ...profile.avatar };
    }
  }, [profile?.avatar]);

  useEffect(() => {
    if (!shiftLock) return;

    if (group.current) {
      const activeScale = playerScale || activeSession.localPlayerScale || 1.0;
      const headY = group.current.position.y + 1.2 * activeScale;
      const dx = camera.position.x - group.current.position.x;
      const dy = camera.position.y - headY;
      const dz = camera.position.z - group.current.position.z;
      const dist = Math.max(3, Math.min(45, Math.sqrt(dx * dx + dy * dy + dz * dz)));
      shiftLockDistance.current = dist;
      shiftLockYaw.current = Math.atan2(dx, dz);
      shiftLockPitch.current = Math.asin(Math.max(-0.92, Math.min(0.92, dy / dist)));
    }

    const handleMouseMove = (e: MouseEvent) => {
      if (!document.pointerLockElement) return;
      const SENSITIVITY = 0.0024;
      shiftLockYaw.current -= e.movementX * SENSITIVITY;
      const minPitch = -Math.PI / 2.3;
      const maxPitch = Math.PI / 2.3;
      shiftLockPitch.current = Math.max(minPitch, Math.min(maxPitch, shiftLockPitch.current - e.movementY * SENSITIVITY));
    };

    const handleWheel = (e: WheelEvent) => {
      if (!document.pointerLockElement) return;
      const zoomDelta = e.deltaY * 0.005 * shiftLockDistance.current;
      shiftLockDistance.current = Math.max(2.5, Math.min(45, shiftLockDistance.current + zoomDelta));
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('wheel', handleWheel, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('wheel', handleWheel);
    };
  }, [shiftLock, camera, playerScale]);

  useEffect(() => {
    if (!activeSession.onAvatarChangeCallbacks) {
      activeSession.onAvatarChangeCallbacks = [];
    }
    const handleAvatarChange = (newAv: any) => {
      if (newAv) {
        setDynamicAvatar((prev: any) => ({ ...prev, ...newAv }));
      }
      setPlayerScale(activeSession.localPlayerScale || 1.0);
    };
    activeSession.onAvatarChangeCallbacks.push(handleAvatarChange);

    activeSession.teleportPlayerCallback = (posInStuds) => {
      const unitsX = studsToUnits(posInStuds.x);
      const unitsY = studsToUnits(posInStuds.y);
      const unitsZ = studsToUnits(posInStuds.z);
      const posVec = new THREE.Vector3(unitsX, unitsY, unitsZ);
      
      if (group.current) {
        group.current.position.copy(posVec);
      }
      if (previousPosition.current) {
        previousPosition.current.copy(posVec);
      }
      velocity.current.set(0, 0, 0);

      if (activeSession.physicsEngine) {
        activeSession.physicsEngine.teleportPlayer(posVec);
      }

      if (onPositionUpdate) {
        onPositionUpdate({
          x: unitsX,
          y: unitsY,
          z: unitsZ,
          rotY: group.current?.rotation.y || 0,
          anim: 'idle',
          vx: 0,
          vy: 0,
          vz: 0,
          isTeleport: true
        } as any);
      }
    };

    activeSession.respawnPlayerCallback = () => {
      respawnAtSpawn();
    };

    return () => {
      const idx = activeSession.onAvatarChangeCallbacks?.indexOf(handleAvatarChange);
      if (idx !== undefined && idx !== -1) {
        activeSession.onAvatarChangeCallbacks?.splice(idx, 1);
      }
      activeSession.teleportPlayerCallback = undefined;
      activeSession.respawnPlayerCallback = undefined;
    };
  }, []);

  // Spatial respawn helper with checkpoint support
  const respawnAtSpawn = () => {
    const cpNum = activeSession.localPlayerCheckpoint || 0;
    const scaleFactor = activeSession.localPlayerScale || 1.0;
    const halfH = (charHeight * scaleFactor) / 2;
    let spawnPoint: THREE.Vector3 | null = null;

    if (activeSession.lastCheckpointEntity && !activeSession.lastCheckpointEntity._isDestroyed) {
      const cpPos = activeSession.lastCheckpointEntity.position || activeSession.lastCheckpointEntity._raw;
      if (cpPos) {
        spawnPoint = new THREE.Vector3(
          studsToUnits(cpPos.x),
          studsToUnits(cpPos.y) + halfH + 0.1,
          studsToUnits(cpPos.z)
        );
      }
    } else if (cpNum > 0 && activeSession.checkpointsMap?.has(cpNum)) {
      const cpPos = activeSession.checkpointsMap.get(cpNum)!;
      spawnPoint = new THREE.Vector3(
        studsToUnits(cpPos.x),
        studsToUnits(cpPos.y) + halfH + 0.1,
        studsToUnits(cpPos.z)
      );
    } else {
      const spawnTagged = activeSession.activeWrappedBlocks?.find(
        b => !b._isDestroyed && typeof b.hasTag === 'function' && b.hasTag('spawn')
      );
      if (spawnTagged) {
        const sp = spawnTagged.position;
        spawnPoint = new THREE.Vector3(
          studsToUnits(sp.x),
          studsToUnits(sp.y) + halfH + 0.1,
          studsToUnits(sp.z)
        );
      } else {
        spawnPoint = computeSpawnPosition();
      }
    }

    if (group.current) {
      group.current.position.copy(spawnPoint);
    }
    if (previousPosition.current) {
      previousPosition.current.copy(spawnPoint);
    } else {
      previousPosition.current = spawnPoint.clone();
    }
    velocity.current.set(0, 0, 0);
    const fullHealth = activeSession.localPlayerMaxHealth ?? 100;

    if (activeSession.physicsEngine) {
      activeSession.physicsEngine.teleportPlayer(spawnPoint);
    }

    if (activeSession.isHostAuthority !== false) {
      const hostUid = activeSession.p2pManager?.getMyUid?.() || 'local_host';
      if (!playerStateStore.getState(hostUid)) {
        playerStateStore.ensurePlayer(hostUid, {
          leaderstats: { ...(activeSession.leaderstats || {}) },
          teamName: activeSession.localPlayerTeam?.name ?? null,
          teamColor: activeSession.localPlayerTeam?.color,
          health: fullHealth,
          maxHealth: fullHealth,
          walkSpeed: walkSpeed.current,
          scale: activeSession.localPlayerScale ?? 1
        });
      }
      playerStateStore.setHealth(hostUid, fullHealth);
      activeSession.p2pManager?.expectTeleport?.(hostUid, spawnPoint, 1000);
    } else {
      activeSession.sendClientCommand?.('PLAYER_RESPAWNED', {
        x: spawnPoint.x,
        y: spawnPoint.y,
        z: spawnPoint.z
      });
    }

    if (onPositionUpdate) {
      onPositionUpdate({
        x: spawnPoint.x,
        y: spawnPoint.y,
        z: spawnPoint.z,
        rotY: group.current?.rotation.y || 0,
        anim: 'idle',
        vx: 0,
        vy: 0,
        vz: 0,
        isTeleport: true
      } as any);
    }
  };

  useEffect(() => {
    if (hasSpawned.current) return;
    if (
      activeSession.isMultiplayerPlay &&
      !activeSession.pendingTeleport &&
      (!game?.mapData || game.mapData.length === 0) &&
      !game?.baseplate?.visible
    ) {
      return;
    }

    let spawnPoint: THREE.Vector3;
    if (activeSession.pendingTeleport) {
      const pt = activeSession.pendingTeleport;
      spawnPoint = new THREE.Vector3(studsToUnits(pt.x), studsToUnits(pt.y), studsToUnits(pt.z));
      activeSession.pendingTeleport = null;
    } else {
      spawnPoint = computeSpawnPosition();
    }

    velocity.current.set(0, 0, 0);
    if (group.current) {
      group.current.position.copy(spawnPoint);
      previousPosition.current = spawnPoint.clone();
      hasSpawned.current = true;
    }
    if (activeSession.physicsEngine) {
      activeSession.physicsEngine.teleportPlayer(spawnPoint);
    }
  }, [game, game?.mapData?.length]);

  const [isDead, setIsDead] = useState(false);
  const [hasForceField, setHasForceField] = useState<boolean>(() => isLocalForceFieldVisible());
  const prevForceFieldRef = useRef<boolean>(hasForceField);

  useEffect(() => {
    if (health <= 0) {
      if (!isRespawningRef.current) {
        isRespawningRef.current = true;
        respawnAtSpawn();
        setIsDead(false);
      }
      if (activeSession.isHostAuthority === false) {
        const retryTimer = window.setInterval(() => {
          if (activeSession.isHostAuthority !== false) return;
          const pos = group.current?.position;
          activeSession.sendClientCommand?.('PLAYER_RESPAWNED', {
            x: pos?.x ?? 0,
            y: pos?.y ?? 0.7,
            z: pos?.z ?? 0
          });
        }, 750);
        return () => window.clearInterval(retryTimer);
      }
    } else {
      isRespawningRef.current = false;
    }
  }, [health]);

  // Camera helpers for scripts: Input:getMouseHit() / Mouse.hit (camera ray) and billboardGui (world -> screen)
  useEffect(() => {
    activeSession.getCameraRay = (clientX, clientY) => {
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const locked = Boolean(activeSession.cursorState?.locked || document.pointerLockElement);
      const nx = locked ? 0 : ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = locked ? 0 : -(((clientY - rect.top) / rect.height) * 2 - 1);
      _camRayOrigin.setFromMatrixPosition(camera.matrixWorld);
      _camRayDir.set(nx, ny, 0.5).unproject(camera).sub(_camRayOrigin).normalize();
      return {
        origin: { x: _camRayOrigin.x / STUD_TO_UNITS, y: _camRayOrigin.y / STUD_TO_UNITS, z: _camRayOrigin.z / STUD_TO_UNITS },
        direction: { x: _camRayDir.x, y: _camRayDir.y, z: _camRayDir.z }
      };
    };
    activeSession.worldToScreen = (x, y, z) => {
      const rect = gl.domElement.getBoundingClientRect();
      _worldToScreenVec.set(x * STUD_TO_UNITS, y * STUD_TO_UNITS, z * STUD_TO_UNITS).project(camera);
      return {
        x: (_worldToScreenVec.x * 0.5 + 0.5) * rect.width,
        y: (-_worldToScreenVec.y * 0.5 + 0.5) * rect.height,
        visible: _worldToScreenVec.z > -1 && _worldToScreenVec.z < 1
      };
    };
    return () => {
      activeSession.getCameraRay = undefined;
      activeSession.worldToScreen = undefined;
    };
  }, [camera, gl]);

  useEffect(() => {
    activeSession.localPlayerHealth = health;
    notifyLocalHealth(health);
    activeSession.localPlayerState = {
      getHealth: () => activeSession.localPlayerHealth ?? health,
      setHealth: (h) => {
        activeSession.localPlayerHealth = h;
        setHealth(h);
      },
      getWalkSpeed: () => walkSpeed.current,
      setWalkSpeed: (s) => { walkSpeed.current = s; },
      getPosition: () => {
        if (group.current) {
          return {
            x: group.current.position.x / STUD_TO_UNITS,
            y: group.current.position.y / STUD_TO_UNITS,
            z: group.current.position.z / STUD_TO_UNITS,
          };
        }
        return { x: 0, y: 0, z: 0 };
      }
    };
    return () => {
      activeSession.localPlayerState = undefined;
    };
  }, [health, setHealth]);

  const applyPrePhysicsMovementRef = useRef<(dt: number) => void>(() => {});
  applyPrePhysicsMovementRef.current = (dt: number) => {
    if (!group.current) return;
    const activeEl = document.activeElement;
    const isUserTyping = activeEl && (
      activeEl.tagName.toUpperCase() === 'INPUT' ||
      activeEl.tagName.toUpperCase() === 'TEXTAREA' ||
      activeEl.hasAttribute('contenteditable')
    );

    if (isUserTyping || disabled || inputLocked) {
      KEYS.w = false;
      KEYS.a = false;
      KEYS.s = false;
      KEYS.d = false;
      KEYS.space = false;
    }

    if (disabled) {
      velocity.current.x = 0;
      velocity.current.z = 0;
      animationRef.current = 'idle';
      jumpRequestedThisFrameRef.current = false;
      return;
    }

    const speed = (walkSpeed.current / 16) * 5.0;
    const activeScale = playerScale || activeSession.localPlayerScale || 1.0;

    if (shiftLock && Boolean(document.pointerLockElement)) {
      _camDir.set(-Math.sin(shiftLockYaw.current), 0, -Math.cos(shiftLockYaw.current)).normalize();
    } else {
      camera.getWorldDirection(_camDir);
      _camDir.y = 0;
      _camDir.normalize();
    }
    _camRight.crossVectors(_camDir, _upVec).normalize();

    _inputVec.set(0, 0, 0);
    if (!isDead && !isUserTyping && !inputLocked) {
      if (KEYS.w) _inputVec.add(_camDir);
      if (KEYS.s) _inputVec.sub(_camDir);
      if (KEYS.a) _inputVec.sub(_camRight);
      if (KEYS.d) _inputVec.add(_camRight);

      if (Math.abs(mobileTouchState.moveY) > 0.001) {
        _inputVec.addScaledVector(_camDir, mobileTouchState.moveY);
      }
      if (Math.abs(mobileTouchState.moveX) > 0.001) {
        _inputVec.addScaledVector(_camRight, mobileTouchState.moveX);
      }

      if (_inputVec.lengthSq() > 1) {
        _inputVec.normalize();
      }
    }

    if (shiftLock) {
      const targetAngle = Math.atan2(_camDir.x, _camDir.z);
      const currentRotation = group.current.rotation.y;
      let diff = targetAngle - currentRotation;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      group.current.rotation.y += THREE.MathUtils.damp(0, diff, 28, dt);
    } else if (_inputVec.lengthSq() > 0.01) {
      const targetAngle = Math.atan2(_inputVec.x, _inputVec.z);
      const currentRotation = group.current.rotation.y;
      let diff = targetAngle - currentRotation;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      group.current.rotation.y += THREE.MathUtils.damp(0, diff, 14, dt);
    }

    const physics = activeSession.physicsEngine;
    const targetVx = _inputVec.x * speed;
    const targetVz = _inputVec.z * speed;
    const jp = activeSession.localPlayerJumpPower ?? 50;
    const jumpSpeed = (jp / 50) * 8.5;

    if (physics && physics.playerBody) {
      const liveGroundInfo = physics.checkPlayerGrounded(activeScale);
      const jumpRequested = (KEYS.space || mobileTouchState.jump) && liveGroundInfo.isGrounded && !isDead;
      jumpRequestedThisFrameRef.current = jumpRequested;
      physics.applyPlayerMovement(
        targetVx,
        targetVz,
        speed,
        _inputVec,
        jumpRequested,
        jumpSpeed,
        dt,
        activeScale
      );
      prePhysicsSteppedRef.current = true;
    } else {
      jumpRequestedThisFrameRef.current = false;
      prePhysicsSteppedRef.current = false;
    }
  };

  useEffect(() => {
    const tick = (dt: number) => applyPrePhysicsMovementRef.current(dt);
    activeSession.prePhysicsPlayerTick = tick;
    return () => {
      if (activeSession.prePhysicsPlayerTick === tick) {
        activeSession.prePhysicsPlayerTick = undefined;
      }
    };
  }, []);

  useFrame((state, delta) => {
    if (!group.current) return;
    if (activeSession.pendingTeleport) {
      const pt = activeSession.pendingTeleport;
      activeSession.pendingTeleport = null;
      const tpVec = new THREE.Vector3(studsToUnits(pt.x), studsToUnits(pt.y), studsToUnits(pt.z));
      group.current.position.copy(tpVec);
      previousPosition.current = tpVec.clone();
      hasSpawned.current = true;
      if (activeSession.physicsEngine) {
        activeSession.physicsEngine.teleportPlayer(tpVec);
      }
    }
    const dt = Math.min(Math.max(0, delta), 0.1);
    try {
      dispatchFrameUpdate(dt);
    } catch (err) {
      console.error('[PlayerController:dispatchFrameUpdate]', err);
    }

    if (!prePhysicsSteppedRef.current) {
      try {
        applyPrePhysicsMovementRef.current(dt);
      } catch (err) {
        console.error('[PlayerController:prePhysics]', err);
      }
    }
    prePhysicsSteppedRef.current = false;

    if (disabled) {
      return;
    }

    const activeScale = playerScale || activeSession.localPlayerScale || 1.0;
    const scaledCharHeight = charHeight * activeScale;
    const scaledCharRadius = charRadius * activeScale;

    const speed = (walkSpeed.current / 16) * 5.0;
    const targetVx = _inputVec.x * speed;
    const targetVz = _inputVec.z * speed;
    const jumpRequested = jumpRequestedThisFrameRef.current;

    // Sync group transform from freshly stepped Cannon.js physics body
    const physics = activeSession.physicsEngine;
    let groundedNow = isGrounded;
    if (physics && physics.playerBody) {
      const pBody = physics.playerBody;
      group.current.position.set(pBody.position.x, pBody.position.y, pBody.position.z);
      velocity.current.set(pBody.velocity.x, pBody.velocity.y, pBody.velocity.z);

      const groundInfo = physics.checkPlayerGrounded(activeScale);
      groundedNow = groundInfo.isGrounded;
      if (groundInfo.isGrounded !== isGrounded) {
        setIsGrounded(groundInfo.isGrounded);
      }

      wasGroundedRef.current = groundInfo.isGrounded;
      prevVelYRef.current = pBody.velocity.y;
    } else {
      // Fallback movement before physics initializes
      group.current.position.x += targetVx * dt;
      group.current.position.z += targetVz * dt;
      group.current.position.y = Math.max(scaledCharHeight / 2, group.current.position.y);
      groundedNow = true;
      if (!isGrounded) setIsGrounded(true);
    }

    // Void fall check
    if (group.current.position.y <= -15) {
      respawnAtSpawn();
      return;
    }

    // Map Triggers and Actions Check (Optimized: only checks active trigger candidates)
    try {
    const nowTriggerMs = Date.now();
    const baseBlocks = activeSession.getLiveBlocks ? activeSession.getLiveBlocks() : game.mapData;
    const wrappedCount = activeSession.activeWrappedBlocks?.length || 0;
    const touchVersion = activeSession._touchCandidatesVersion || 0;
    
    // Check if block can trigger player interactions (lava, bounce, speed, checkpoint, touch scripts, dynamic blocks)
    const isTriggerCandidate = (b: Block): boolean => {
      if (b.type === 'Script' || b.type === 'Folder' || b.type === 'Image' || b.type === 'Sound' || b.parentId === 'InitialItems' || b.parentId === 'GuiScripts' || b.parentId === 'InitialScripts') return false;
      if (b.action && b.action !== 'none') return true;
      if (b.shape === 'checkpoint' || b.shape === 'spawn' || b.shape === 'lava' || b.shape === 'bounce' || b.shape === 'speed' || b.shape === 'teleport') return true;
      const bName = (b.name || '').toLowerCase();
      if (bName.includes('checkpoint') || bName.includes('cp')) return true;
      if (Array.isArray((b as any).tags) && (b as any).tags.includes('checkpoint')) return true;
      if (b.source || (b as any).hasServerScript) return true;
      if (b.pinned === false || (b as any).pin === false || (b as any).anchored === false) return true;
      return false;
    };

    if (
      baseBlocks !== _triggerCandidatesCache.lastSource ||
      wrappedCount !== _triggerCandidatesCache.lastWrappedCount ||
      touchVersion !== _triggerCandidatesCache.lastTouchVersion ||
      nowTriggerMs - _triggerCandidatesCache.lastRebuiltAt > 600
    ) {
      _triggerCandidatesCache.lastSource = baseBlocks;
      _triggerCandidatesCache.lastWrappedCount = wrappedCount;
      _triggerCandidatesCache.lastTouchVersion = touchVersion;
      _triggerCandidatesCache.lastRebuiltAt = nowTriggerMs;

      _scratchLiveBlocksMap.clear();
      _scratchRawById.clear();
      _scratchChildrenByParent.clear();
      _scratchTouchOwners.clear();

      const indexBlock = (b: Block) => {
        if (!b || !b.id) return;
        _scratchRawById.set(b.id, b);
      };

      if (baseBlocks) {
        for (let i = 0; i < baseBlocks.length; i++) {
          indexBlock(baseBlocks[i]);
        }
      }
      if (activeSession.activeWrappedBlocks) {
        for (let i = 0; i < activeSession.activeWrappedBlocks.length; i++) {
          const wb = activeSession.activeWrappedBlocks[i];
          if (!wb._isDestroyed && wb._raw) {
            indexBlock(wb._raw);
          } else if (wb._isDestroyed) {
            _scratchRawById.delete(wb._id);
          }
        }
      }

      const isContainerExcluded = (b: Block): boolean => {
        let cur: Block | undefined = b;
        let guard = 0;
        while (cur && guard < 12) {
          const pid = cur.parentId;
          if (!pid) return false;
          if (pid === 'InitialItems' || pid === 'GuiScripts' || pid === 'InitialScripts') return true;
          cur = _scratchRawById.get(pid);
          guard++;
        }
        return false;
      };

      for (const b of _scratchRawById.values()) {
        if (b.parentId) {
          let list = _scratchChildrenByParent.get(b.parentId);
          if (!list) {
            list = [];
            _scratchChildrenByParent.set(b.parentId, list);
          }
          list.push(b);
        }

        if (isTriggerCandidate(b)) {
          _scratchLiveBlocksMap.set(b.id, b);
        }

        // Child Script blocks attach touch behavior to their owning Part / Model (skipping Folders & starter containers)
        if (b.type === 'Script' && b.parentId && (b.source || (b as any).hasServerScript) && !isContainerExcluded(b)) {
          let pid: string | undefined = b.parentId;
          let guard = 0;
          while (pid && guard < 12) {
            _scratchTouchOwners.add(pid);
            const parentBlk = _scratchRawById.get(pid);
            if (!parentBlk || parentBlk.type !== 'Folder') break;
            pid = parentBlk.parentId;
            guard++;
          }
        }
      }

      // Include wrapped entities with live 'touch' listeners or runtime source/server markers
      if (activeSession.activeWrappedBlocks) {
        for (let i = 0; i < activeSession.activeWrappedBlocks.length; i++) {
          const wb = activeSession.activeWrappedBlocks[i];
          if (wb._isDestroyed || !wb._raw) continue;
          if ((wb._events?.['touch']?.length || 0) > 0 || wb._raw.source || (wb._raw as any).hasServerScript) {
            _scratchTouchOwners.add(wb._id);
          }
        }
      }

      // Propagate touch-owner eligibility downward so parts inside a scripted Model/Folder are always tested
      if (_scratchTouchOwners.size > 0) {
        const bfsQueue = Array.from(_scratchTouchOwners);
        const visited = new Set<string>(bfsQueue);
        let qIdx = 0;
        while (qIdx < bfsQueue.length) {
          const ownerId = bfsQueue[qIdx++];
          const ownerBlk = _scratchRawById.get(ownerId);
          if (
            ownerBlk &&
            ownerBlk.type !== 'Script' &&
            ownerBlk.type !== 'Folder' &&
            ownerBlk.type !== 'Image' &&
            ownerBlk.type !== 'Sound' &&
            !isContainerExcluded(ownerBlk)
          ) {
            _scratchLiveBlocksMap.set(ownerBlk.id, ownerBlk);
          }
          const children = _scratchChildrenByParent.get(ownerId);
          if (children) {
            for (let c = 0; c < children.length; c++) {
              const child = children[c];
              if (!visited.has(child.id)) {
                visited.add(child.id);
                bfsQueue.push(child.id);
              }
            }
          }
        }
      }

      _triggerCandidatesCache.candidates = Array.from(_scratchLiveBlocksMap.values());
      _triggerCandidatesCache.candidateIds = new Set(_scratchLiveBlocksMap.keys());
    }

    const triggerBlocks = _triggerCandidatesCache.candidates;
    if (triggerBlocks.length > 0) {
      const playerPos = group.current.position;
      const playerXStuds = playerPos.x / STUD_TO_UNITS;
      const playerYStuds = playerPos.y / STUD_TO_UNITS;
      const playerZStuds = playerPos.z / STUD_TO_UNITS;
      _scratchDispatchedTouchIds.clear();

      // Collect physics contact bodies for player in one O(C) pass instead of O(N * C) nested searches
      const playerContacts = new Set<CANNON.Body>();
      if (physics && physics.playerBody && physics.world.contacts.length > 0) {
        const pBody = physics.playerBody;
        for (let cIdx = 0; cIdx < physics.world.contacts.length; cIdx++) {
          const c = physics.world.contacts[cIdx];
          if (c.bi === pBody) playerContacts.add(c.bj);
          else if (c.bj === pBody) playerContacts.add(c.bi);
        }
      }

      for (let i = 0; i < triggerBlocks.length; i++) {
        const block = triggerBlocks[i];
        const bScale = block.scale || [1, 1, 1];
        const maxDim = Math.max(bScale[0], bScale[1], bScale[2]);

        const physBody = physics?.bodies?.get(block.id);
        const bState = physics?.blockStates?.get(block.id);
        const isDynamicBody = Boolean(physBody && bState && !bState.isPinned);

        const blockXStuds = isDynamicBody ? physBody!.position.x / STUD_TO_UNITS : block.x;
        const blockYStuds = isDynamicBody ? physBody!.position.y / STUD_TO_UNITS : block.y;
        const blockZStuds = isDynamicBody ? physBody!.position.z / STUD_TO_UNITS : block.z;

        if (
          Math.abs(playerXStuds - blockXStuds) > maxDim + 8 ||
          Math.abs(playerYStuds - blockYStuds) > maxDim + 8 ||
          Math.abs(playerZStuds - blockZStuds) > maxDim + 8
        ) {
          continue;
        }

        const bx = isDynamicBody ? physBody!.position.x : studsToUnits(block.x);
        const by = isDynamicBody ? physBody!.position.y : studsToUnits(block.y);
        const bz = isDynamicBody ? physBody!.position.z : studsToUnits(block.z);
        
        const hx = studsToUnits(bScale[0]) / 2;
        const hy = studsToUnits(bScale[1]) / 2;
        const hz = studsToUnits(bScale[2]) / 2;

        if (isDynamicBody && physBody) {
          _touchBlockRot.set(physBody.quaternion.x, physBody.quaternion.y, physBody.quaternion.z, physBody.quaternion.w);
        } else {
          const rotX = block.rotation ? THREE.MathUtils.degToRad(block.rotation[0]) : 0;
          const rotY = block.rotation ? THREE.MathUtils.degToRad(block.rotation[1]) : 0;
          const rotZ = block.rotation ? THREE.MathUtils.degToRad(block.rotation[2]) : 0;
          _touchEuler.set(rotX, rotY, rotZ, 'XYZ');
          _touchBlockRot.setFromEuler(_touchEuler);
        }

        _touchBlockPos.set(bx, by, bz);
        _touchInvRot.copy(_touchBlockRot).conjugate();

        _touchLocalPos.subVectors(playerPos, _touchBlockPos).applyQuaternion(_touchInvRot);

        const cx = Math.max(-hx, Math.min(hx, _touchLocalPos.x));
        const cy = Math.max(-hy, Math.min(hy, _touchLocalPos.y));
        const cz = Math.max(-hz, Math.min(hz, _touchLocalPos.z));
        const distSq = (_touchLocalPos.x - cx) ** 2 + (_touchLocalPos.y - cy) ** 2 + (_touchLocalPos.z - cz) ** 2;

        const hasPhysicsContact = Boolean(physBody && playerContacts.has(physBody));

        const touchThreshold = (scaledCharRadius + 0.25) * (scaledCharRadius + 0.25);
        const isTouching = hasPhysicsContact || distSq <= touchThreshold || (
          Math.abs(_touchLocalPos.x) <= hx + scaledCharRadius + 0.1 &&
          Math.abs(_touchLocalPos.z) <= hz + scaledCharRadius + 0.1 &&
          _touchLocalPos.y + scaledCharHeight / 2 > -hy - 0.1 &&
          _touchLocalPos.y - scaledCharHeight / 2 < hy + 0.1
        );

        if (isTouching) {
          _scratchDispatchedTouchIds.add(block.id);
          dispatchEntityTouched(block.id, activeSession.localPlayerInstance);

          // Checkpoint detection (by shape, name, or tag)
          let ent = activeSession.wrappedBlocksMap.get(block.id);
          const hasCheckpointTag = (Array.isArray((block as any).tags) && (block as any).tags.includes('checkpoint')) || (ent && typeof ent.hasTag === 'function' && ent.hasTag('checkpoint'));
          const isCheckpointBlock = block.shape === 'checkpoint' || 
            (block.name || '').toLowerCase().includes('checkpoint') || 
            (block.name || '').toLowerCase().includes('cp') ||
            hasCheckpointTag;

          if (isCheckpointBlock) {
            activeSession.lastCheckpointEntity = ent || block;
            const match = (block.name || '').match(/\d+/);
            const cpNum = match ? parseInt(match[0], 10) : (activeSession.localPlayerCheckpoint ? activeSession.localPlayerCheckpoint + 1 : 1);
            activeSession.localPlayerCheckpoint = cpNum;
            if (!activeSession.checkpointsMap) activeSession.checkpointsMap = new Map();
            activeSession.checkpointsMap.set(cpNum, { x: blockXStuds, y: blockYStuds + 1, z: blockZStuds });
            if (activeSession.onCheckpointChangeCallbacks) {
              activeSession.onCheckpointChangeCallbacks.forEach(cb => cb(cpNum, block));
            }
          }

          if (block.action && block.action !== 'none') {
            const blockId = block.id;
            const now = Date.now();
            const isHarmful = block.action === 'kill' || block.action === 'lava' || block.action === 'damage';
            const isProtected =
              now < (activeSession.spawnProtectionUntil || 0) ||
              isLocalForceFielded() ||
              block.shape === 'spawn' ||
              block.shape === 'checkpoint';

            if (!(isHarmful && isProtected)) {
              const lastTouch = triggerCooldowns.current[blockId] || 0;

              if (now - lastTouch > 1000) {
                triggerCooldowns.current[blockId] = now;

                if (block.action === 'bounce') {
                  if (activeSession.isHostAuthority === false) {
                    activeSession.sendClientCommand?.('BLOCK_ACTION', { blockId: block.id });
                  }
                  const bounceForce = block.speedAmount || 15;
                  if (physics && physics.playerBody) {
                    physics.playerBody.velocity.y = bounceForce;
                  } else {
                    velocity.current.y = bounceForce;
                  }
                  setIsGrounded(false);
                } else if (block.action === 'teleport' && block.teleportTarget) {
                  const target = block.teleportTarget;
                  const tx = studsToUnits(target[0]);
                  const ty = studsToUnits(target[1]);
                  const tz = studsToUnits(target[2]);
                  const tPos = { x: tx, y: ty, z: tz };
                  if (activeSession.isHostAuthority === false) {
                    activeSession.sendClientCommand?.('BLOCK_ACTION', { blockId: block.id });
                  } else {
                    const hostUid = activeSession.p2pManager?.getMyUid?.() || 'local_host';
                    activeSession.p2pManager?.expectTeleport?.(hostUid, tPos, 1000);
                  }
                  if (physics && physics.playerBody) {
                    physics.teleportPlayer(tPos);
                  } else {
                    group.current.position.set(tx, ty, tz);
                  }
                  velocity.current.set(0, 0, 0);
                  if (onPositionUpdate) {
                    onPositionUpdate({
                      x: tx,
                      y: ty,
                      z: tz,
                      rotY: group.current?.rotation.y || 0,
                      anim: 'idle',
                      vx: 0,
                      vy: 0,
                      vz: 0,
                      isTeleport: true
                    } as any);
                  }
                } else if (
                  block.action === 'kill' ||
                  block.action === 'lava' ||
                  block.action === 'damage' ||
                  block.action === 'heal' ||
                  block.action === 'speed_boost'
                ) {
                  if (activeSession.isHostAuthority === false) {
                    activeSession.sendClientCommand?.('BLOCK_ACTION', { blockId: block.id });
                  } else {
                    const hostUid = activeSession.p2pManager?.getMyUid?.() || 'local_host';
                    const st =
                      playerStateStore.getState(hostUid) ||
                      playerStateStore.ensurePlayer(hostUid, {
                        leaderstats: { ...(activeSession.leaderstats || {}) },
                        teamName: activeSession.localPlayerTeam?.name ?? null,
                        teamColor: activeSession.localPlayerTeam?.color,
                        health: activeSession.localPlayerHealth ?? health,
                        maxHealth: activeSession.localPlayerMaxHealth ?? 100,
                        walkSpeed: walkSpeed.current,
                        scale: activeSession.localPlayerScale ?? 1
                      });

                    if (block.action === 'kill') {
                      playerStateStore.setHealth(hostUid, 0);
                    } else if (block.action === 'lava' || block.action === 'damage') {
                      const dmg = block.damageAmount || 20;
                      playerStateStore.setHealth(hostUid, Math.max(0, st.health - dmg));
                    } else if (block.action === 'heal') {
                      const healAmt = block.healAmount || 20;
                      const maxH = st.maxHealth ?? 100;
                      playerStateStore.setHealth(hostUid, Math.min(maxH, st.health + healAmt));
                    } else if (block.action === 'speed_boost') {
                      if (speedBoostPreSpeedRef.current === null) {
                        speedBoostPreSpeedRef.current = st.walkSpeed ?? walkSpeed.current;
                      }
                      const restoreSpeed = speedBoostPreSpeedRef.current;
                      const speedAmt = block.speedAmount || 40;
                      playerStateStore.setWalkSpeed(hostUid, speedAmt);
                      if (activeSpeedBoost.current) clearTimeout(activeSpeedBoost.current);
                      activeSpeedBoost.current = window.setTimeout(() => {
                        activeSpeedBoost.current = null;
                        speedBoostPreSpeedRef.current = null;
                        playerStateStore.setWalkSpeed(hostUid, restoreSpeed);
                      }, 3000);
                    }
                  }
                }
              }
            }
          }
        }
      }

      // Direct Cannon contact fallback for any scripted candidate body missed by OBB proximity bounds
      if (physics && playerContacts.size > 0) {
        for (const cBody of playerContacts) {
          const cid = physics.getBlockIdForBody(cBody);
          if (cid && _triggerCandidatesCache.candidateIds.has(cid) && !_scratchDispatchedTouchIds.has(cid)) {
            _scratchDispatchedTouchIds.add(cid);
            dispatchEntityTouched(cid, activeSession.localPlayerInstance);
          }
        }
      }
    }
    } catch (err) {
      console.error('[PlayerController:triggers]', err);
    }

    // Sitting & animation handling
    if (activeSession.localPlayerSitting) {
      const seatedInVehicle = activeSession.localPlayerSeat?._raw?.seatKind === 'vehicle';
      if ((!seatedInVehicle && (Math.abs(velocity.current.x) > 0.1 || Math.abs(velocity.current.z) > 0.1)) || jumpRequested) {
        activeSession.localPlayerSitting = false;
        activeSession.onSitChangeCallbacks?.forEach(cb => cb(false));
      } else {
        animationRef.current = 'sit';
      }
    }

    if (!activeSession.localPlayerSitting) {
      if (!groundedNow || velocity.current.y > 0.5) {
        animationRef.current = 'jump';
      } else if (Math.abs(velocity.current.x) > 0.1 || Math.abs(velocity.current.z) > 0.1) {
        animationRef.current = 'walk';
      } else {
        animationRef.current = 'idle';
      }
    }

    // Camera handling (follow, fixed, scriptable, shake, fov, subject)
    const camState = activeSession.cameraState;
    if (camera && camState) {
      const persCamera = camera as any;
      if (typeof persCamera.fov === 'number' && persCamera.fov !== camState.fov) {
        persCamera.fov = camState.fov;
        persCamera.updateProjectionMatrix?.();
      }

      // Camera shake calculation
      let shakeOffsetX = 0;
      let shakeOffsetY = 0;
      let shakeOffsetZ = 0;
      if (camState.shakeDuration > 0 && camState.shakeIntensity > 0) {
        const remaining = Math.max(0, 1 - camState.shakeElapsed / camState.shakeDuration);
        const amp = camState.shakeIntensity * remaining * 0.25;
        shakeOffsetX = (Math.random() - 0.5) * 2 * amp;
        shakeOffsetY = (Math.random() - 0.5) * 2 * amp;
        shakeOffsetZ = (Math.random() - 0.5) * 2 * amp;
      }

      const controls = state.controls as any;

      if (camState.type === 'scriptable') {
        if (controls) controls.enabled = false;
        camera.position.set(
          studsToUnits(camState.position.x) + shakeOffsetX,
          studsToUnits(camState.position.y) + shakeOffsetY,
          studsToUnits(camState.position.z) + shakeOffsetZ
        );
        if (camState.lookAtTarget) {
          camera.lookAt(
            studsToUnits(camState.lookAtTarget.x),
            studsToUnits(camState.lookAtTarget.y),
            studsToUnits(camState.lookAtTarget.z)
          );
        } else {
          camera.rotation.set(
            THREE.MathUtils.degToRad(camState.rotation.x),
            THREE.MathUtils.degToRad(camState.rotation.y),
            THREE.MathUtils.degToRad(camState.rotation.z)
          );
        }
      } else if (camState.type === 'fixed') {
        if (controls) controls.enabled = false;
        camera.position.set(
          studsToUnits(camState.position.x) + shakeOffsetX,
          studsToUnits(camState.position.y) + shakeOffsetY,
          studsToUnits(camState.position.z) + shakeOffsetZ
        );
        let lookTarget = group.current.position;
        if (camState.lookAtTarget) {
          _camLookTarget.set(
            studsToUnits(camState.lookAtTarget.x),
            studsToUnits(camState.lookAtTarget.y),
            studsToUnits(camState.lookAtTarget.z)
          );
          lookTarget = _camLookTarget;
        } else if (camState.subject && camState.subject.position) {
          _camLookTarget.set(
            studsToUnits(camState.subject.position.x),
            studsToUnits(camState.subject.position.y),
            studsToUnits(camState.subject.position.z)
          );
          lookTarget = _camLookTarget;
        }
        camera.lookAt(lookTarget);
      } else {
        // Follow camera (Zero-GC)
        let followTarget = group.current.position;
        if (camState.subject && camState.subject !== activeSession.localPlayerInstance && camState.subject.position) {
          _camFollowTarget.set(
            studsToUnits(camState.subject.position.x),
            studsToUnits(camState.subject.position.y),
            studsToUnits(camState.subject.position.z)
          );
          followTarget = _camFollowTarget;
        }

        const isMouseLocked = Boolean(document.pointerLockElement);
        if (shiftLock && isMouseLocked) {
          if (controls) controls.enabled = false;
          wasShiftLockActive.current = true;

          const yaw = shiftLockYaw.current;
          const pitch = shiftLockPitch.current;
          const dist = shiftLockDistance.current;

          const cx = Math.sin(yaw) * Math.cos(pitch) * dist;
          const cy = Math.sin(pitch) * dist;
          const cz = Math.cos(yaw) * Math.cos(pitch) * dist;

          // Classic Roblox right-shoulder offset (~1.75 studs = 0.35 units)
          const shoulderOffset = 0.35 * activeScale;
          const rightX = Math.cos(yaw) * shoulderOffset;
          const rightZ = -Math.sin(yaw) * shoulderOffset;

          const headY = followTarget.y + 1.2 * activeScale;
          camera.position.set(
            followTarget.x + cx + rightX + shakeOffsetX,
            headY + cy + shakeOffsetY,
            followTarget.z + cz + rightZ + shakeOffsetZ
          );
          camera.lookAt(
            followTarget.x + rightX,
            headY,
            followTarget.z + rightZ
          );
        } else {
          if (wasShiftLockActive.current) {
            wasShiftLockActive.current = false;
            if (controls) {
              controls.enabled = true;
              if (controls.target) {
                controls.target.copy(followTarget);
                controls.update?.();
              }
            }
          } else if (controls) {
            controls.enabled = true;
          }

          if (!previousPosition.current) {
            previousPosition.current = followTarget.clone();
            _camIdealOffset.set(0, 3, 6).applyQuaternion(camera.quaternion);
            camera.position.copy(followTarget).add(_camIdealOffset);
          }
          _camDeltaMove.subVectors(followTarget, previousPosition.current);

          if (controls && controls.target) {
            controls.target.copy(followTarget);
            camera.position.add(_camDeltaMove);
          } else {
            _camIdealOffset.set(0, 3, 6).applyQuaternion(camera.quaternion);
            camera.position.copy(followTarget).add(_camIdealOffset);
            camera.lookAt(followTarget);
          }

          if (shakeOffsetX !== 0 || shakeOffsetY !== 0 || shakeOffsetZ !== 0) {
            camera.position.x += shakeOffsetX;
            camera.position.y += shakeOffsetY;
            camera.position.z += shakeOffsetZ;
          }
        }

        previousPosition.current.copy(followTarget);
      }

      // Record actual camera position and rotation in studs / degrees
      (camState as any)._actualPosition = {
        x: unitsToStuds(camera.position.x),
        y: unitsToStuds(camera.position.y),
        z: unitsToStuds(camera.position.z)
      };
      (camState as any)._actualRotation = {
        x: THREE.MathUtils.radToDeg(camera.rotation.x),
        y: THREE.MathUtils.radToDeg(camera.rotation.y),
        z: THREE.MathUtils.radToDeg(camera.rotation.z)
      };
    }

    const ffNow = isLocalForceFieldVisible();
    if (ffNow !== prevForceFieldRef.current) {
      prevForceFieldRef.current = ffNow;
      setHasForceField(ffNow);
      activeSession.onForceFieldChange?.(ffNow);
    }

    if (activeSession.p2pManager?.isDedicatedServer && typeof activeSession.p2pManager.sendPlayerInput === 'function') {
      const nowMs = Date.now();
      const isMovingNow = Math.abs(_inputVec.x) > 0.01 || Math.abs(_inputVec.z) > 0.01;
      const moveTransition = isMovingNow === lastServerMoveZeroRef.current;
      const activeCadenceMs = (isMovingNow || !groundedNow || Math.abs(velocity.current.y) > 0.08) ? 33 : 120;
      if (jumpRequested || moveTransition || nowMs - lastServerInputSentAtRef.current >= activeCadenceMs) {
        lastServerInputSentAtRef.current = nowMs;
        lastServerMoveZeroRef.current = !isMovingNow;
        activeSession.p2pManager.sendPlayerInput({
          moveX: _inputVec.x,
          moveZ: _inputVec.z,
          jump: Boolean(jumpRequested),
          rotY: group.current.rotation.y,
          anim: animationRef.current,
          x: group.current.position.x,
          y: group.current.position.y,
          z: group.current.position.z,
          vx: velocity.current.x,
          vy: velocity.current.y,
          vz: velocity.current.z
        });
      }
    }

    if (onPositionUpdate) {
      onPositionUpdate({
        x: group.current.position.x,
        y: group.current.position.y,
        z: group.current.position.z,
        rotY: group.current.rotation.y,
        anim: animationRef.current,
        vx: velocity.current.x,
        vy: velocity.current.y,
        vz: velocity.current.z,
      });
    }
  });

  const playerScaleFactor = playerScale || activeSession.localPlayerScale || 1.0;
  const characterScaleInUnits = (1 / 5.0) * playerScaleFactor;

  return (
    <group ref={group}>
      <group scale={characterScaleInUnits}>
        <group position={[0, 0.0375, 0]}>
          <Character
            avatar={dynamicAvatar}
            isDead={isDead}
            animationRef={animationRef}
            equippedTool={equippedTool || undefined}
            isLocalPlayer
            forceField={hasForceField && !isDead}
          />
        </group>
      </group>
    </group>
  );
}
