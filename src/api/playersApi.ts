function safeSetProp(obj: any, key: string, value: any) {
  if (!obj) return;
  try {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (desc && !desc.set && (desc.get || desc.writable === false)) {
      return;
    }
    obj[key] = value;
  } catch {}
}

export class PlayerRegistry {
  private byUid = new Map<string, any>();
  private localUid: string = '';
  private hostUid: string | null = null;
  private localProxy: any = null;

  public reset() {
    this.byUid.clear();
    this.localProxy = null;
  }

  public setIdentity(myUid: string, hostUid: string | null) {
    this.localUid = myUid || 'local';
    this.hostUid = hostUid;
    this.refreshHostFlags();
  }

  public registerLocal(proxy: any, myUid: string, isHost: boolean) {
    this.localUid = myUid || 'local';
    this.localProxy = proxy;
    if (proxy) {
      safeSetProp(proxy, 'uid', this.localUid);
      safeSetProp(proxy, '_uid', this.localUid);
      safeSetProp(proxy, '_isHost', isHost);
      safeSetProp(proxy, 'isHost', isHost);
      if (isHost) {
        this.hostUid = this.localUid;
      }
      this.byUid.set(this.localUid, proxy);
    }
    this.refreshHostFlags();
  }

  public upsertRemote(rp: any, createProxy: (rp: any) => any): { proxy: any; isNew: boolean } {
    const uid = rp?.uid || rp?.id || rp?._id || '';
    if (!uid) {
      return { proxy: createProxy(rp), isNew: true };
    }
    if (uid === this.localUid && this.localProxy) {
      return { proxy: this.localProxy, isNew: false };
    }
    const existing = this.byUid.get(uid);
    if (existing) {
      if (typeof existing._updateBacking === 'function') {
        existing._updateBacking(rp);
      }
      const isH = Boolean(this.hostUid && uid === this.hostUid);
      safeSetProp(existing, '_isHost', isH);
      safeSetProp(existing, 'isHost', isH);
      return { proxy: existing, isNew: false };
    }
    const created = createProxy(rp);
    if (created) {
      safeSetProp(created, 'uid', uid);
      safeSetProp(created, '_uid', uid);
      const isH = Boolean(this.hostUid && uid === this.hostUid);
      safeSetProp(created, '_isHost', isH);
      safeSetProp(created, 'isHost', isH);
      this.byUid.set(uid, created);
    }
    return { proxy: created, isNew: true };
  }

  public remove(uid: string): any | undefined {
    if (!uid || uid === this.localUid) return undefined;
    const existing = this.byUid.get(uid);
    this.byUid.delete(uid);
    return existing;
  }

  public get(uid: string): any | undefined {
    if (!uid) return undefined;
    return this.byUid.get(uid);
  }

  public getLocal(): any | undefined {
    return this.localProxy || (this.localUid ? this.byUid.get(this.localUid) : undefined);
  }

  public getHost(): any | undefined {
    if (this.hostUid && this.byUid.has(this.hostUid)) {
      return this.byUid.get(this.hostUid);
    }
    for (const p of this.byUid.values()) {
      if (p?._isHost || p?.isHost) return p;
    }
    return this.localProxy;
  }

  public getAll(): any[] {
    return Array.from(this.byUid.values());
  }

  public find(queryArg: string): any | undefined {
    const target = String(queryArg || '').trim().toLowerCase();
    if (!target) return undefined;
    for (const p of this.byUid.values()) {
      const pUid = String(p?.uid || p?._remoteUid || '').toLowerCase();
      const pName = String(p?.name || p?.displayName || '').toLowerCase();
      if (pUid === target || pName === target) {
        return p;
      }
    }
    return undefined;
  }

  private refreshHostFlags() {
    this.byUid.forEach((p, uid) => {
      const isH = Boolean(this.hostUid ? uid === this.hostUid : (p === this.localProxy && p?._isHost));
      safeSetProp(p, '_isHost', isH);
      safeSetProp(p, 'isHost', isH);
    });
  }
}

export const playerRegistry = new PlayerRegistry();
