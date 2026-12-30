import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { themeStore } from '@/core/theme';
import { formatTime } from '@/domain/format';
import { SAMPLE_RATE } from '@/domain/project';
import { createNormalizer, paletteOf, prepareCanvas } from '@/features/waveform';
import { useController, useLayout, usePosition } from '../model/context';
import { layoutOf } from '../model/layout';
import { BlockControls } from './BlockControls';
import { blockLane, drawTimeline, type Lane } from './draw';
import { canZoomOut } from './geometry';
import { Joints } from './Joints';
import { Playhead } from './Playhead';
import { attachSurfaceInput } from './SurfaceInput';

/** La línea de tiempo: regla, fragmentos con su onda, uniones y cursor. */
export function Waveform() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useTimelineCanvas(box);
  const { items } = useLayout();
  const hasJoints = items.length > 1;

  return (
    // El mínimo es lo que hace falta para que se vea la onda entre la regla y las uniones.
    <div ref={box} className="relative min-h-29 flex-1 overflow-hidden select-none">
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />
      <Surface lane={blockLane(0, hasJoints)} />
      {hasJoints && <Joints />}
      <Playhead />
    </div>
  );
}

/** Recibe los gestos. Para teclado y lector de pantalla, su fondo es el control del cursor. */
function Surface({ lane }: { lane: Lane }) {
  const controller = useController();
  const ref = useRef<HTMLDivElement>(null);
  const { total } = useLayout();
  // De a un segundo: anunciar cada cuadro sería ruido.
  const seconds = usePosition((frame) => Math.floor(frame / SAMPLE_RATE));

  const canPan = useStore(controller.view, ({ view, width }) => canZoomOut(view, { width, total }));

  useEffect(() => (ref.current ? attachSurfaceInput(ref.current, controller) : undefined), [controller]);

  return (
    <div ref={ref} className={`absolute inset-0 touch-none ${canPan ? 'cursor-grab' : 'cursor-default'}`}>
      <div
        role="slider"
        tabIndex={0}
        aria-label={es.editor.playhead}
        aria-valuemin={0}
        aria-valuemax={Math.floor(total / SAMPLE_RATE)}
        aria-valuenow={seconds}
        aria-valuetext={es.editor.playheadValue(formatTime(seconds * SAMPLE_RATE), formatTime(total))}
        className="absolute inset-0 touch-none rounded-lg focus-visible:-outline-offset-2"
      />
      <BlockControls lane={lane} />
    </div>
  );
}

/** Dibuja fuera de React, una vez por cuadro como mucho y solo si algo cambió. */
function useTimelineCanvas(box: React.RefObject<HTMLDivElement | null>) {
  const controller = useController();
  const theme = useStore(themeStore, (state) => state.theme);
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = box.current;
    const canvas = ref.current;
    if (!element || !canvas) return;
    const palette = paletteOf(theme);
    const normalize = createNormalizer();
    let frame = 0;
    let height = element.clientHeight;

    const paint = () => {
      frame = 0;
      const { view, width } = controller.view.getState();
      const { history, sources, analyses, missing, selectedClipId, loop } = controller.store.getState();
      const project = history.present;
      const context = prepareCanvas(canvas, width, height);
      if (!context) return;
      const normalizationDb = normalize(project, analyses);
      drawTimeline(context, { project, layout: layoutOf(project), sources, analyses, normalizationDb, missing, selectedClipId, loopedClipId: loop?.clipId ?? null, view, width, height, palette });
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(paint);
    };
    const observer = new ResizeObserver(() => {
      height = element.clientHeight;
      controller.setWidth(element.clientWidth);
      // Cambiar de tamaño borra el lienzo: esperar un cuadro se vería como un parpadeo.
      cancelAnimationFrame(frame);
      paint();
    });
    observer.observe(element);
    const stopView = controller.view.subscribe(schedule);
    const stopStore = controller.store.subscribe((state, previous) => {
      const isSame =
        state.history.present === previous.history.present && state.selectedClipId === previous.selectedClipId && state.loop === previous.loop && state.analyses === previous.analyses && state.missing === previous.missing;
      if (!isSame) schedule();
    });
    // La primera vez, las etiquetas pueden salir con otra letra.
    void document.fonts.ready.then(schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      stopView();
      stopStore();
    };
  }, [box, controller, theme]);

  return ref;
}
