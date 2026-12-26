import type { Project } from '@/domain/project';

// Al cerrar o recargar, IndexedDB puede no llegar a guardar. `localStorage` es lo
// único que escribe en el momento. Si falla no pasa nada: el guardado normal sigue.

const PREFIX = 'finalround-studio.draft.';

export interface Draft {
  project: Project;
  /** Lo guardado tal cual, para saber si cambió mientras tanto. */
  raw: string;
}

export function writeDraft(project: Project): void {
  try {
    localStorage.setItem(PREFIX + project.id, JSON.stringify({ ...project, updatedAt: Date.now() }));
  } catch {
    // Sin espacio o sin permiso.
  }
}

export function readDraft(id: string): Draft | null {
  try {
    const raw = localStorage.getItem(PREFIX + id);
    if (raw === null) return null;
    const project = JSON.parse(raw) as Project | null;
    if (project?.id === id && Array.isArray(project.clips) && typeof project.updatedAt === 'number') return { project, raw };
    localStorage.removeItem(PREFIX + id);
  } catch {
    // Ilegible: es como si no estuviera.
  }
  return null;
}

export function readDrafts(): Draft[] {
  try {
    const ids = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX)).map((key) => key.slice(PREFIX.length));
    return ids.map(readDraft).filter((draft) => draft !== null);
  } catch {
    return [];
  }
}

/** Con `raw`, solo si sigue siendo ese: otra pestaña pudo escribir uno más nuevo. */
export function removeDraft(id: string, raw?: string): void {
  try {
    if (raw === undefined || localStorage.getItem(PREFIX + id) === raw) localStorage.removeItem(PREFIX + id);
  } catch {
    // Queda para la próxima.
  }
}
