export interface StorageEstimateBytes {
  usedBytes: number;
  quotaBytes: number;
}

/** `null` cuando el navegador no informa la cuota. */
export async function estimateStorage(): Promise<StorageEstimateBytes | null> {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return usage === undefined || !quota ? null : { usedBytes: usage, quotaBytes: quota };
  } catch {
    return null;
  }
}

/** Pide que el sistema no borre los datos por su cuenta. Puede negarse. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/** Dexie envuelve el error original en `inner`. */
export function isQuotaError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, inner } = error as { name?: string; inner?: unknown };
  return name === 'QuotaExceededError' || (inner !== undefined && inner !== error && isQuotaError(inner));
}

/** Hay que abrirlo para saberlo: en modo privado, algunos navegadores lo ofrecen y después lo niegan. */
export async function isStorageSupported(): Promise<boolean> {
  try {
    await navigator.storage.getDirectory();
    return 'indexedDB' in globalThis;
  } catch {
    return false;
  }
}
