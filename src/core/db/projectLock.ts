import { acquireLock, runIfFree, type ReleaseLock } from '../locks';

/** Al recargar, la página anterior puede tardar un momento en soltarlo. */
const WAIT_MS = 1500;

const lockName = (id: string): string => `finalround-studio.project.${id}`;

/**
 * Un proyecto se cambia desde un solo lugar a la vez: si no, el último en guardar
 * pisaría lo del otro. `null` si está abierto en otra pestaña.
 */
export const lockProject = (id: string, signal?: AbortSignal): Promise<ReleaseLock | null> => acquireLock(lockName(id), { waitMs: WAIT_MS, signal });

/** Corre `task` solo si ninguna pestaña lo tiene abierto, y sin dejar que lo abran mientras tanto. */
export const runIfClosed = (id: string, task: () => Promise<void>): Promise<void> => runIfFree(lockName(id), task);
