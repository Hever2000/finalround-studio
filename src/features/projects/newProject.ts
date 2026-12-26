import { es } from '@/core/i18n';
import { projectsRepo } from '@/core/db';
import { addSources, createProject, renameProject } from '@/domain/operations';
import type { Project, Source } from '@/domain/project';

/** Hasta que tenga una canción o un nombre propio. */
export const defaultName = (): string => es.projects.defaultName;

/** Con canciones, se llama como la primera. */
export async function createSavedProject(songs: readonly Source[] = []): Promise<Project> {
  const [first] = songs;
  const blank = addSources(createProject(defaultName()), songs);
  const project = first ? renameProject(blank, first.name) : blank;
  await projectsRepo.create(project);
  return project;
}
