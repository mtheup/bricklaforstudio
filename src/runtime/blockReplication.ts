import * as THREE from 'three';
import { Block } from '../types';
import { studsToUnits } from '../../Engine/constants';

export interface BlockPatchMessage {
  id: string;
  rev: number;
  set?: Partial<Block>;
  deleted?: boolean;
  full?: Block;
}

export interface BlockXformEntry {
  id: string;
  x: number;
  y: number;
  z: number;
  rx?: number;
  ry?: number;
  rz?: number;
  rev?: number;
}

export interface BlockApplierDeps {
  getBlocks: () => Block[];
  setBlocksArray: (next: Block[]) => void;
  setReactBlocks: (updater: (prev: Block[]) => Block[]) => void;
  getWrapped: (id: string) => any | undefined;
  deleteWrapped: (id: string) => void;
  wrapEntity: ((block: Block) => any) | undefined;
  getMeshGroup: (id: string) => THREE.Group | undefined;
  hasInstancedBlock?: (id: string) => boolean;
  updateInstancedTransform?: (id: string, posUnits: [number, number, number], rotDeg: [number, number, number]) => boolean;
  getPhysicsEngine: () => any | undefined;
  shouldReplicate?: (block: Block) => boolean;
  sendFullBlockUpdate?: (action: 'add' | 'update' | 'delete', block: Block) => void;
  sendPatchUpdate?: (patch: BlockPatchMessage) => void;
  queueXformUpdate?: (entry: BlockXformEntry) => void;
  requestMissingBlocks?: (ids: string[]) => void;
}

const _repEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _repQuat = new THREE.Quaternion();

export const isLocalOnlyBlock = (b: any): boolean => {
  if (!b) return false;
  return Boolean(b.localOnly || b.isVirtual || b._localOnly);
};

const arePropsEqualExcludingTransform = (a: Block, b: Block): boolean => {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (k === 'x' || k === 'y' || k === 'z' || k === 'rotation' || k.startsWith('_')) continue;
    const va = (a as unknown as Record<string, unknown>)[k];
    const vb = (b as unknown as Record<string, unknown>)[k];
    if (va === vb) continue;
    if (typeof va === 'object' && va !== null && typeof vb === 'object' && vb !== null) {
      if (JSON.stringify(va) === JSON.stringify(vb)) continue;
    }
    return false;
  }
  for (let i = 0; i < keysB.length; i++) {
    const k = keysB[i];
    if (k === 'x' || k === 'y' || k === 'z' || k === 'rotation' || k.startsWith('_')) continue;
    if (!(k in a) && (b as unknown as Record<string, unknown>)[k] !== undefined) {
      return false;
    }
  }
  return true;
};

