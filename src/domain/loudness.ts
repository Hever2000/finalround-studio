import { clamp, SAMPLE_RATE, type Project, type SourceAnalysis } from './project';

export const TARGET_LUFS = -14;
export const NORMALIZATION_LIMITS = { min: -24, max: 12 } as const;

/** 100 ms: el paso entre ventanas de la norma. */
export const LOUDNESS_BLOCK_FRAMES = SAMPLE_RATE / 10;

const WINDOW_BLOCKS = 4;
/** Los umbrales de la norma, -70 LUFS y -10 LU, en energía: no hace falta un logaritmo por ventana. */
const ABSOLUTE_GATE = 10 ** ((-70 + 0.691) / 10);
const RELATIVE_GATE = 10 ** (-10 / 10);

const toLufs = (meanSquare: number): number => -0.691 + 10 * Math.log10(meanSquare);

/** Bloques `[from, to)`. */
interface BlockSpan {
  from: number;
  to: number;
}

/**
 * Energía media de las ventanas de 400 ms, corridas de a 100 ms, que superan `gate`.
 * `NaN` si no hay ninguna. Se llama al arrastrar un control: no crea nada en memoria.
 */
function meanEnergyAbove(gate: number, blocks: Float32Array, spans: readonly BlockSpan[]): number {
  let sum = 0;
  let count = 0;
  for (const { from, to } of spans) {
    for (let i = from; i + WINDOW_BLOCKS <= to; i += 1) {
      const energy = (blocks[i]! + blocks[i + 1]! + blocks[i + 2]! + blocks[i + 3]!) / WINDOW_BLOCKS;
      if (energy <= gate) continue;
      sum += energy;
      count += 1;
    }
  }
  return sum / count;
}

/** Doble umbral de BS.1770: las pausas y los pasajes muy bajos no cuentan. */
function gatedLoudness(blocks: Float32Array, spans: readonly BlockSpan[]): number {
  const audible = meanEnergyAbove(ABSOLUTE_GATE, blocks, spans);
  if (Number.isNaN(audible)) return -Infinity;
  return toLufs(meanEnergyAbove(Math.max(ABSOLUTE_GATE, audible * RELATIVE_GATE), blocks, spans));
}

/** Volumen integrado (ITU-R BS.1770) de los bloques `[fromBlock, toBlock)`, en LUFS. */
export function integratedLoudness(blocks: Float32Array, fromBlock = 0, toBlock = blocks.length): number {
  return gatedLoudness(blocks, [{ from: Math.max(0, fromBlock), to: Math.min(blocks.length, toBlock) }]);
}

/**
 * Lo último medido de cada canción. El reproductor y las ondas preguntan lo mismo en
 * cada cambio. Se va con el análisis, que nunca se modifica.
 */
const measured = new WeakMap<Float32Array, { key: string; loudness: number }>();

function loudnessOf(blocks: Float32Array, spans: readonly BlockSpan[]): number {
  const key = spans.map(({ from, to }) => `${from}-${to}`).join();
  const known = measured.get(blocks);
  if (known?.key === key) return known.loudness;
  const loudness = gatedLoudness(blocks, spans);
  measured.set(blocks, { key, loudness });
  return loudness;
}

/** Bloques de la canción que usa el proyecto, unidos: lo que se repite cuenta una vez. */
function usedBlocks(project: Project, sourceId: string, blockCount: number): BlockSpan[] {
  const spans = project.clips
    .filter((clip) => clip.sourceId === sourceId)
    .map((clip) => {
      // Un tramo más corto que una ventana no se podría medir: se agranda hasta que entre una.
      const from = clamp(Math.floor(clip.start / LOUDNESS_BLOCK_FRAMES), 0, Math.max(0, blockCount - WINDOW_BLOCKS));
      return { from, to: clamp(Math.ceil(clip.end / LOUDNESS_BLOCK_FRAMES), from + WINDOW_BLOCKS, Math.max(blockCount, from + WINDOW_BLOCKS)) };
    })
    .toSorted((a, b) => a.from - b.from);
  const merged: BlockSpan[] = [];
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
    const loudness = loudnessOf(blocks, usedBlocks(project, sourceId, blocks.length).map(({ from, to }) => ({ from, to: Math.min(to, blocks.length) })));
    gains[sourceId] = loudness === -Infinity ? 0 : clamp(TARGET_LUFS - loudness, NORMALIZATION_LIMITS.min, NORMALIZATION_LIMITS.max);
  }
  return gains;
}
