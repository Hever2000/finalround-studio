/**
 * Candados entre pestañas (Web Locks). El navegador los suelta solo cuando la
 * pestaña se cierra o se cae, así que nunca queda uno tomado por nadie.
 */

export type ReleaseLock = () => void;

interface LockOptions {
  /** Cuánto se espera a que lo suelte quien lo tiene. */
  waitMs: number;
  signal?: AbortSignal;
}

/** Lo toma hasta que se suelte. `null` si no se consiguió. Un navegador sin candados nunca bloquea a nadie. */
export async function acquireLock(name: string, { waitMs, signal }: LockOptions): Promise<ReleaseLock | null> {
  if (signal?.aborted) return null;
  const locks: LockManager | undefined = globalThis.navigator?.locks;
  if (!locks) return () => {};
  const waiting = new AbortController();
  const stop = () => waiting.abort();
  const timer = setTimeout(stop, waitMs);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return await new Promise<ReleaseLock>((resolve, reject) => {
      locks.request(name, { signal: waiting.signal }, () => new Promise<void>((release) => resolve(() => release()))).catch(reject);
    });
  } catch {
    return waiting.signal.aborted ? null : () => {};
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** Corre `task` con el candado tomado, solo si está libre ya mismo. Sin candados no la corre: no se sabe si otra pestaña lo usa. */
export async function runIfFree(name: string, task: () => Promise<void>): Promise<void> {
  const locks: LockManager | undefined = globalThis.navigator?.locks;
  await locks?.request(name, { ifAvailable: true }, async (lock) => {
    if (lock) await task();
  });
}

/** Los que tiene alguna pestaña en este momento. */
export async function heldLocks(): Promise<ReadonlySet<string>> {
  const { held = [] } = (await globalThis.navigator?.locks?.query()) ?? {};
  return new Set(held.map(({ name }) => name ?? ''));
}
