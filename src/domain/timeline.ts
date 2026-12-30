import type { Clip, Project } from './project';

export interface LayoutItem {
  clip: Clip;
  index: number;
  /** Frames de salida. `end` no se incluye. */
  start: number;
  length: number;
  end: number;
  /** Silencio antes del clip. */
  gap: number;
  /** Superposición real con el clip anterior y con el siguiente. */
  crossfadeIn: number;
  crossfadeOut: number;
}

export interface Layout {
  items: LayoutItem[];
  total: number;
}

export function clipLength(clip: Pick<Clip, 'start' | 'end' | 'repeat' | 'speed'>): number {
  return Math.max(1, Math.round(((clip.end - clip.start) * clip.repeat) / clip.speed));
}

export const clipGap = ({ gap = 0 }: Pick<Clip, 'gap'>): number => Math.max(0, Math.round(gap));

/**
 * Ubica los clips en la línea de tiempo. Cada transición se recorta a lo que
 * entra: nunca suenan más de dos clips a la vez.
 */
export function layoutProject(project: Pick<Project, 'clips'>): Layout {
  const items: LayoutItem[] = [];
  for (const clip of project.clips) {
    const previous = items.at(-1);
    const item = layoutClip(clip, previous);
    if (previous) previous.crossfadeOut = item.crossfadeIn;
    items.push(item);
  }
  return { items, total: items.at(-1)?.end ?? 0 };
}

/** Dónde va un clip después de `previous`. No depende de los que siguen: `crossfadeOut` queda en cero. */
export function layoutClip(clip: Clip, previous?: LayoutItem): LayoutItem {
  const length = clipLength(clip);
  const gap = clipGap(clip);
  const crossfadeIn = previous && gap === 0 ? Math.max(0, Math.min(Math.round(clip.crossfade), previous.length - previous.crossfadeIn, length)) : 0;
  const start = (previous?.end ?? 0) + gap - crossfadeIn;
  return { clip, index: previous ? previous.index + 1 : 0, start, length, end: start + length, gap, crossfadeIn, crossfadeOut: 0 };
}

/** El clip que manda en `t`. En una transición, el que entra a partir de la mitad. En un silencio, ninguno. */
export function clipAt(layout: Layout, t: number): LayoutItem | null {
  const item = layout.items.findLast(({ start, crossfadeIn }) => t >= start + crossfadeIn / 2);
  return item && t < item.end ? item : null;
}

/** Frame de la canción original que suena en `t`. Al final del clip devuelve `clip.end`. */
export function timelineToSource(item: LayoutItem, t: number): number {
  const { clip } = item;
  if (t <= item.start) return clip.start;
  if (t >= item.end) return clip.end;
  const iteration = clip.end - clip.start;
  const position = Math.min(Math.floor((t - item.start) * clip.speed), iteration * clip.repeat - 1);
  return clip.start + (position % iteration);
}

/** Los fades que de verdad se aplican: juntos nunca superan la duración. */
export function effectiveFades(fades: { fadeIn: number; fadeOut: number }, length: number): { fadeIn: number; fadeOut: number } {
  const fadeIn = Math.max(0, Math.round(fades.fadeIn));
  const fadeOut = Math.max(0, Math.round(fades.fadeOut));
  if (fadeIn + fadeOut <= length) return { fadeIn, fadeOut };
  const shortIn = Math.round((fadeIn * length) / (fadeIn + fadeOut));
  return { fadeIn: shortIn, fadeOut: length - shortIn };
}

/** Las curvas que suenan en un clip. `offset`: frames de cada una que quedan afuera, del lado del silencio. */
export interface ClipFades {
  fadeIn: number;
  fadeInOffset: number;
  fadeOut: number;
  fadeOutOffset: number;
}

/**
 * Los fades de un clip que dura `length`. Un pedazo de un fade cortado no se achica:
 * lo que no entra sigue en el clip de al lado.
 */
export function clipFades(clip: Pick<Clip, 'fadeIn' | 'fadeOut' | 'fadeInOffset' | 'fadeOutOffset'>, length: number): ClipFades {
  const { fadeInOffset, fadeOutOffset } = clip;
  if (fadeInOffset === undefined && fadeOutOffset === undefined) return { ...effectiveFades(clip, length), fadeInOffset: 0, fadeOutOffset: 0 };
  const [fadeIn, inOffset] = fadePart(clip.fadeIn, fadeInOffset, length);
  const [fadeOut, outOffset] = fadePart(clip.fadeOut, fadeOutOffset, length);
  return { fadeIn, fadeInOffset: inOffset, fadeOut, fadeOutOffset: outOffset };
}

function fadePart(fade: number, offset: number | undefined, length: number): [fade: number, offset: number] {
  if (offset === undefined) return [Math.min(length, Math.max(0, Math.round(fade))), 0];
  return offset < fade ? [fade, offset] : [0, 0];
}
