import { lockProject, projectsRepo, sourcesRepo } from '@/core/db';
import { Player } from '@/core/playback';
import { es } from '@/core/i18n';
import { isPcmComplete, isQuotaError } from '@/core/storage';
import type { Source } from '@/domain/project';
import { ImportQueue, takeFiles } from '@/features/import';
import { defaultName } from '@/features/projects';
import { showToast } from '@/ui/toast';
import type { EditorSession } from './model/context';
import { EditorController, type EditorData } from './model/EditorController';

/** `null` si el proyecto no existe. */
async function loadEditorData(id: string): Promise<EditorData | null> {
  const project = await projectsRepo.open(id);
  if (!project) return null;
  const ids = [...new Set(project.clips.map(({ sourceId }) => sourceId))];
  const [sources, analyses] = await Promise.all([sourcesRepo.getMany(ids), sourcesRepo.getAnalyses(ids)]);
  const found = new Map(sources.map((source) => [source.id, source]));
  const checks = await Promise.all(ids.map((sourceId) => isPcmComplete({ id: sourceId, frames: found.get(sourceId)?.frames ?? Infinity })));
  return { project, sources, analyses, missing: ids.filter((_, index) => !checks[index]) };
}

function openSession(data: EditorData, release: () => void): EditorSession {
  const controller = new EditorController({ ...data, player: new Player(), save: (project) => projectsRepo.save(project), saveDraft: (project) => projectsRepo.saveDraft(project), isFull: isQuotaError });
  const imports = new ImportQueue((source) => addSongs(controller, [source]));
  const files = takeFiles(data.project.id);
  if (files.length > 0) imports.add(files);
  return { controller, imports, release };
}

/** Suma al proyecto canciones que ya están guardadas. */
async function addSongs(controller: EditorController, sources: readonly Source[]): Promise<void> {
  const analyses = await sourcesRepo.getAnalyses(sources.map(({ id }) => id));
  for (const { name } of controller.addSources(sources, analyses)) showToast(es.editor.recovered(name));
}

/** Lo mismo, a pedido de la persona: si falla, se lo dice. */
export const addSavedSongs = (controller: EditorController, sources: readonly Source[]): Promise<void> => addSongs(controller, sources).catch(() => showToast(es.songs.addFailed));

/** `busy`: está abierto en otra pestaña. */
export type OpenResult = { status: 'ready'; session: EditorSession } | { status: 'missing' | 'busy' };

/** Con `signal` cancelado no abre nada: quien lo pidió ya no está. */
export async function openEditor(id: string, signal: AbortSignal): Promise<OpenResult> {
  const release = await lockProject(id, signal);
  if (!release) return { status: 'busy' };
  try {
    const data = await loadEditorData(id);
    if (data && !signal.aborted) return { status: 'ready', session: openSession(data, release) };
  } catch (error) {
    release();
    throw error;
  }
  release();
  return { status: 'missing' };
}

/** Guarda lo pendiente. Un proyecto que nadie llegó a usar no queda en la lista. */
export async function closeSession({ controller, imports, release }: EditorSession): Promise<void> {
  imports.dispose();
  const { isUntouched, project } = controller;
  if (!(await controller.dispose())) showToast(es.editor.saveFailed);
  if (isUntouched) await projectsRepo.removeIfUnused(project.id, defaultName()).catch(() => undefined);
  // Recién ahora: quien lo abra después tiene que encontrar todo guardado.
  release();
}
