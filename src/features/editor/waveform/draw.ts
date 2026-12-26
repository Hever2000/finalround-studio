import { crossfadeIn, crossfadeOut, fadeGain } from '@/core/render/curves';
import { es } from '@/core/i18n';
import { formatTime, formatTimePrecise } from '@/domain/format';
import type { Project, Source } from '@/domain/project';
import { clipFades, effectiveFades, type Layout, type LayoutItem } from '@/domain/timeline';
import { clipLevel, dbToAmplitude, type Analyses, type WavePalette } from '@/features/waveform';
import { formatLength, formatRepeat, formatSemitones, formatSpeed } from '../format';
import { blockControls, rulerTicks, timeToX, visibleRange, type Bounds, type View } from './geometry';

/** Alto para agarrar con el dedo la cabeza del cursor. */
export const RULER_HEIGHT = 32;
/** Franja de los botones de transición, debajo de los fragmentos. */
export const JOINT_HEIGHT = 48;
/** La franja del nombre, arriba de cada fragmento. */
export const HEADER = 26;
const BLOCK_RADIUS = 8;
const SMALL_FONT = '500 11px Golos, system-ui, sans-serif';
const LABEL_FONT = '600 12px Golos, system-ui, sans-serif';

export interface Scene {
  project: Project;
  layout: Layout;
  sources: Readonly<Record<string, Source>>;
  analyses: Analyses;
  normalizationDb: Readonly<Record<string, number>>;
  missing: readonly string[];
  selectedClipId: string | null;
  /** El que se repite, si el bucle es de un fragmento. */
  loopedClipId: string | null;
  view: View;
  width: number;
  height: number;
  palette: WavePalette;
}

export interface Lane {
  top: number;
  bottom: number;
}

/** Los fragmentos ocupan lo que dejan la regla y, si hay uniones, sus botones. */
export function blockLane(height: number, hasJoints: boolean): Lane {
  return { top: RULER_HEIGHT + 4, bottom: height - (hasJoints ? JOINT_HEIGHT : 6) };
}

/** Volumen de un clip en `local`, de 0 a 1, sin contar su ganancia. Las mismas curvas que el audio. */
export function clipEnvelope(item: LayoutItem, local: number): number {
  const { fadeIn, fadeInOffset, fadeOut, fadeOutOffset } = clipFades(item.clip, item.length);
  let gain = 1;
  if (fadeIn > 0) gain *= fadeGain((local + fadeInOffset) / fadeIn);
  if (fadeOut > 0) gain *= fadeGain((item.length - local + fadeOutOffset) / fadeOut);
  if (local < item.crossfadeIn) gain *= crossfadeIn(local / item.crossfadeIn);
  const outStart = item.length - item.crossfadeOut;
  if (local > outStart) gain *= crossfadeOut((local - outStart) / item.crossfadeOut);
  return gain;
}

export function masterEnvelope(project: Project, total: number, time: number): number {
  const { fadeIn, fadeOut } = effectiveFades(project, total);
  return (time < fadeIn ? fadeGain(time / fadeIn) : 1) * (total - time < fadeOut ? fadeGain((total - time) / fadeOut) : 1);
}

export function drawTimeline(context: CanvasRenderingContext2D, scene: Scene): void {
  const { layout, view, width, height } = scene;
  drawRuler(context, scene, { width, total: layout.total });
  const lane = blockLane(height, layout.items.length > 1);
  if (lane.bottom - lane.top < 30) return;
  const visible = visibleRange(view, width);
  for (const item of layout.items) drawSilence(context, scene, item, lane);
  const items = layout.items.filter((item) => item.end > visible.start && item.start < visible.end);
  for (const item of items) drawBlock(context, scene, item, lane);
  for (const item of items) drawWave(context, scene, item, lane);
  for (const item of items) {
    drawEnvelope(context, scene, item, lane);
    drawRepeats(context, scene, item, lane);
    drawLabel(context, scene, item, lane);
  }
  const looped = items.find(({ clip }) => clip.id === scene.loopedClipId);
  if (looped) drawLoop(context, scene, looped, lane);
  // Al final: en una transición, el fragmento vecino taparía un borde.
  const selected = items.find(({ clip }) => clip.id === scene.selectedClipId);
  if (selected) drawOutline(context, scene, selected, lane);
}

