export const RESERVED_NET_PREFIX = '__brk.';

export const isReservedNetChannel = (name: string): boolean => {
  return String(name || '').startsWith(RESERVED_NET_PREFIX);
};

export interface CodecDeps {
  luaToJs: (val: any) => any;
  isLuaTable?: (val: any) => boolean;
  createVec3: (x: number, y: number, z: number) => any;
  createColor: (r: number, g: number, b: number) => any;
  resolveEntityById: (id: string) => any | null;
  resolvePlayerByUid: (uid: string) => any | null;
}

export const encodeNetValue = (val: any, deps: CodecDeps, depth = 0): any => {
  if (depth > 10 || val === null || val === undefined) return val ?? null;
  const isLuaTable =
    typeof val === 'function' &&
    (deps.isLuaTable ? deps.isLuaTable(val) : (typeof val.get === 'function' && typeof val.has === 'function'));
  if (!isLuaTable && typeof val !== 'object') {
    if (typeof val === 'function') return null;
    return val;
  }
  if (val._isVec3) {
    return {
      __brkType: 'vec3',
      x: Number(val.x) || 0,
      y: Number(val.y) || 0,
      z: Number(val.z) || 0
    };
  }
  if (val._isColor) {
    return {
      __brkType: 'color',
      r: Number(val.r) || 0,
      g: Number(val.g) || 0,
      b: Number(val.b) || 0,
      hex: val.hex
    };
  }
  if (val._isRemotePlayer || val._id === 'PlayerLocal' || (val.uid && typeof val.setStat === 'function')) {
    const uid = val.uid || val._remoteUid || val._uid || '';
    if (uid) {
      return { __brkType: 'player', uid };
    }
  }
  if (val._isEntity && (val._id || val._raw?.id)) {
    return { __brkType: 'entity', id: val._id || val._raw.id };
  }

  const plain = deps.luaToJs(val);
  if (plain === null || plain === undefined || typeof plain !== 'object') {
    return plain;
  }
  if (Array.isArray(plain)) {
    return plain.map(item => encodeNetValue(item, deps, depth + 1));
  }
  const out: Record<string, any> = {};
  for (const k of Object.keys(plain)) {
    if (
      k === '_raw' ||
      k === '_physicsBody' ||
      k === '_events' ||
      k === '_notifyChanged' ||
      k === '_isDestroyed' ||
      k === '_virtualParent' ||
      k === '_localOnly' ||
      k === '_mesh' ||
      k === '_group'
    ) {
      continue;
    }
    out[k] = encodeNetValue(plain[k], deps, depth + 1);
  }
  return out;
};

export const decodeNetValue = (val: any, deps: CodecDeps, depth = 0): any => {
  if (depth > 10 || val === null || val === undefined) return val;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map(item => decodeNetValue(item, deps, depth + 1));
  }
  const tag = val.__brkType;
  if (tag === 'vec3') {
    return deps.createVec3(Number(val.x) || 0, Number(val.y) || 0, Number(val.z) || 0);
  }
  if (tag === 'color') {
    return deps.createColor(Number(val.r) || 0, Number(val.g) || 0, Number(val.b) || 0);
  }
  if (tag === 'entity' && typeof val.id === 'string') {
    return deps.resolveEntityById(val.id) ?? null;
  }
  if (tag === 'player' && typeof val.uid === 'string') {
    return deps.resolvePlayerByUid(val.uid) ?? null;
  }
  const out: Record<string, any> = {};
  for (const k of Object.keys(val)) {
    out[k] = decodeNetValue(val[k], deps, depth + 1);
  }
  return out;
};

export const encodeNetArgs = (args: any[], deps: CodecDeps): any[] => {
  return args.map(a => encodeNetValue(a, deps, 0));
};

export const decodeNetArgs = (payload: any, deps: CodecDeps): any[] => {
  if (Array.isArray(payload)) {
    return payload.map(a => decodeNetValue(a, deps, 0));
  }
  if (payload && typeof payload === 'object' && Array.isArray(payload.__brkArgs)) {
    return payload.__brkArgs.map((a: any) => decodeNetValue(a, deps, 0));
  }
  return [decodeNetValue(payload, deps, 0)];
};
