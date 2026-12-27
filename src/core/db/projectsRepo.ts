import { createId } from '@/domain/id';
import { isUnused, renameProject } from '@/domain/operations';
import type { Project } from '@/domain/project';
import { db } from './database';
import { readDraft, readDrafts, removeDraft, writeDraft, type Draft } from './drafts';
import { runIfClosed } from './projectLock';

const HOUR_MS = 3_600_000;

/** Pasa un borrador a la base si es más nuevo que lo guardado. El de un proyecto eliminado se descarta. */
async function recover({ project, raw }: Draft): Promise<void> {
  await db.transaction('rw', db.projects, async () => {
    const saved = await db.projects.get(project.id);
    if (saved && saved.updatedAt < project.updatedAt) await db.projects.put(project);
  });
  removeDraft(project.id, raw);
}

/** Nada que perder: ni lo guardado, ni un borrador que no se pudo pasar a la base. */
function isDisposable(saved: Project, defaultName: string): boolean {
  const draft = readDraft(saved.id);
  return isUnused(saved, defaultName) && (!draft || isUnused(draft.project, defaultName));
}

export const projectsRepo = {
  /** Los últimos editados primero. */
  list: async (): Promise<Project[]> => (await db.projects.orderBy('updatedAt').toArray()).toReversed(),

  /** Los que hay para mostrar. Uno que nadie usó puede seguir guardado: está abierto, o la página se cerró antes de borrarlo. */
  listUsed: async (defaultName: string): Promise<Project[]> => (await projectsRepo.list()).filter((project) => !isDisposable(project, defaultName)),

  get: (id: string): Promise<Project | undefined> => db.projects.get(id),

  /** Como `get`, con los cambios que no se llegaron a guardar al cerrar. */
  async open(id: string): Promise<Project | undefined> {
    const draft = readDraft(id);
    if (draft) await recover(draft).catch(() => undefined);
    const saved = await db.projects.get(id);
    // Sigue ahí solo si no se pudo pasar a la base, por ejemplo sin espacio.
    const pending = readDraft(id)?.project;
    return saved && pending && pending.updatedAt > saved.updatedAt ? pending : saved;
  },

  async create(project: Project): Promise<void> {
    await db.projects.add(project);
  },

  /** Reemplaza lo guardado. Falla si el proyecto ya no está: guardarlo lo haría volver después de eliminado. */
  async save(project: Project): Promise<void> {
    const updatedAt = Date.now();
    await db.transaction('rw', db.projects, async () => {
      if (!(await db.projects.get(project.id))) throw new Error('El proyecto se eliminó');
      await db.projects.put({ ...project, updatedAt });
    });
    const draft = readDraft(project.id);
    if (draft && draft.project.updatedAt <= updatedAt) removeDraft(project.id, draft.raw);
  },

  /** Copia de emergencia, en el momento, de lo que todavía no se guardó. */
  saveDraft: writeDraft,

  /**
   * Los proyectos que usan una canción. Cuenta también lo que un borrador todavía no
   * pasó a la base, salvo el de un proyecto eliminado.
   */
  using: async (sourceId: string): Promise<Project[]> => (await projectsRepo.usage()).get(sourceId) ?? [],

  /** Lo mismo para todas las canciones a la vez. */
  async usage(): Promise<Map<string, Project[]>> {
    const saved = await projectsRepo.list();
    const drafts = new Map(readDrafts().map(({ project }) => [project.id, project]));
    const usage = new Map<string, Project[]>();
    for (const project of saved) {
      const clips = [...project.clips, ...(drafts.get(project.id)?.clips ?? [])];
      for (const id of new Set(clips.map(({ sourceId }) => sourceId))) usage.set(id, [...(usage.get(id) ?? []), project]);
    }
    return usage;
  },

  /** Al abrir la app, antes de mostrar o limpiar nada. */
  async recoverDrafts(): Promise<void> {
    // Uno que no se pueda pasar queda para la próxima.
    await Promise.allSettled(readDrafts().map(recover));
  },

  async rename(id: string, name: string): Promise<void> {
    await db.transaction('rw', db.projects, async () => {
      const project = await db.projects.get(id);
      const renamed = project && renameProject(project, name);
      if (renamed && renamed !== project) await projectsRepo.save(renamed);
    });
  },

  /** La copia comparte las canciones: no ocupa más espacio. `undefined` si el original ya no está. */
  async duplicate(id: string, name: string): Promise<Project | undefined> {
    const project = await db.projects.get(id);
    if (!project) return undefined;
    const now = Date.now();
    const copy: Project = { ...project, id: createId(), name: name.trim() || project.name, createdAt: now, updatedAt: now };
    await db.projects.add(copy);
    return copy;
  },

  /** Sus canciones siguen en la biblioteca. */
  async remove(id: string): Promise<void> {
    await db.projects.delete(id);
    removeDraft(id);
  },

  /** Borra un proyecto que nadie usó. Mira lo guardado: otra pestaña pudo haberle puesto canciones. */
  async removeIfUnused(id: string, defaultName: string): Promise<void> {
    await db.transaction('rw', db.projects, async () => {
      const saved = await db.projects.get(id);
      if (saved && isDisposable(saved, defaultName)) await db.projects.delete(id);
    });
  },

  /**
   * Borra los que nadie usó y quedaron de una página que se cerró antes de hacerlo. Los
   * abiertos no se tocan, ni los de la última hora: recién creados, pueden estar por abrirse.
   */
  async removeUnused(defaultName: string, now = Date.now()): Promise<void> {
    const old = (await projectsRepo.list()).filter((project) => now - project.updatedAt > HOUR_MS && isDisposable(project, defaultName));
    // Uno que no se pueda borrar no frena a los demás: se reintenta la próxima vez.
    await Promise.allSettled(old.map(({ id }) => runIfClosed(id, () => projectsRepo.removeIfUnused(id, defaultName))));
  },
};
