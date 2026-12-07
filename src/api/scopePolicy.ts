import {
  FUNCTION_LOCALITY_MATRIX,
  type FunctionLocality,
  type FunctionReplicationSpec
} from '../services/scriptReplicationService';

export type ScriptScope = 'server' | 'client';
export type ApiScopeKind = 'server' | 'client' | 'shared';
export type { FunctionLocality, FunctionReplicationSpec };
export { FUNCTION_LOCALITY_MATRIX };

export interface ScriptContextSnapshot {
  scope?: ScriptScope;
  player?: any;
  aimDir?: any;
  hitPoint?: { x: number; y: number; z: number } | null;
  hitEntity?: any;
  scriptId?: string;
  scriptName?: string;
}

export const API_SCOPE: Record<string, ApiScopeKind> = Object.fromEntries(
  Object.values(FUNCTION_LOCALITY_MATRIX).map(spec => [spec.api, spec.legacyScope])
);

export const getApiReplicationSpec = (apiName: string): FunctionReplicationSpec | undefined =>
  FUNCTION_LOCALITY_MATRIX[apiName];

const warnedScopePairs = new Set<string>();
const callbackContextMap = new WeakMap<object, ScriptContextSnapshot>();

export const resetScopeWarnings = () => {
  warnedScopePairs.clear();
};

export const bindCallbackContext = <T>(cb: T, snapshot: ScriptContextSnapshot): T => {
  if (!cb || (typeof cb !== 'function' && typeof cb !== 'object')) return cb;
  try {
    callbackContextMap.set(cb as unknown as object, {
      scope: snapshot.scope,
      player: snapshot.player,
      aimDir: snapshot.aimDir,
      hitPoint: snapshot.hitPoint ?? null,
      hitEntity: snapshot.hitEntity ?? null,
      scriptId: snapshot.scriptId,
      scriptName: snapshot.scriptName
    });
  } catch {}
  return cb;
};

export const getCallbackContext = (cb: any): ScriptContextSnapshot | undefined => {
  if (!cb || (typeof cb !== 'function' && typeof cb !== 'object')) return undefined;
  return callbackContextMap.get(cb);
};

export const emitScopedWarningOnce = (
  key: string,
  message: string,
  scope: ScriptScope,
  scriptName: string | undefined,
  logFn: (msg: string, source: 'client' | 'server', scriptName?: string) => void
) => {
  if (warnedScopePairs.has(key)) return;
  warnedScopePairs.add(key);
  logFn(`[Warn] ${message}`, scope, scriptName);
};

export const assertScope = (
  ctx: { scope?: ScriptScope; scriptId?: string; scriptName?: string },
  apiName: string,
  expected: ApiScopeKind,
  logFn: (msg: string, source: 'client' | 'server', scriptName?: string) => void,
  detail?: string
): boolean => {
  const actual = ctx.scope;
  if (!actual || expected === 'shared' || actual === expected) {
    return true;
  }
  const key = `${ctx.scriptId || 'global'}::${apiName}::${actual}->${expected}`;
  const extra = detail ? ` ${detail}` : '';
  emitScopedWarningOnce(
    key,
    `[Scope] '${apiName}' is ${expected}-only, called from ${actual} scope${ctx.scriptName ? ` (${ctx.scriptName})` : ''}.${extra}`,
    actual,
    ctx.scriptName,
    logFn
  );
  return false;
};
