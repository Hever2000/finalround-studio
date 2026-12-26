import { Link } from 'react-router';
import { es } from '@/core/i18n';
import { formatTime } from '@/domain/format';
import type { Project } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { MiniWaveform, type Analyses } from '@/features/waveform';
import { relativeDate } from './relativeDate';

/** Un proyecto en una lista: su onda es lo que lo distingue de los demás. */
export function ProjectLink({ project, analyses }: { project: Project; analyses: Analyses }) {
  const { total } = layoutProject(project);
  return (
    <Link to={`/editor/${project.id}`} viewTransition className="block min-w-0 flex-1 rounded-md px-3 py-2.5 hover:bg-raised/60">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-semibold">{project.name}</span>
        <span className="tabular shrink-0 text-sm text-muted">{total > 0 ? formatTime(total) : es.projects.empty}</span>
      </span>
      {total > 0 && <MiniWaveform project={project} analyses={analyses} className="mt-1 h-9" />}
      <span className="mt-0.5 block text-xs text-muted">{relativeDate(project.updatedAt)}</span>
    </Link>
  );
}
