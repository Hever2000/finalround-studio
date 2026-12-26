import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { MIN_CLIP_FRAMES } from '@/domain/project';
import type { Layout, LayoutItem } from '@/domain/timeline';
import { CutIcon, SilenceIcon, TransitionIcon } from '@/ui/icons';
import { useController, useEditor, useLayout } from '../model/context';
import { JOINT_HEIGHT } from './draw';
import { timeToX, type View } from './geometry';

const SIZE = 44;

export interface Joint {
  /** El fragmento que entra: es el que guarda la transición. */
  clipId: string;
  /** Desde 1, para nombrarla. */
  number: number;
  x: number;
  kind: JointKind;
}

export type JointKind = 'cut' | 'silence' | 'crossfade';

const ICONS = { cut: CutIcon, silence: SilenceIcon, crossfade: TransitionIcon };

/** Al estirar un fragmento repetido o más lento hasta su vecino puede sobrar menos de lo que se oye: eso es un corte. */
export const jointKind = ({ gap, crossfadeIn }: Pick<LayoutItem, 'gap' | 'crossfadeIn'>): JointKind => (gap >= MIN_CLIP_FRAMES ? 'silence' : crossfadeIn > 0 ? 'crossfade' : 'cut');

/** Las uniones visibles, sin que dos botones se pisen: las que no entran aparecen al acercar. */
export function visibleJoints({ items }: Layout, view: View, width: number): Joint[] {
  const joints: Joint[] = [];
  for (const item of items) {
    const { clip, index, start, crossfadeIn, gap } = item;
    if (index === 0) continue;
    const x = timeToX(view, start + (crossfadeIn - gap) / 2);
    if (x < 0 || x > width) continue;
    const previous = joints.at(-1);
    if (previous && x - previous.x < SIZE) continue;
    joints.push({ clipId: clip.id, number: index, x, kind: jointKind(item) });
  }
  return joints;
}

export function Joints() {
  const controller = useController();
  const { view, width } = useStore(controller.view);
  const layout = useLayout();
  const activeId = useEditor((state) => (state.panel === 'transition' ? state.selectedClipId : null));
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ height: JOINT_HEIGHT }}>
      {visibleJoints(layout, view, width).map(({ clipId, number, x, kind }) => {
        const Icon = ICONS[kind];
        return (
        <button
          key={clipId}
          type="button"
          aria-label={es.editor.joint(number, kind)}
          aria-pressed={clipId === activeId}
          onClick={() => controller.openTransition(clipId)}
          className="pointer-events-auto absolute top-0.5 left-0 grid size-11 place-items-center"
          style={{ transform: `translateX(${x - SIZE / 2}px)` }}
        >
          <span className={`grid h-8 w-10 place-items-center rounded-md ${clipId === activeId ? 'bg-action text-on-action' : 'bg-raised text-text'}`}>
            <Icon className="size-5" />
          </span>
        </button>
        );
      })}
    </div>
  );
}
