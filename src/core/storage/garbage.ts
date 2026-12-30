import { db } from '../db/database';
import { createId } from '@/domain/id';
import { acquireLock, heldLocks, type ReleaseLock } from '../locks';
import { deletePcm, listPcm } from './pcmStore';

const HOUR_MS = 3_600_000;
const IMPORTING = 'finalround-studio.importing.';

/** Avisa a las otras pestañas que acá se está importando, hasta que se suelte. Hay que tomarlo antes de escribir audio. */
export async function claimImports(): Promise<ReleaseLock> {
  // El nombre es único, así que nadie más lo tiene: la espera solo cubre a un navegador lento.
  return (await acquireLock(`${IMPORTING}${createId()}`, { waitMs: 60_000 })) ?? (() => {});
}

/** Si alguna pestaña puede estar importando. Sin candados no hay cómo saberlo. */
async function mayBeImporting(): Promise<boolean> {
  if (!globalThis.navigator?.locks) return true;
  try {
    return [...(await heldLocks())].some((name) => name.startsWith(IMPORTING));
  } catch {
    return true;
  }
}

/**
 * Borra los archivos de audio sin canción, que deja una importación interrumpida. Las
 * canciones se quedan aunque ningún proyecto las use: solo las borra la persona. Si
 * alguna pestaña puede estar importando, se conserva lo de la última hora.
 */
export async function collectGarbage(now = Date.now()): Promise<void> {
  // En este orden: si una importación termina mientras tanto, su canción ya aparece entre las conocidas.
  const files = await listPcm();
  const keepsRecent = await mayBeImporting();
  const known = new Set(await db.sources.toCollection().primaryKeys());
  const orphans = files.filter(({ sourceId, lastModified }) => !known.has(sourceId) && (!keepsRecent || now - lastModified > HOUR_MS));
  // Uno que no se pueda borrar no frena a los demás: se reintenta la próxima vez.
  await Promise.allSettled(orphans.map(({ sourceId }) => deletePcm(sourceId)));
}