/** Lo que está en bucle, marcado en la regla como un corchete. */
function drawLoop(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane): void {
  const { left, right } = edges(scene, item);
  const from = Math.max(-10, left);
  const to = Math.min(scene.width + 10, right);
  context.strokeStyle = scene.palette.text;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(from + 1, lane.top - 2);
  context.lineTo(from + 1, lane.top - 8);
  context.lineTo(to - 1, lane.top - 8);
  context.lineTo(to - 1, lane.top - 2);
  context.stroke();
}

/** El silencio que hay antes de un fragmento: un lugar vacío, con lo que dura si entra. */
function drawSilence(context: CanvasRenderingContext2D, { layout, view, width, palette }: Scene, { index, gap }: LayoutItem, lane: Lane): void {
  if (gap === 0) return;
  const start = layout.items[index - 1]?.end ?? 0;
  const left = Math.max(-20, timeToX(view, start) + 4);
  const right = Math.min(width + 20, timeToX(view, start + gap) - 4);
  if (right - left < 3 || left > width || right < 0) return;
  context.strokeStyle = palette.muted;
  context.globalAlpha = 0.45;
  context.lineWidth = 1;
  context.setLineDash([4, 5]);
  context.beginPath();
  context.roundRect(left + 0.5, lane.top + 0.5, right - left - 1, lane.bottom - lane.top - 1, Math.min(BLOCK_RADIUS, (right - left) / 2));
  context.stroke();
  context.setLineDash([]);
  context.globalAlpha = 1;
  const [from, to] = [Math.max(0, left), Math.min(width, right)];
  const duration = formatLength(gap);
  context.font = LABEL_FONT;
  context.textBaseline = 'middle';
  const text = [es.editor.silence(duration), duration].find((option) => context.measureText(option).width <= to - from - 10);
  if (!text) return;
  context.fillStyle = palette.muted;
  context.textAlign = 'center';
  context.fillText(text, (from + to) / 2, (lane.top + lane.bottom) / 2);
  context.textAlign = 'start';
}

function drawRuler(context: CanvasRenderingContext2D, { view, palette }: Scene, bounds: Bounds): void {
  const { ticks, isPrecise } = rulerTicks(view, bounds);
  context.font = SMALL_FONT;
  context.textBaseline = 'middle';
  context.fillStyle = palette.muted;
  for (const { time, isLabelled } of ticks) {
    const x = Math.round(timeToX(view, time));
    context.globalAlpha = isLabelled ? 0.8 : 0.4;
    context.fillRect(x, RULER_HEIGHT - (isLabelled ? 8 : 4), 1, isLabelled ? 8 : 4);
    if (!isLabelled) continue;
    context.globalAlpha = 1;
    context.fillText(isPrecise ? formatTimePrecise(time) : formatTime(time), x + 4, RULER_HEIGHT / 2 - 1);
  }
  context.globalAlpha = 1;
}

/** Bordes del bloque en pantalla. Un corte directo deja una hendija, para que se lean como dos; una transición, no. */
function edges({ view }: Scene, item: LayoutItem): { left: number; right: number } {
  const left = timeToX(view, item.start) + (item.index > 0 && item.crossfadeIn === 0 ? 2 : 0);
  const right = timeToX(view, item.end) - (item.crossfadeOut === 0 ? 2 : 0);
  return { left, right: Math.max(left + 1, right) };
}

function blockPath(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane, inset = 0): void {
  const { left, right } = edges(scene, item);
  // Lo que queda muy afuera no se dibuja: los trazos de miles de píxeles son lentos.
  const from = Math.max(-40, left) + inset;
  const to = Math.min(scene.width + 40, right) - inset;
  context.beginPath();
  context.roundRect(from, lane.top + inset, Math.max(1, to - from), lane.bottom - lane.top - inset * 2, Math.min(BLOCK_RADIUS, (to - from) / 2));
}

