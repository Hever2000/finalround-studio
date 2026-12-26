import type { Project } from './project';

export const HISTORY_LIMIT = 100;

export interface History {
  /** Del más viejo al más nuevo. */
  past: readonly Project[];
  present: Project;
  /** El primero es el próximo a rehacer. */
  future: readonly Project[];
}

export const createHistory = (project: Project): History => ({ past: [], present: project, future: [] });

/** Suma un paso. Un proyecto igual al actual no cuenta como cambio. */
export function push(history: History, project: Project): History {
  if (project === history.present) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: project, future: [] };
}

/**
 * Cambia el paso actual sin sumar otro. Para arrastrar un control: `push` con el
 * primer valor y `replacePresent` con los demás, y todo se deshace de una vez.
 */
export function replacePresent(history: History, project: Project): History {
  return project === history.present ? history : { ...history, present: project };
}

export function undo(history: History): History {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future };
}
