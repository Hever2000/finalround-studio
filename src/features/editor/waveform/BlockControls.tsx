import type { KeyboardEvent, ReactNode } from 'react';
import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { formatTimePrecise } from '@/domain/format';
import { framesToSeconds, LIMITS, secondsToFrames } from '@/domain/project';
import type { LayoutItem } from '@/domain/timeline';
import { MoveIcon } from '@/ui/icons';
import { formatLength, formatSeconds } from '../format';
import { useController, useEditor, useLayout } from '../model/context';
import type { BlockPart } from '../model/blockDrag';
import { HEADER, type Lane } from './draw';
import { blockControls, timeToX } from './geometry';
import { jointKind } from './Joints';

const NUDGE = secondsToFrames(0.1);
const BIG_NUDGE = secondsToFrames(1);
const HIT = 44;

/**
 * Los controles del fragmento elegido, sobre la onda: un tirador en cada borde y una
 * pestaña para correrlo. Los gestos los interpreta la superficie que los contiene.
 */
export function BlockControls({ lane }: { lane: Lane }) {
  const controller = useController();
  const { view, width } = useStore(controller.view);
  const { items } = useLayout();
  const drag = useEditor((state) => state.drag);
  const selectedId = useEditor((state) => state.selectedClipId);
  const songEnd = useEditor((state) => state.sources[items.find(({ clip }) => clip.id === selectedId)?.clip.sourceId ?? '']?.frames ?? 0);
  const item = items.find(({ clip }) => clip.id === selectedId);
  const controls = item && blockControls(timeToX(view, item.start), timeToX(view, item.end), width);
  if (!item || !controls) return null;

  const { start, end, grip } = controls;
  const inLane = { top: lane.top, bottom: -lane.bottom };
  const { clip } = item;
  const active = drag?.part;
  const activeX = active === 'start' ? start?.knob : active === 'end' ? end?.knob : grip.left + grip.width / 2;
  return (
    <>
      {start && (
        <Control part="start" label={es.editor.blockStart} value={clip.start} max={clip.end} text={formatTimePrecise(clip.start)} style={{ left: start.left, width: HIT, ...inLane }}>
          <Knob x={start.knob - start.left} />
        </Control>
      )}
      <Control
        part="move"
        label={es.editor.blockMove}
        value={item.gap}
        max={LIMITS.gap.max}
        text={distanceOf(item)}
        style={{ left: grip.left, width: grip.width, top: lane.top, height: HIT }}
      >
        {/* No sube a la regla: ahí se agarra el cursor. */}
        <span className="absolute left-1/2 grid h-6 w-11 -translate-1/2 place-items-center rounded-md bg-action text-on-action group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-text" style={{ top: HEADER / 2 }}>
          <MoveIcon className="size-5" />
        </span>
      </Control>
      {end && (
        <Control part="end" label={es.editor.blockEnd} value={clip.end} max={Math.max(clip.end, songEnd)} text={formatTimePrecise(clip.end)} style={{ left: end.left, width: HIT, ...inLane }}>
          <Knob x={end.knob - end.left} />
        </Control>
      )}
      {active && activeX !== undefined && (
        <span
          className="tabular pointer-events-none absolute top-0 -translate-x-1/2 rounded bg-action px-2 py-0.5 text-sm font-semibold whitespace-nowrap text-on-action"
          style={{ left: Math.min(width - 60, Math.max(60, activeX)) }}
        >
          {active === 'move' ? distanceOf(item) : es.editor.blockLength(formatLength(item.length))}
        </span>
      )}
    </>
  );
}

/** Qué hay entre un fragmento y el anterior. */
function distanceOf(item: LayoutItem): string {
  const kind = jointKind(item);
  if (kind === 'silence') return es.editor.silence(formatLength(item.gap));
  return kind === 'crossfade' ? es.editor.overlap(formatSeconds(Math.round(framesToSeconds(item.crossfadeIn) * 10) / 10)) : es.editor.noSilence;
}

interface ControlProps {
  part: BlockPart;
  label: string;
  value: number;
  max: number;
  text: string;
  style: React.CSSProperties;
  children: ReactNode;
}

function Control({ part, label, value, max, text, style, children }: ControlProps) {
  const controller = useController();
  const handleKey = (event: KeyboardEvent) => {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (direction === 0) return;
    event.preventDefault();
    // Si no, también movería el cursor.
    event.stopPropagation();
    controller.nudgeBlock(part, direction * (event.shiftKey ? BIG_NUDGE : NUDGE));
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      data-part={part}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={text}
      onKeyDown={handleKey}
      className={`group absolute touch-none outline-none ${part === 'move' ? 'cursor-grab active:cursor-grabbing' : 'cursor-ew-resize'}`}
      style={style}
    >
      {children}
    </div>
  );
}

function Knob({ x }: { x: number }) {
  return (
    <span
      className="absolute top-[calc(50%+0.5rem)] grid h-12 max-h-[70%] w-3.5 -translate-1/2 place-items-center rounded-full bg-action shadow-[0_0_0_2px_var(--bg)] group-focus-visible:outline-2 group-focus-visible:outline-offset-4 group-focus-visible:outline-text"
      style={{ left: x }}
    >
      <span className="h-5 max-h-1/2 w-0.5 rounded-full bg-on-action/60" />
    </span>
  );
}