export function createBlockUpdateApplier(deps: BlockApplierDeps) {
  const revByBlockId = new Map<string, number>();
  const xformRevByBlockId = new Map<string, number>();
  const pendingPatchesById = new Map<string, BlockPatchMessage[]>();
  const recentMissingReqAt = new Map<string, number>();

  const nextRev = (id: string): number => {
    const r = (revByBlockId.get(id) || 0) + 1;
    revByBlockId.set(id, r);
    return r;
  };

  const nextXformRev = (id: string): number => {
    const r = (xformRevByBlockId.get(id) || 0) + 1;
    xformRevByBlockId.set(id, r);
    return r;
  };

  const drainPendingPatches = (id: string) => {
    const queued = pendingPatchesById.get(id);
    if (!queued || queued.length === 0) return;
    pendingPatchesById.delete(id);
    queued.sort((p1, p2) => (p1.rev || 0) - (p2.rev || 0));
    for (let i = 0; i < queued.length; i++) {
      applyIncomingPatch(queued[i]);
    }
  };

  const applyTransformLocally = (
    id: string,
    x: number,
    y: number,
    z: number,
    rotation?: [number, number, number],
    opts?: { forceDynamic?: boolean; workingBlocks?: Block[] }
  ) => {
    const bState = deps.getPhysicsEngine()?.blockStates?.get(id);
    const isDynamicBody = Boolean(bState && !bState.isPinned);
    const shouldApplyTransform = !isDynamicBody || Boolean(opts?.forceDynamic);

    const arr = opts?.workingBlocks || deps.getBlocks();
    const idx = arr.findIndex(b => b.id === id);
    const prevBlockRot = idx >= 0 ? arr[idx]?.rotation : undefined;
    if (idx >= 0) {
      const updatedEntry = {
        ...arr[idx],
        x,
        y,
        z,
        ...(rotation ? { rotation } : {})
      };
      if (opts?.workingBlocks) {
        opts.workingBlocks[idx] = updatedEntry;
      } else {
        const nextArr = [...arr];
        nextArr[idx] = updatedEntry;
        deps.setBlocksArray(nextArr);
      }
    }

    if (shouldApplyTransform) {
      const ux = studsToUnits(x);
      const uy = studsToUnits(y);
      const uz = studsToUnits(z);
      const grp = deps.getMeshGroup(id);
      if (grp) {
        grp.position.set(ux, uy, uz);
        if (rotation) {
          grp.rotation.set(
            THREE.MathUtils.degToRad(rotation[0] || 0),
            THREE.MathUtils.degToRad(rotation[1] || 0),
            THREE.MathUtils.degToRad(rotation[2] || 0)
          );
        }
      } else if (deps.updateInstancedTransform) {
        const targetRot: [number, number, number] = rotation
          ? [rotation[0] || 0, rotation[1] || 0, rotation[2] || 0]
          : prevBlockRot
            ? [prevBlockRot[0] || 0, prevBlockRot[1] || 0, prevBlockRot[2] || 0]
            : [0, 0, 0];
        deps.updateInstancedTransform(id, [ux, uy, uz], targetRot);
      }
      const physics = deps.getPhysicsEngine();
      const pBody = physics?.bodies?.get(id);
      if (pBody) {
        pBody.position.set(ux, uy, uz);
        if (rotation) {
          _repEuler.set(
            THREE.MathUtils.degToRad(rotation[0] || 0),
            THREE.MathUtils.degToRad(rotation[1] || 0),
            THREE.MathUtils.degToRad(rotation[2] || 0),
            'XYZ'
          );
          _repQuat.setFromEuler(_repEuler);
          pBody.quaternion.set(_repQuat.x, _repQuat.y, _repQuat.z, _repQuat.w);
        }
        if (pBody.type === 2 && typeof physics?.onStaticBodyMoved === 'function') {
          physics.onStaticBodyMoved(id);
        } else if (typeof pBody.wakeUp === 'function' && pBody.type !== 2) {
          pBody.wakeUp();
        }
      }
    }

    const wrapped = deps.getWrapped(id);
    if (wrapped && wrapped._raw && shouldApplyTransform) {
      wrapped._raw.x = x;
      wrapped._raw.y = y;
      wrapped._raw.z = z;
      if (rotation) wrapped._raw.rotation = rotation;
      if (typeof wrapped._notifyChanged === 'function') wrapped._notifyChanged();
    }
  };

  const applyIncomingInternal = (action: 'add' | 'update' | 'delete', b: Block, preserveRev = false) => {
    if (!b || !b.id) return;
    if (action === 'add') {
      if (!preserveRev) {
        revByBlockId.delete(b.id);
        xformRevByBlockId.delete(b.id);
      }
      const added = { ...b };
      const cur = deps.getBlocks();
      deps.setBlocksArray([...cur.filter(old => old.id !== b.id), added]);
      deps.setReactBlocks(prev => [...prev.filter(old => old.id !== b.id), added]);
      deps.wrapEntity?.({ ...b });
      drainPendingPatches(b.id);
      return;
    }

    if (action === 'update') {
      const nextBlock = { ...b };
      const cur = deps.getBlocks();
      const idx = cur.findIndex(old => old.id === b.id);
      if (idx < 0) {
        deps.setBlocksArray([...cur, nextBlock]);
        deps.setReactBlocks(prev => [...prev.filter(old => old.id !== b.id), nextBlock]);
        deps.wrapEntity?.({ ...b });
        drainPendingPatches(b.id);
        return;
      }

      const prevBlk = cur[idx];
      const bState = deps.getPhysicsEngine()?.blockStates?.get(b.id);
      const isDynamicBody = Boolean(bState && !bState.isPinned);

      const isTransformOnly = Boolean(
        prevBlk &&
        arePropsEqualExcludingTransform(prevBlk, b) &&
        (deps.getMeshGroup(b.id) || deps.hasInstancedBlock?.(b.id))
      );

      if (isTransformOnly) {
        const nextArr = [...cur];
        nextArr[idx] = nextBlock;
        deps.setBlocksArray(nextArr);
        if (!isDynamicBody) {
          applyTransformLocally(b.id, b.x, b.y, b.z, b.rotation);
        }
      } else {
        const nextArr = [...cur];
        nextArr[idx] = nextBlock;
        deps.setBlocksArray(nextArr);
        deps.setReactBlocks(prev => prev.map(old => (old.id === b.id ? nextBlock : old)));
      }

      const wrapped = deps.getWrapped(b.id);
      if (wrapped) {
        if (wrapped._raw) {
          if (isDynamicBody) {
            const { x: _dx, y: _dy, z: _dz, rotation: _drot, ...nonPosFields } = b;
            Object.assign(wrapped._raw, nonPosFields);
          } else {
            Object.assign(wrapped._raw, b);
          }
        }
        if (typeof wrapped._notifyChanged === 'function') wrapped._notifyChanged();
      } else {
        deps.wrapEntity?.({ ...b });
      }
      return;
    }

    if (action === 'delete') {
      if (!preserveRev) {
        revByBlockId.delete(b.id);
        xformRevByBlockId.delete(b.id);
      }
      pendingPatchesById.delete(b.id);
      deps.setBlocksArray(deps.getBlocks().filter(old => old.id !== b.id));
      deps.setReactBlocks(prev => prev.filter(old => old.id !== b.id));
      deps.deleteWrapped(b.id);
    }
  };

  const applyIncoming = (action: 'add' | 'update' | 'delete', b: Block) => {
    applyIncomingInternal(action, b, false);
  };

  function applyIncomingPatch(patchMsg: BlockPatchMessage) {
    if (!patchMsg || !patchMsg.id) return;
    const prevRev = revByBlockId.get(patchMsg.id) || 0;
    if (typeof patchMsg.rev === 'number' && patchMsg.rev <= prevRev) return;

    if (patchMsg.deleted) {
      if (typeof patchMsg.rev === 'number') {
        revByBlockId.set(patchMsg.id, patchMsg.rev);
      }
      pendingPatchesById.delete(patchMsg.id);
      applyIncomingInternal('delete', { id: patchMsg.id } as Block, true);
      return;
    }
    if (patchMsg.full) {
      if (typeof patchMsg.rev === 'number') {
        revByBlockId.set(patchMsg.id, patchMsg.rev);
      }
      applyIncomingInternal('add', patchMsg.full, true);
      return;
    }
    if (patchMsg.set) {
      const existing = deps.getBlocks().find(b => b.id === patchMsg.id);
      if (existing) {
        if (typeof patchMsg.rev === 'number') {
          revByBlockId.set(patchMsg.id, patchMsg.rev);
        }
        applyIncomingInternal('update', { ...existing, ...patchMsg.set, id: patchMsg.id }, true);
      } else {
        // Defer revByBlockId update until target block exists; buffer patch and request missing block
        if (pendingPatchesById.size < 64 || pendingPatchesById.has(patchMsg.id)) {
          const list = pendingPatchesById.get(patchMsg.id) || [];
          if (list.length < 10) {
            list.push(patchMsg);
            pendingPatchesById.set(patchMsg.id, list);
          }
        }
        const now = Date.now();
        if (deps.requestMissingBlocks && now - (recentMissingReqAt.get(patchMsg.id) || 0) > 1500) {
          recentMissingReqAt.set(patchMsg.id, now);
          deps.requestMissingBlocks([patchMsg.id]);
        }
      }
    }
  }

  const applyIncomingXforms = (entries: BlockXformEntry[]) => {
    if (!Array.isArray(entries) || entries.length === 0) return;
    const workingBlocks = [...deps.getBlocks()];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || !e.id) continue;
      if (typeof e.rev === 'number') {
        const prevXRev = xformRevByBlockId.get(e.id) || 0;
        if (e.rev <= prevXRev) continue;
        xformRevByBlockId.set(e.id, e.rev);
      }
      const rot: [number, number, number] | undefined =
        e.rx !== undefined || e.ry !== undefined || e.rz !== undefined
          ? [e.rx ?? 0, e.ry ?? 0, e.rz ?? 0]
          : undefined;
      applyTransformLocally(e.id, e.x, e.y, e.z, rot, { forceDynamic: true, workingBlocks });
    }
    deps.setBlocksArray(workingBlocks);
  };

  const applyLocalMutation = (
    action: 'add' | 'update' | 'delete',
    block: Block,
    opts?: { skipBroadcast?: boolean; transformOnly?: boolean }
  ) => {
    if (!block || !block.id) return;
    const prevBlock = action === 'update' ? deps.getBlocks().find(b => b.id === block.id) : undefined;
    applyIncomingInternal(action, block, action === 'update');

    if (opts?.skipBroadcast || isLocalOnlyBlock(block)) {
      return;
    }
    if (deps.shouldReplicate && !deps.shouldReplicate(block)) {
      return;
    }

    if (action === 'delete') {
      revByBlockId.delete(block.id);
      xformRevByBlockId.delete(block.id);
      deps.sendFullBlockUpdate?.('delete', block);
      return;
    }
    if (action === 'add') {
      revByBlockId.delete(block.id);
      xformRevByBlockId.delete(block.id);
      deps.sendFullBlockUpdate?.('add', block);
      return;
    }

    if (opts?.transformOnly && deps.queueXformUpdate) {
      deps.queueXformUpdate({
        id: block.id,
        x: block.x,
        y: block.y,
        z: block.z,
        rx: block.rotation?.[0],
        ry: block.rotation?.[1],
        rz: block.rotation?.[2],
        rev: nextXformRev(block.id)
      });
      return;
    }

    if (prevBlock && deps.sendPatchUpdate) {
      const diff: Record<string, any> = {};
      let diffCount = 0;
      (Object.keys(block) as Array<keyof Block>).forEach(k => {
        if (k === 'id' || k === 'source') return;
        const nextVal = block[k];
        const prevVal = prevBlock[k];
        if (nextVal !== prevVal && JSON.stringify(nextVal) !== JSON.stringify(prevVal)) {
          diff[k] = nextVal;
          diffCount++;
        }
      });
      if (diffCount === 0) {
        return;
      }
      const rev = nextRev(block.id);
      if (diffCount <= 6) {
        deps.sendPatchUpdate({ id: block.id, rev, set: diff as Partial<Block> });
        return;
      }
      deps.sendPatchUpdate({ id: block.id, rev, full: block });
      return;
    }

    deps.sendFullBlockUpdate?.(action, block);
  };

  return {
    applyIncoming,
    applyIncomingPatch,
    applyIncomingXforms,
    applyLocalMutation,
    applyTransformLocally,
    nextXformRev,
    getBlockRev: (id: string) => revByBlockId.get(id) || 0,
    getBlockRevs: () => Array.from(revByBlockId.entries()),
    resetRevs: () => {
      revByBlockId.clear();
      xformRevByBlockId.clear();
      pendingPatchesById.clear();
      recentMissingReqAt.clear();
    }
  };
}
