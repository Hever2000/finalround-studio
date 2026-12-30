import { clamp, SAMPLE_RATE, type TimeRange } from '@/domain/project';

/** Qué parte de la línea de tiempo se ve. */
export interface View {
  /** Frame en el borde izquierdo. Puede ser negativo: hay un margen antes del comienzo. */
  start: number;
  framesPerPx: number;
}

export interface Bounds {
  /** Ancho visible, en píxeles. */
  width: number;
  /** Duración de la pieza, en frames. */
  total: number;
}

/** Aire a los costados: deja agarrar los bordes de la pieza con el dedo. */
export const SIDE_MARGIN = 20;
/** Lo más cerca que se llega: 400 px por segundo. */
const MIN_FRAMES_PER_PX = SAMPLE_RATE / 400;

export const timeToX = (view: View, time: number): number => (time - view.start) / view.framesPerPx;
export const xToTime = (view: View, x: number): number => view.start + x * view.framesPerPx;

const usableWidth = (width: number): number => Math.max(1, width - SIDE_MARGIN * 2);

/** Lo más lejos: la pieza entera. */
export const fitScale = ({ width, total }: Bounds): number => Math.max(MIN_FRAMES_PER_PX, total / usableWidth(width));

export function clampView(view: View, bounds: Bounds): View {
  const framesPerPx = clamp(view.framesPerPx, MIN_FRAMES_PER_PX, fitScale(bounds));
  const min = -SIDE_MARGIN * framesPerPx;
  const max = bounds.total - (bounds.width - SIDE_MARGIN) * framesPerPx;
  // Si la pieza entra entera, queda contra el margen izquierdo.
  const start = max <= min ? min : clamp(view.start, min, max);
  return start === view.start && framesPerPx === view.framesPerPx ? view : { start, framesPerPx };
}

export const fitView = (bounds: Bounds): View => clampView({ start: 0, framesPerPx: Infinity }, bounds);

export const panView = (view: View, deltaPx: number, bounds: Bounds): View => clampView({ ...view, start: view.start - deltaPx * view.framesPerPx }, bounds);

/** Acerca o aleja sin mover lo que está en `x`. `factor` mayor que 1 acerca. */
export function zoomView(view: View, factor: number, x: number, bounds: Bounds): View {
  const framesPerPx = clamp(view.framesPerPx / factor, MIN_FRAMES_PER_PX, fitScale(bounds));
  return clampView({ start: xToTime(view, x) - x * framesPerPx, framesPerPx }, bounds);
}

// Con los dedos casi juntos la escala se dispararía.
const spread = ([a, b]: readonly [number, number]): number => Math.max(24, Math.abs(b - a));
const middleOf = ([a, b]: readonly [number, number]): number => (a + b) / 2;

/** Dos dedos: la distancia da la escala y el punto medio, el desplazamiento. */
export function pinchView(origin: View, from: readonly [number, number], to: readonly [number, number], bounds: Bounds): View {
  const framesPerPx = clamp(origin.framesPerPx * (spread(from) / spread(to)), MIN_FRAMES_PER_PX, fitScale(bounds));
  return clampView({ start: xToTime(origin, middleOf(from)) - middleOf(to) * framesPerPx, framesPerPx }, bounds);
}

export const visibleRange = (view: View, width: number): TimeRange => ({ start: view.start, end: view.start + width * view.framesPerPx });

export const canZoomIn = (view: View): boolean => view.framesPerPx > MIN_FRAMES_PER_PX * 1.001;
export const canZoomOut = (view: View, bounds: Bounds): boolean => view.framesPerPx < fitScale(bounds) * 0.999;

export const isVisible = (view: View, width: number, time: number): boolean => {
  const x = timeToX(view, time);
  return x >= 0 && x <= width;
};

/** Cuánto se puede errar, hacia cada lado, para agarrar la línea del cursor. */
const PLAYHEAD_REACH = { touch: 22, mouse: 8 } as const;

/** Si en `x` se agarra la línea del cursor, que está en `playheadX`. Una que no se ve no se agarra. */
export const isOnPlayhead = (x: number, playheadX: number, width: number, isMouse: boolean): boolean =>
  playheadX >= 0 && playheadX <= width && Math.abs(x - playheadX) <= PLAYHEAD_REACH[isMouse ? 'mouse' : 'touch'];

/** Dónde queda el cursor mientras la vista lo sigue. */
const FOLLOW_AT = 0.4;

