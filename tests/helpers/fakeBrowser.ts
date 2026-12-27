import { vi } from 'vitest';

/** `localStorage` en memoria. Devuelve lo guardado. */
export function stubLocalStorage(entries: Iterable<[string, string]> = []): Map<string, string> {
  const stored = new Map(entries);
  const methods = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  // Como el de verdad: sus claves son lo guardado.
  const handler: ProxyHandler<typeof methods> = {
    ownKeys: () => [...stored.keys()],
    getOwnPropertyDescriptor: (_, key) => (typeof key === 'string' && stored.has(key) ? { enumerable: true, configurable: true, value: stored.get(key) } : undefined),
  };
  vi.stubGlobal('localStorage', new Proxy(methods, handler));
  return stored;
}

/** Web Locks de una sola página: exclusivos y en orden de llegada. Se suma a lo que ya haya en `navigator`. */
export function stubLocks(): void {
  const held = new Set<string>();
  const queues = new Map<string, (() => void)[]>();
  const locks = {
    async request(name: string, { signal, ifAvailable }: { signal?: AbortSignal; ifAvailable?: boolean }, run: (lock: { name: string } | null) => Promise<void>) {
      if (held.has(name)) {
        if (ifAvailable) return run(null);
        await new Promise<void>((resolve, reject) => {
          const queue = queues.get(name) ?? [];
          queues.set(name, queue);
          queue.push(resolve);
          signal?.addEventListener('abort', () => {
            queues.set(name, queue.filter((waiting) => waiting !== resolve));
            reject(signal.reason as Error);
          });
        });
      }
      held.add(name);
      await run({ name });
      held.delete(name);
      queues.get(name)?.shift()?.();
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
  vi.stubGlobal('navigator', { ...globalThis.navigator, locks });
}
