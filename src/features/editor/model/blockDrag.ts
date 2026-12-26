import { shiftClip, trimEdge } from '@/domain/operations';
import type { Project } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';

/** De dónde se agarra un fragmento: sus bordes lo recortan y la pestaña lo corre. */
export type BlockPart = 'start' | 'end' | 'move';

export interface BlockDrag {
  clipId: string;
  part: BlockPart;
}

interface DragStep {
  clipId: string;
  part: BlockPart;
  /** Frames de salida que se movió el dedo desde el comienzo. */
  by: number;
  sourceFrames: number;
  /** A esta distancia del fragmento anterior, se pega. */
  snap?: number;
}

/** El proyecto después de arrastrar un fragmento, partiendo de cómo estaba al agarrarlo. */
export function dragBlock(project: Project, { clipId, part, by, sourceFrames, snap = 0 }: DragStep): Project {
  const item = layoutProject(project).items.find(({ clip }) => clip.id === clipId);
  if (!item) return project;
  if (part === 'move') {
    const distance = item.gap - item.crossfadeIn;
    // Si ya estaba así de cerca, un movimiento chico es a propósito.
    const isSnapped = Math.abs(distance + by) <= snap && (distance === 0 || Math.abs(by) > snap);
    return shiftClip(project, clipId, isSnapped ? -distance : by);
  }
  const { speed, repeat } = item.clip;
  return trimEdge(project, clipId, part, item.clip[part] + (by * speed) / repeat, sourceFrames);
}