function drawBlock(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane): void {
  const { palette, selectedClipId } = scene;
  const isSelected = item.clip.id === selectedClipId;
  blockPath(context, scene, item, lane);
  context.fillStyle = isSelected ? palette.raised : palette.surface;
  // En una transición se ven los dos fondos superpuestos.
  context.globalAlpha = item.crossfadeIn > 0 || item.crossfadeOut > 0 ? 0.72 : 1;
  context.fill();
  context.globalAlpha = 1;
}

function drawOutline(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane): void {
  blockPath(context, scene, item, lane, 0.75);
  context.strokeStyle = scene.palette.text;
  context.lineWidth = 1.5;
  context.stroke();
}

function waveArea(lane: Lane): { middle: number; half: number } {
  const top = lane.top + HEADER;
  const bottom = lane.bottom - 8;
  return { middle: (top + bottom) / 2, half: Math.max(1, (bottom - top) / 2) };
}

function drawWave(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane): void {
  const { project, layout, analyses, normalizationDb, view, width, palette } = scene;
  const { clip } = item;
  const analysis = analyses[clip.sourceId];
  if (!analysis || scene.missing.includes(clip.sourceId)) return;
  const gain = dbToAmplitude(clip.gainDb + project.gainDb + (normalizationDb[clip.sourceId] ?? 0));
  const { middle, half } = waveArea(lane);
  // Las columnas están ancladas a la línea de tiempo: si se anclaran a la pantalla,
  // la onda titilaría al desplazarse.
  const step = view.framesPerPx;
  const first = Math.floor(Math.max(item.start, view.start - step) / step);
  const last = Math.ceil(Math.min(item.end, view.start + (width + 1) * step) / step);
  const columns: { x: number; peak: number; body: number }[] = [];
  for (let column = first; column <= last; column += 1) {
    const from = Math.max(item.start, column * step);
    const to = Math.min(item.end, (column + 1) * step);
    if (to <= from) continue;
    const middleTime = (from + to) / 2;
    const level = clipLevel(clip, analysis, from - item.start, to - item.start);
    const scale = gain * clipEnvelope(item, middleTime - item.start) * masterEnvelope(project, layout.total, middleTime);
    columns.push({
      x: timeToX(view, middleTime),
      peak: Math.max(0.6, Math.min(1, level.peak * scale) * half),
      body: Math.max(0.6, Math.min(1, level.body * scale) * half),
    });
  }
  context.save();
  blockPath(context, scene, item, lane);
  context.clip();
  context.fillStyle = clip.muted ? palette.waveDim : palette.wave;
  context.globalAlpha = clip.muted ? 0.5 : 0.42;
  fillMirrored(context, columns, 'peak', middle);
  context.globalAlpha = clip.muted ? 0.6 : 1;
  fillMirrored(context, columns, 'body', middle);
  context.restore();
}

function fillMirrored(context: CanvasRenderingContext2D, columns: readonly { x: number; peak: number; body: number }[], key: 'peak' | 'body', middle: number): void {
  if (columns.length === 0) return;
  context.beginPath();
  for (const column of columns) context.lineTo(column.x, middle - column[key]);
  for (let index = columns.length - 1; index >= 0; index -= 1) context.lineTo(columns[index]!.x, middle + columns[index]![key]);
  context.closePath();
  context.fill();
}

/** Las curvas de entrada y salida, donde el volumen de verdad cambia. */
function drawEnvelope(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane): void {
  const { project, layout, view, width, palette } = scene;
  const { total } = layout;
  const own = clipFades(item.clip, item.length);
  const master = effectiveFades(project, total);
  const spans = [
    [item.start, Math.min(item.end, item.start + Math.max(own.fadeIn - own.fadeInOffset, item.crossfadeIn))],
    [Math.max(item.start, item.end - Math.max(own.fadeOut - own.fadeOutOffset, item.crossfadeOut)), item.end],
    [Math.max(0, item.start), Math.min(item.end, master.fadeIn)],
    [Math.max(item.start, total - master.fadeOut), Math.min(item.end, total)],
  ] as const;
  const { middle, half } = waveArea(lane);
  context.save();
  blockPath(context, scene, item, lane);
  context.clip();
  context.strokeStyle = palette.text;
  context.globalAlpha = 0.75;
  context.lineWidth = 1.25;
  for (const [from, to] of spans) {
    if (to - from < 1) continue;
    const left = Math.max(-2, timeToX(view, from));
    const right = Math.min(width + 2, timeToX(view, to));
    if (right <= left) continue;
    const points = Math.max(2, Math.ceil((right - left) / 3));
    for (const side of [-1, 1]) {
      context.beginPath();
      for (let index = 0; index <= points; index += 1) {
        const x = left + ((right - left) * index) / points;
        const time = Math.min(to, Math.max(from, view.start + x * view.framesPerPx));
        context.lineTo(x, middle + side * half * clipEnvelope(item, time - item.start) * masterEnvelope(project, total, time));
      }
      context.stroke();
    }
  }
  context.restore();
}

