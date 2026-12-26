import { useCallback, useEffect, useMemo, useRef, type PointerEvent } from 'react';
import { useStore } from 'zustand';
import { clamp } from '@/domain/project';
import { BAR_STEP, createNormalizer, drawBars, projectLevels, useCanvas } from '@/features/waveform';
import { useController, useEditor, useLayout, useProject } from '../model/context';
import { formatLength } from '../format';
import { canZoomOut, visibleRange } from './geometry';

const TAP_SLOP = 6;

/** La pieza entera. Tocar lleva el cursor; arrastrar recorre la vista. */
export function Overview() {
  const controller = useController();
  const project = useProject();
  const { items, total } = useLayout();
  const analyses = useEditor((state) => state.analyses);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startX: number; isMoving: boolean } | null>(null);
  const normalize = useMemo(() => createNormalizer(), []);

  const canvas = useCanvas(
    useCallback(
      (context, width, height, palette) => {
        if (total === 0) return;
        drawBars(context, projectLevels(project, analyses, normalize(project, analyses), Math.floor(width / BAR_STEP)), height, palette.wave);
        context.fillStyle = palette.text;
        for (const { index, start, crossfadeIn, gap } of items) {
          if (gap > 0) drawGapLength(context, formatLength(gap), ((start - gap / 2) / total) * width, (gap / total) * width, height, palette.muted);
          else if (index > 0) context.fillRect(Math.round(((start + crossfadeIn / 2) / total) * width), 0, 1, height);
        }
      },
      [project, items, total, analyses, normalize],
    ),
  );

  const timeAt = (event: PointerEvent) => {
    const { left, width } = box.current!.getBoundingClientRect();
    return clamp((event.clientX - left) / width, 0, 1) * total;
  };
  const center = (time: number) => {
    const { view, width } = controller.view.getState();
    controller.setView({ ...view, start: time - (width / 2) * view.framesPerPx });
  };

  return (
    // Repite con el puntero lo que ya se puede hacer desde la línea de tiempo.
    <div aria-hidden="true" className="px-5 short:hidden cramped:hidden">
      <div
        ref={box}
        data-testid="overview"
        className="relative h-9 touch-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { startX: event.clientX, isMoving: false };
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          drag.current.isMoving ||= Math.abs(event.clientX - drag.current.startX) > TAP_SLOP;
          if (drag.current.isMoving) center(timeAt(event));
        }}
        onPointerUp={(event) => {
          if (drag.current && !drag.current.isMoving) {
            const time = timeAt(event);
            controller.seek(time);
            center(time);
          }
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <canvas ref={canvas} className="absolute inset-x-0 inset-y-1 h-7 w-full" />
        <OverviewWindow />
        <OverviewCursor />
      </div>
    </div>
  );
}

/** Lo que dura un silencio, si entra en su lugar. */
function drawGapLength(context: CanvasRenderingContext2D, text: string, x: number, available: number, height: number, color: string): void {
  context.save();
  context.font = '500 11px Golos, system-ui, sans-serif';
  if (context.measureText(text).width <= available - 6) {
    context.fillStyle = color;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, x, height / 2);
  }
  context.restore();
}

const percent = (value: number): string => `${clamp(value, 0, 1) * 100}%`;

/** Qué parte se está viendo. Con la pieza entera a la vista no aporta nada. */
function OverviewWindow() {
  const controller = useController();
  const { total } = useLayout();
  const { view, width } = useStore(controller.view);
  if (total === 0 || !canZoomOut(view, { width, total })) return null;
  const { start, end } = visibleRange(view, width);
  return <div className="absolute inset-y-0 min-w-2 rounded-md border-2 border-text/80 bg-text/10" style={{ left: percent(start / total), right: percent(1 - end / total) }} />;
}

function OverviewCursor() {
  const controller = useController();
  const { total } = useLayout();
  const cursor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const place = () => {
      if (cursor.current && total > 0) cursor.current.style.left = percent(controller.position.getState().frame / total);
    };
    place();
    return controller.position.subscribe(place);
  }, [controller, total]);

  if (total === 0) return null;
  return <div ref={cursor} className="absolute inset-y-0 -ml-px w-0.5 bg-cue" />;
}
