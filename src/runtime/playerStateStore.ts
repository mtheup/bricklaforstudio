export interface AuthoritativePlayerState {
  uid: string;
  rev: number;
  leaderstats: Record<string, string | number>;
  teamName: string | null;
  teamColor?: string;
  health: number;
  maxHealth: number;
  walkSpeed: number;
  jumpPower?: number;
  scale: number;
  forceField?: boolean;
}

export interface PlayerStatePatchPayload {
  uid: string;
  rev: number;
  patch: Partial<Omit<AuthoritativePlayerState, 'uid' | 'rev'>>;
}

export class PlayerStateStore {
  private states = new Map<string, AuthoritativePlayerState>();
  private changeListeners = new Set<(uid: string, state: AuthoritativePlayerState) => void>();
  private patchEmitter: ((payload: PlayerStatePatchPayload) => void) | null = null;
  private isAuthorityCheck: () => boolean = () => true;

  public configure(opts: {
    isAuthority: () => boolean;
    onEmitPatch?: (payload: PlayerStatePatchPayload) => void;
  }) {
    this.isAuthorityCheck = opts.isAuthority;
    this.patchEmitter = opts.onEmitPatch || null;
  }

  public onChange(cb: (uid: string, state: AuthoritativePlayerState) => void): () => void {
    this.changeListeners.add(cb);
    return () => {
      this.changeListeners.delete(cb);
    };
  }

  public clear() {
    this.states.clear();
  }

  public ensurePlayer(
    uid: string,
    initial?: Partial<Omit<AuthoritativePlayerState, 'uid'>>
  ): AuthoritativePlayerState {
    if (!uid) {
      return {
        uid: '',
        rev: 0,
        leaderstats: {},
        teamName: null,
        health: 100,
        maxHealth: 100,
        walkSpeed: 16,
        jumpPower: 50,
        scale: 1,
        forceField: false
      };
    }
    let cur = this.states.get(uid);
    if (!cur) {
      cur = {
        uid,
        rev: initial?.rev ?? 0,
        leaderstats: initial?.leaderstats ? { ...initial.leaderstats } : {},
        teamName: initial?.teamName ?? null,
        teamColor: initial?.teamColor,
        health: initial?.health ?? 100,
        maxHealth: initial?.maxHealth ?? 100,
        walkSpeed: initial?.walkSpeed ?? 16,
        jumpPower: initial?.jumpPower ?? 50,
        scale: initial?.scale ?? 1,
        forceField: Boolean(initial?.forceField)
      };
      this.states.set(uid, cur);
    } else if (initial) {
      if (initial.leaderstats) {
        cur.leaderstats = { ...cur.leaderstats, ...initial.leaderstats };
      }
      if (initial.teamName !== undefined) cur.teamName = initial.teamName;
      if (initial.teamColor !== undefined) cur.teamColor = initial.teamColor;
      if (initial.health !== undefined) cur.health = initial.health;
      if (initial.maxHealth !== undefined) cur.maxHealth = initial.maxHealth;
      if (initial.walkSpeed !== undefined) cur.walkSpeed = initial.walkSpeed;
      if (initial.jumpPower !== undefined) cur.jumpPower = initial.jumpPower;
      if (initial.scale !== undefined) cur.scale = initial.scale;
      if (initial.forceField !== undefined) cur.forceField = Boolean(initial.forceField);
    }
    return cur;
  }

  public removePlayer(uid: string) {
    if (!uid) return;
    this.states.delete(uid);
  }

  public getState(uid: string): AuthoritativePlayerState | undefined {
    return uid ? this.states.get(uid) : undefined;
  }

  public getAllStates(): Map<string, AuthoritativePlayerState> {
    return this.states;
  }

  public getSnapshot(): Record<string, AuthoritativePlayerState> {
    const out: Record<string, AuthoritativePlayerState> = {};
    this.states.forEach((st, uid) => {
      out[uid] = {
        ...st,
        leaderstats: { ...st.leaderstats }
      };
    });
    return out;
  }

  public loadSnapshot(snapshot: Record<string, AuthoritativePlayerState> | undefined | null) {
    if (!snapshot || typeof snapshot !== 'object') return;
    Object.entries(snapshot).forEach(([uid, st]) => {
      if (!uid || !st) return;
      const existing = this.states.get(uid);
      if (!existing || (typeof st.rev === 'number' && st.rev >= existing.rev)) {
        const next: AuthoritativePlayerState = {
          uid,
          rev: typeof st.rev === 'number' ? st.rev : 1,
          leaderstats: st.leaderstats ? { ...st.leaderstats } : {},
          teamName: st.teamName ?? null,
          teamColor: st.teamColor,
          health: typeof st.health === 'number' ? st.health : 100,
          maxHealth: typeof st.maxHealth === 'number' ? st.maxHealth : 100,
          walkSpeed: typeof st.walkSpeed === 'number' ? st.walkSpeed : 16,
          jumpPower: typeof st.jumpPower === 'number' ? st.jumpPower : 50,
          scale: typeof st.scale === 'number' ? st.scale : 1,
          forceField: Boolean(st.forceField)
        };
        this.states.set(uid, next);
        this.notify(uid, next);
      }
    });
  }

  public emitFullSnapshotPatches() {
    if (!this.isAuthorityCheck() || !this.patchEmitter) return;
    this.states.forEach((st, uid) => {
      st.rev += 1;
      this.notify(uid, st);
      this.patchEmitter?.({
        uid,
        rev: st.rev,
        patch: {
          leaderstats: { ...st.leaderstats },
          teamName: st.teamName ?? null,
          teamColor: st.teamColor,
          health: st.health,
          maxHealth: st.maxHealth,
          walkSpeed: st.walkSpeed,
          scale: st.scale,
          forceField: Boolean(st.forceField)
        }
      });
    });
  }

