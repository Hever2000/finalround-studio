import { createClip, createProject } from '@/domain/operations';
import type { Clip, Project } from '@/domain/project';

/** Clip de `length` frames de la canción `sourceId`, con lo que se indique distinto. */
export function clipOf(id: string, length: number, patch: Partial<Clip> = {}): Clip {
  return { ...createClip({ id: `src-${id}`, frames: length }), id, ...patch };
}

export function projectOf(...clips: Clip[]): Project {
  return { ...createProject('Prueba'), clips };
}
