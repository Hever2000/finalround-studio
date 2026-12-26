import { acquireLock, type ReleaseLock } from '../locks';

/** Al recargar, la página anterior puede tardar un momento en soltarlo. */
const WAIT_MS = 1500;

/**
 * Un proyecto se cambia desde un solo lugar a la vez: si no, el último en guardar
 * pisaría lo del otro. `null` si está abierto en otra pestaña.
 */
export const lockProject = (id: string, signal?: AbortSignal): Promise<ReleaseLock | null> => acquireLock(`finalround-studio.project.${id}`, { waitMs: WAIT_MS, signal });
