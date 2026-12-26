import type { Project } from '@/domain/project';
import { layoutProject, type Layout } from '@/domain/timeline';

const layouts = new WeakMap<Project, Layout>();

/** `layoutProject` recordado: lo piden la onda, los controles y cada cuadro de la reproducción. */
export function layoutOf(project: Project): Layout {
  const known = layouts.get(project);
  if (known) return known;
  const layout = layoutProject(project);
  layouts.set(project, layout);
  return layout;
}
