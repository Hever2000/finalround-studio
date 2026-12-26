import { useEffect, useRef } from 'react';
import { formatTimePrecise } from '@/domain/format';
import { useController, useEditor } from '../model/context';
import { RULER_HEIGHT } from './draw';
import { timeToX } from './geometry';

/** Cuánto lugar necesita el cartel a la derecha de la línea. */
const LABEL_ROOM = 96;

/**
 * Se mueve sin pasar por React ni redibujar la onda: es lo que cambia en cada cuadro.
 * No recibe el puntero: la superficie sabe si se la agarró por su posición.
 */
export function Playhead() {
  const controller = useController();
  const isScrubbing = useEditor((state) => state.isScrubbing);
  const ref = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = 0;
      if (!ref.current || !label.current) return;
      const { view, width } = controller.view.getState();
      const time = controller.position.getState().frame;
      const x = timeToX(view, time);
      ref.current.style.transform = `translateX(${x}px)`;
      ref.current.style.visibility = x < -8 || x > width + 8 ? 'hidden' : 'visible';
      label.current.textContent = formatTimePrecise(time);
      label.current.dataset.side = x > width - LABEL_ROOM ? 'left' : 'right';
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(place);
    };
    place();
    const stops = [controller.position.subscribe(schedule), controller.view.subscribe(schedule)];
    return () => {
      cancelAnimationFrame(frame);
      for (const stop of stops) stop();
    };
  }, [controller]);

  return (
    <div ref={ref} aria-hidden="true" data-testid="playhead" className="pointer-events-none absolute inset-y-0 left-0 w-0">
      <div className="absolute inset-y-0 -left-px w-0.5 bg-cue" />
      <Head />
      {/* A un costado y arriba: el dedo tapa lo que tiene debajo. */}
      <span
        ref={label}
        hidden={!isScrubbing}
        className="tabular absolute top-1 rounded bg-cue px-2 py-0.5 text-sm font-semibold whitespace-nowrap text-bg data-[side=left]:right-6 data-[side=right]:left-6"
      />
    </div>
  );
}

/** De dónde se agarra aunque la línea caiga justo en un tirador. */
function Head() {
  return (
    <svg viewBox="0 0 20 24" className="absolute -left-2.5 h-6 w-5" style={{ top: RULER_HEIGHT - 24 }}>
      <path d="M4 0h12a4 4 0 0 1 4 4v9.5a4 4 0 0 1-1.3 3L10 24l-8.7-7.5a4 4 0 0 1-1.3-3V4a4 4 0 0 1 4-4Z" className="fill-cue" />
      <path d="M7.5 5.5v7M12.5 5.5v7" className="stroke-bg/60" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
