import { lockProject } from '../db/projectLock';
import { projectsRepo } from '../db/projectsRepo';
import { sourcesRepo } from '../db/sourcesRepo';
import { deletePcm } from './pcmStore';

/** `busy`: los proyectos que la usan y están abiertos en otra pestaña. Vacío si se borró. */
export interface SongRemoval {
  busy: string[];
}

/**
 * Borra una canción de la biblioteca y su audio. Los proyectos que la usan quedan sin
 * él, así que se toman sus candados: abiertos en otra pestaña, dejarían de sonar.
 */
export async function removeSong(sourceId: string): Promise<SongRemoval> {
  const projects = await projectsRepo.using(sourceId);
  const locks = await Promise.all(projects.map(({ id }) => lockProject(id)));
  try {
    const busy = projects.filter((_, index) => locks[index] === null).map(({ name }) => name);
    if (busy.length === 0) {
      await sourcesRepo.remove([sourceId]);
      // Sin la fila, un archivo que no se pueda borrar ahora se limpia al abrir la app.
      await deletePcm(sourceId).catch(() => undefined);
    }
    return { busy };
  } finally {
    for (const release of locks) release?.();
  }
}