  private commitPatch(
    uid: string,
    patch: Partial<Omit<AuthoritativePlayerState, 'uid' | 'rev'>>
  ): AuthoritativePlayerState | null {
    if (!uid) return null;
    if (!this.isAuthorityCheck()) return null;
    const cur = this.ensurePlayer(uid);
    cur.rev += 1;
    if (patch.leaderstats) {
      cur.leaderstats = { ...cur.leaderstats, ...patch.leaderstats };
    }
    if (patch.teamName !== undefined) cur.teamName = patch.teamName;
    if (patch.teamColor !== undefined) cur.teamColor = patch.teamColor;
    if (patch.health !== undefined) cur.health = patch.health;
    if (patch.maxHealth !== undefined) cur.maxHealth = patch.maxHealth;
    if (patch.walkSpeed !== undefined) cur.walkSpeed = patch.walkSpeed;
    if (patch.jumpPower !== undefined) cur.jumpPower = patch.jumpPower;
    if (patch.scale !== undefined) cur.scale = patch.scale;
    if (patch.forceField !== undefined) cur.forceField = Boolean(patch.forceField);

    this.notify(uid, cur);
    this.patchEmitter?.({
      uid,
      rev: cur.rev,
      patch: {
        ...patch,
        ...(patch.leaderstats ? { leaderstats: { ...cur.leaderstats } } : {})
      }
    });
    return cur;
  }

  public applyPatch(payload: PlayerStatePatchPayload): boolean {
    if (!payload || !payload.uid) return false;
    const cur = this.ensurePlayer(payload.uid);
    if (typeof payload.rev === 'number' && payload.rev <= cur.rev) {
      return false;
    }
    cur.rev = typeof payload.rev === 'number' ? payload.rev : cur.rev + 1;
    const p = payload.patch || {};
    if (p.leaderstats) {
      cur.leaderstats = { ...cur.leaderstats, ...p.leaderstats };
    }
    if (p.teamName !== undefined) cur.teamName = p.teamName;
    if (p.teamColor !== undefined) cur.teamColor = p.teamColor;
    if (p.health !== undefined) cur.health = p.health;
    if (p.maxHealth !== undefined) cur.maxHealth = p.maxHealth;
    if (p.walkSpeed !== undefined) cur.walkSpeed = p.walkSpeed;
    if (p.jumpPower !== undefined) cur.jumpPower = p.jumpPower;
    if (p.scale !== undefined) cur.scale = p.scale;
    if (p.forceField !== undefined) cur.forceField = Boolean(p.forceField);

    this.notify(payload.uid, cur);
    return true;
  }

  public getStat(uid: string, statName: string): string | number {
    return this.states.get(uid)?.leaderstats?.[statName] ?? 0;
  }

  public setStat(uid: string, statName: string, value: string | number) {
    const cleanName = String(statName || '').trim();
    if (!cleanName || !uid) return;
    const cur = this.ensurePlayer(uid);
    const nextStats = { ...cur.leaderstats, [cleanName]: value };
    this.commitPatch(uid, { leaderstats: nextStats });
  }

  public addStat(uid: string, statName: string, delta: number) {
    const cleanName = String(statName || '').trim();
    if (!cleanName || !uid) return;
    const cur = this.ensurePlayer(uid);
    const curVal = Number(cur.leaderstats?.[cleanName] ?? 0) || 0;
    const nextVal = curVal + (Number(delta) || 0);
    const nextStats = { ...cur.leaderstats, [cleanName]: nextVal };
    this.commitPatch(uid, { leaderstats: nextStats });
  }

  public setTeam(uid: string, teamName: string | null, teamColor?: string) {
    if (!uid) return;
    this.commitPatch(uid, { teamName: teamName ?? null, teamColor });
  }

  public setHealth(uid: string, health: number) {
    if (!uid) return;
    const cur = this.ensurePlayer(uid);
    const maxH = cur.maxHealth ?? 100;
    const clamped = Math.max(0, Math.min(maxH, isNaN(health) ? maxH : health));
    this.commitPatch(uid, { health: clamped });
  }

  public setMaxHealth(uid: string, maxHealth: number) {
    if (!uid) return;
    const mh = Math.max(1, Number(maxHealth) || 100);
    const cur = this.ensurePlayer(uid);
    const nextH = Math.min(cur.health ?? mh, mh);
    this.commitPatch(uid, { maxHealth: mh, health: nextH });
  }

  public setWalkSpeed(uid: string, walkSpeed: number) {
    if (!uid) return;
    const spd = Math.max(0, Math.min(100, isNaN(walkSpeed) ? 16 : walkSpeed));
    this.commitPatch(uid, { walkSpeed: spd });
  }

  public setScale(uid: string, scale: number) {
    if (!uid) return;
    const scl = Math.max(0.1, Math.min(5, Number(scale) || 1));
    this.commitPatch(uid, { scale: scl });
  }

  public setForceField(uid: string, active: boolean) {
    if (!uid) return;
    const next = Boolean(active);
    const cur = this.states.get(uid);
    if (cur && Boolean(cur.forceField) === next) return;
    this.commitPatch(uid, { forceField: next });
  }

  private notify(uid: string, st: AuthoritativePlayerState) {
    const copy: AuthoritativePlayerState = {
      ...st,
      leaderstats: { ...st.leaderstats }
    };
    this.changeListeners.forEach(cb => {
      try { cb(uid, copy); } catch {}
    });
  }
}

export const playerStateStore = new PlayerStateStore();
