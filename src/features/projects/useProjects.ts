import { useLiveQuery } from 'dexie-react-hooks';
import { projectsRepo, sourcesRepo } from '@/core/db';
import type { Project } from '@/domain/project';
import type { Analyses } from '@/features/waveform';

export interface ProjectList {
  projects: Project[];
  /** Hay más que los pedidos. */
  hasMore: boolean;
  analyses: Analyses;
}

/** Los últimos editados primero. `undefined` mientras se leen. */
export function useProjects(limit = Infinity): ProjectList | undefined {
  return useLiveQuery(async () => {
    const all = await projectsRepo.list();
    const projects = all.slice(0, limit);
    const ids = new Set(projects.flatMap(({ clips }) => clips.map(({ sourceId }) => sourceId)));
    return { projects, hasMore: all.length > projects.length, analyses: await sourcesRepo.getAnalyses([...ids]) };
  }, [limit]);
}
