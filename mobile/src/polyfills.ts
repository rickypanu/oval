/**
 * Runs before anything else (see index.js). Node.js functions some packages call that
 * React Native doesn't have: calling one would stop the module from loading.
 */
type Proc = { env: Record<string, string | undefined>; emitWarning?: (...args: unknown[]) => void };
const g = globalThis as unknown as { process?: Proc };
const proc: Proc = g.process ?? (g.process = { env: {} });
if (typeof proc.emitWarning !== 'function') {
  proc.emitWarning = (...args: unknown[]) => {
    if (__DEV__) console.warn('[warning]', ...args);
  };
}
