import { createStore } from 'zustand/vanilla';

/**
 * Los trabajos largos de esta pestaña. Mientras haya alguno, salir o recargar lo
 * cortaría, y la pantalla no se apaga: en un teléfono bloqueado, iOS puede frenar la página.
 */

export type JobKind = 'import' | 'export';

/** Cuántos hay en curso de cada tipo. */
export const jobsStore = createStore<Record<JobKind, number>>(() => ({ import: 0, export: 0 }));

export const isWorking = (jobs = jobsStore.getState()): boolean => jobs.import + jobs.export > 0;

const change = (kind: JobKind, by: 1 | -1) => jobsStore.setState((jobs) => ({ [kind]: jobs[kind] + by }));

/** Devuelve cómo avisar que terminó, bien o mal. Avisar de más no cuenta dos veces. */
export function startJob(kind: JobKind): () => void {
  change(kind, 1);
  void keepScreenOn();
  let isDone = false;
  return () => {
    if (isDone) return;
    isDone = true;
    change(kind, -1);
    if (!isWorking()) letScreenOff();
  };
}

let screenLock: WakeLockSentinel | null = null;
let isAsking = false;

/** Es una ayuda: si el navegador no lo tiene o se niega, por ejemplo con poca batería, el trabajo sigue igual. */
async function keepScreenOn(): Promise<void> {
  const wakeLock: WakeLock | undefined = globalThis.navigator?.wakeLock;
  if (!wakeLock) return;
  document.addEventListener('visibilitychange', onVisibility);
  if (isAsking || (screenLock && !screenLock.released)) return;
  isAsking = true;
  try {
    screenLock = await wakeLock.request('screen');
  } catch {
    screenLock = null;
  }
  isAsking = false;
  // Pudo terminar todo mientras el navegador respondía.
  if (!isWorking()) letScreenOff();
}

/** El sistema lo suelta al ocultar la página. */
function onVisibility(): void {
  if (document.visibilityState === 'visible') void keepScreenOn();
}

function letScreenOff(): void {
  globalThis.document?.removeEventListener('visibilitychange', onVisibility);
  void screenLock?.release().catch(() => undefined);
  screenLock = null;
}
