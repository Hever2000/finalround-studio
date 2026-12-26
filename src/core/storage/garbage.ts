import { db } from '../db/database';
import { deletePcm, listPcm } from './pcmStore';

const HOUR_MS = 3_600_000;

/**
 * Borra los archivos de audio sin canción, que deja una importación interrumpida. Las
 * canciones se quedan aunque ningún proyecto las use: solo las borra la persona. Lo de
 * la última hora se conserva: puede ser una importación que todavía no terminó.
 */
export async function collectGarbage(now = Date.now()): Promise<void> {
  // Primero los archivos: una canción que se agregue mientras tanto ya aparece entre las conocidas.
  const files = await listPcm();
  const known = new Set(await db.sources.toCollection().primaryKeys());
  const orphans = files.filter(({ sourceId, lastModified }) => !known.has(sourceId) && now - lastModified > HOUR_MS);
  // Uno que no se pueda borrar no frena a los demás: se reintenta la próxima vez.
  await Promise.allSettled(orphans.map(({ sourceId }) => deletePcm(sourceId)));
}
