import { clamp, SAMPLE_RATE, type Project, type SourceAnalysis } from './project';

export const TARGET_LUFS = -14;
export const NORMALIZATION_LIMITS = { min: -24, max: 12 } as const;

/** 100 ms: el paso entre ventanas de la norma. */
export const LOUDNESS_BLOCK_FRAMES = SAMPLE_RATE / 10;

const WINDOW_BLOCKS = 4;
const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;

const toLufs = (meanSquare: number): number => -0.691 + 10 * Math.log10(meanSquare);
const average = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Energía de cada ventana de 400 ms, corridas de a 100 ms (75 % de superposición). */
function windowEnergies(blocks: Float32Array, from: number, to: number): number[] {
  const energies: number[] = [];
  for (let start = from; start + WINDOW_BLOCKS <= to; start += 1) {
    energies.push(average([...blocks.subarray(start, start + WINDOW_BLOCKS)]));
  }
  return energies;
}

/** Doble umbral de BS.1770: las pausas y los pasajes muy bajos no cuentan. */
function gatedLoudness(energies: readonly number[]): number {
  const audible = energies.filter((energy) => toLufs(energy) > ABSOLUTE_GATE);
  if (audible.length === 0) return -Infinity;
  const threshold = toLufs(average(audible)) + RELATIVE_GATE;
  return toLufs(average(audible.filter((energy) => toLufs(energy) > threshold)));
}

/** Volumen integrado (ITU-R BS.1770) de los bloques `[fromBlock, toBlock)`, en LUFS. */
export function integratedLoudness(blocks: Float32Array, fromBlock = 0, toBlock = blocks.length): number {
  return gatedLoudness(windowEnergies(blocks, Math.max(0, fromBlock), Math.min(blocks.length, toBlock)));
}

/** Bloques de la canción que usa el proyecto, unidos: lo que se repite cuenta una vez. */
function usedBlocks(project: Project, sourceId: string, blockCount: number): { from: number; to: number }[] {
  const spans = project.clips
    .filter((clip) => clip.sourceId === sourceId)
    .map((clip) => {
      // Un tramo más corto que una ventana no se podría medir: se agranda hasta que entre una.
      const from = clamp(Math.floor(clip.start / LOUDNESS_BLOCK_FRAMES), 0, Math.max(0, blockCount - WINDOW_BLOCKS));
      return { from, to: clamp(Math.ceil(clip.end / LOUDNESS_BLOCK_FRAMES), from + WINDOW_BLOCKS, Math.max(blockCount, from + WINDOW_BLOCKS)) };
    })
    .toSorted((a, b) => a.from - b.from);
  const merged: { from: number; to: number }[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else merged.push(span);
  }
  return merged;
}

/**
 * Cuánto subir o bajar cada canción, en dB. Se mide todo lo que el proyecto usa de
 * la canción y no cada clip: cortarla no puede emparejar sus partes suaves y fuertes.
 * Sin `project.normalize`, o sin nada que medir, es 0.
 */
export function normalizationGainDb(
  project: Project,
  analysesById: Readonly<Record<string, SourceAnalysis | undefined>>,
): Record<string, number> {
  const gains: Record<string, number> = {};
  for (const { sourceId } of project.clips) {
    if (sourceId in gains) continue;
    const blocks = analysesById[sourceId]?.loudnessBlocks;
    if (!project.normalize || !blocks) {
      gains[sourceId] = 0;
      continue;
    }
    const energies = usedBlocks(project, sourceId, blocks.length).flatMap(({ from, to }) => windowEnergies(blocks, from, Math.min(to, blocks.length)));
    const loudness = gatedLoudness(energies);
    gains[sourceId] = loudness === -Infinity ? 0 : clamp(TARGET_LUFS - loudness, NORMALIZATION_LIMITS.min, NORMALIZATION_LIMITS.max);
  }
  return gains;
}
