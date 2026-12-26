import type { Project } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { clipLevel, type Level } from './shape';
import { dbToAmplitude, type Analyses } from './gains';

/** La pieza entera en `count` columnas, con el volumen de cada fragmento. `null` donde solo hay silencio entre fragmentos. */
export function projectLevels(project: Pick<Project, 'clips' | 'gainDb'>, analyses: Analyses, normalizationDb: Readonly<Record<string, number>>, count: number): (Level | null)[] {
  const levels: (Level | null)[] = Array.from({ length: Math.max(0, count) }, () => null);
  const { items, total } = layoutProject(project);
  if (total === 0 || count <= 0) return levels;
  const step = total / count;
  for (const { clip, start, end } of items) {
    const analysis = analyses[clip.sourceId];
    const gain = dbToAmplitude(clip.gainDb + project.gainDb + (normalizationDb[clip.sourceId] ?? 0));
    const last = Math.min(count, Math.ceil(end / step));
    for (let column = Math.floor(start / step); column < last; column += 1) {
      const target = (levels[column] ??= { peak: 0, body: 0 });
      if (!analysis || clip.muted) continue;
      const from = Math.max(start, column * step);
      const level = clipLevel(clip, analysis, from - start, Math.min(end, (column + 1) * step) - start);
      target.peak = Math.max(target.peak, Math.min(1, level.peak * gain));
      target.body = Math.max(target.body, Math.min(1, level.body * gain));
    }
  }
  return levels;
}

/** Hasta cuánto se agranda una onda baja para que su forma se lea en poco alto. */
const MAX_SCALE = 3;

/** Barras espejadas de 2 px: de lejos se leen mejor que una curva apretada. */
export function drawBars(context: CanvasRenderingContext2D, levels: readonly (Level | null)[], height: number, color: string): void {
  const middle = height / 2;
  const loudest = levels.reduce((highest, level) => Math.max(highest, level ? (level.peak + level.body) / 2 : 0), 0);
  const scale = loudest > 0 ? Math.min(MAX_SCALE, 1 / loudest) : 1;
  context.fillStyle = color;
  context.beginPath();
  for (const [index, level] of levels.entries()) {
    if (!level) continue;
    const half = Math.max(0.5, ((level.peak + level.body) / 2) * scale * (middle - 1));
    context.rect(index * BAR_STEP, middle - half, BAR_WIDTH, half * 2);
  }
  context.fill();
}

const BAR_WIDTH = 2;
export const BAR_STEP = 3;