/** La vista que sigue a la reproducción: espera a que el cursor llegue a su lugar y lo acompaña. */
export function followView(view: View, position: number, bounds: Bounds, smooth: boolean): View {
  const x = timeToX(view, position);
  if (!smooth) {
    // Con movimiento reducido se pasa de página, sin desplazamiento continuo.
    if (x >= 0 && x <= bounds.width - SIDE_MARGIN) return view;
    return clampView({ ...view, start: position - SIDE_MARGIN * view.framesPerPx }, bounds);
  }
  const target = bounds.width * FOLLOW_AT;
  if (x >= 0 && x <= target) return view;
  const start = position - target * view.framesPerPx;
  const distance = Math.abs(start - view.start) / view.framesPerPx;
  // De cerca se acomoda de a poco; de lejos, el recorrido sería un borrón.
  const next = distance > bounds.width ? start : view.start + (start - view.start) * (distance < 1 ? 1 : 0.18);
  return clampView({ ...view, start: next }, bounds);
}

/** Cuánto se desplaza la vista por cuadro al arrastrar cerca de un borde, en píxeles. */
export function edgeScroll(x: number, width: number): number {
  const zone = 44;
  if (x < zone) return -Math.ceil(((zone - Math.max(0, x)) / zone) * 12);
  if (x > width - zone) return Math.ceil(((zone - Math.max(0, width - x)) / zone) * 12);
  return 0;
}

/** Lo mínimo para acertar con el dedo. */
const HIT = 44;
const GRIP_WIDTH = 64;

export interface BlockHandle {
  /** Zona que responde al dedo, de `HIT` de ancho. */
  left: number;
  /** Dónde se dibuja el tirador. */
  knob: number;
}

export interface BlockControls {
  start: BlockHandle | null;
  end: BlockHandle | null;
  grip: { left: number; width: number };
}

/**
 * Dónde van los controles del fragmento que ocupa `[left, right]` en pantalla. La
 * pestaña queda en el medio de lo que se ve y los tiradores, a sus lados: en un
 * fragmento chico se corren hacia afuera, y nunca se pisan. Un borde que no se ve no
 * tiene tirador. `null` si el fragmento no está a la vista.
 */
export function blockControls(left: number, right: number, width: number): BlockControls | null {
  if (width < HIT * 3 || right <= 0 || left >= width) return null;
  const hasStart = left >= 0;
  const hasEnd = right <= width;
  const from = Math.max(0, left);
  const to = Math.min(width, right);
  const gripWidth = clamp(to - from - HIT, HIT, GRIP_WIDTH);
  const gripLeft = clamp((from + to - gripWidth) / 2, hasStart ? HIT : 0, width - gripWidth - (hasEnd ? HIT : 0));
  const startLeft = Math.max(0, Math.min(left - HIT / 2, gripLeft - HIT));
  const endLeft = Math.min(width - HIT, Math.max(right - HIT / 2, gripLeft + gripWidth));
  return {
    start: hasStart ? { left: startLeft, knob: clamp(left, startLeft, startLeft + HIT) } : null,
    end: hasEnd ? { left: endLeft, knob: clamp(right, endLeft, endLeft + HIT) } : null,
    grip: { left: gripLeft, width: gripWidth },
  };
}

const TICK_SECONDS = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600] as const;
const MIN_LABEL_PX = 64;

export interface Tick {
  time: number;
  isLabelled: boolean;
}

/** Marcas de la regla: el paso crece al alejarse para que los números no se toquen. */
export function rulerTicks(view: View, { width, total }: Bounds): { ticks: Tick[]; isPrecise: boolean } {
  const pxPerSecond = SAMPLE_RATE / view.framesPerPx;
  const step = TICK_SECONDS.find((seconds) => seconds * pxPerSecond >= MIN_LABEL_PX) ?? TICK_SECONDS.at(-1)!;
  // Cinco partes, salvo donde darían fracciones raras: 15 s se parte en tres.
  const parts = [15, 30, 1800].includes(step) ? 3 : [2, 60, 120, 1200, 3600].includes(step) ? 4 : 5;
  const minor = (step * SAMPLE_RATE) / parts;
  const first = Math.max(0, Math.ceil(view.start / minor));
  const last = Math.floor(Math.min(total, visibleRange(view, width).end) / minor);
  const ticks: Tick[] = [];
  for (let index = first; index <= last; index += 1) ticks.push({ time: index * minor, isLabelled: index % parts === 0 });
  return { ticks, isPrecise: step < 1 };
}