function drawRepeats(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane): void {
  const { view, width, palette } = scene;
  const { repeat } = item.clip;
  const iteration = item.length / repeat / view.framesPerPx;
  if (repeat < 2 || iteration < 6) return;
  const left = timeToX(view, item.start);
  context.strokeStyle = palette.muted;
  context.lineWidth = 1;
  context.setLineDash([3, 4]);
  context.beginPath();
  for (let index = 1; index < repeat; index += 1) {
    const x = Math.round(left + iteration * index) + 0.5;
    if (x < 0 || x > width) continue;
    context.moveTo(x, lane.top + HEADER);
    context.lineTo(x, lane.bottom - 8);
  }
  context.stroke();
  context.setLineDash([]);
}

/** Lo que cambia respecto de la canción original, en pocas palabras. */
function badges({ clip }: LayoutItem): string[] {
  return [
    clip.muted ? es.editor.mutedBadge : '',
    clip.repeat > 1 ? formatRepeat(clip.repeat) : '',
    clip.speed === 1 ? '' : formatSpeed(clip.speed),
    clip.semitones === 0 ? '' : es.editor.pitchBadge(formatSemitones(clip.semitones)),
  ].filter(Boolean);
}

/** El nombre queda a la vista aunque el comienzo del fragmento no lo esté. */
function drawLabel(context: CanvasRenderingContext2D, scene: Scene, item: LayoutItem, lane: Lane): void {
  const { sources, missing, palette, width } = scene;
  const { left, right } = edges(scene, item);
  const from = Math.max(left, 0) + 9;
  // La etiqueta del fragmento que entra necesita ese lugar.
  const until = Math.min(right, width) - item.crossfadeOut / scene.view.framesPerPx - 6;
  // En el elegido, la pestaña para correrlo va en el medio.
  const grip = item.clip.id === scene.selectedClipId ? blockControls(timeToX(scene.view, item.start), timeToX(scene.view, item.end), width)?.grip : undefined;
  const available = Math.min(until, grip ? grip.left : Infinity) - from;
  if (available < 22) return;
  const y = lane.top + 14;
  const isMissing = missing.includes(item.clip.sourceId);
  const name = isMissing ? es.editor.missingBadge : (sources[item.clip.sourceId]?.name ?? '');
  const details = badges(item);
  context.textBaseline = 'middle';
  context.font = LABEL_FONT;
  const detailsWidth = details.reduce((sum, text) => sum + context.measureText(text).width + 8, 0);
  // Los cambios se entienden sin el nombre; el nombre sin los cambios engaña.
  const text = ellipsis(context, name, Math.max(0, available - detailsWidth));
  let x = from;
  if (text) {
    context.fillStyle = isMissing ? palette.danger : item.clip.id === scene.selectedClipId ? palette.text : palette.muted;
    context.fillText(text, x, y);
    x += context.measureText(text).width + 8;
  }
  context.fillStyle = palette.text;
  for (const detail of details) {
    const detailWidth = context.measureText(detail).width;
    if (x + detailWidth > from + available) break;
    context.fillText(detail, x, y);
    x += detailWidth + 8;
  }
}

function ellipsis(context: CanvasRenderingContext2D, text: string, available: number): string {
  if (context.measureText(text).width <= available) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (context.measureText(`${text.slice(0, middle).trimEnd()}…`).width <= available) low = middle;
    else high = middle - 1;
  }
  return low < 2 ? '' : `${text.slice(0, low).trimEnd()}…`;
}
