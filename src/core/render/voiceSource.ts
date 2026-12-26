import { createStereo, type StereoBlock } from '../audio/pcm';
import type { LoadableSource } from '../audio/stretch';
import type { PcmReader } from '../audio/types';
import { crossfadeIn, crossfadeOut } from './curves';
import { PcmCache, type SourceSpan } from './pcmCache';

/** 10 ms: tapa el salto de una vuelta a la otra sin que se note la mezcla. */
const SEAM_FRAMES = 441;

/** Tramo `[start, end)` de la canción. */
export interface Segment {
  start: number;
  end: number;
}

interface Piece extends Segment {
  /** Dónde empieza en la secuencia. */
  at: number;
  /** Primeros frames ya mezclados con lo que seguía en la canción. */
  seam: StereoBlock | null;
}

/** Cuánto se parecen dos tramos: 0 si no tienen relación, 1 si son iguales. */
function similarity(a: StereoBlock, b: StereoBlock): number {
  let product = 0;
  let energyA = 0;
  let energyB = 0;
  for (const channel of ['left', 'right'] as const) {
    for (const [i, x] of a[channel].entries()) {
      const y = b[channel][i]!;
      product += x * y;
      energyA += x * x;
      energyB += y * y;
    }
  }
  const energy = Math.sqrt(energyA * energyB);
  return energy > 0 ? Math.max(0, Math.min(1, product / energy)) : 0;
}

/**
 * Potencia constante, corregida por el parecido: en un loop bien cortado los dos
 * lados suenan casi igual y sumados a potencia constante darían un golpe de +3 dB.
 */
export function blendSeam(incoming: StereoBlock, outgoing: StereoBlock): StereoBlock {
  const frames = incoming.left.length;
  const blended = createStereo(frames);
  const likeness = similarity(incoming, outgoing);
  for (let i = 0; i < frames; i += 1) {
    const progress = (i + 0.5) / frames;
    const gainIn = crossfadeIn(progress);
    const gainOut = crossfadeOut(progress);
    const scale = 1 / Math.sqrt(1 + 2 * gainIn * gainOut * likeness);
    blended.left[i] = (incoming.left[i]! * gainIn + outgoing.left[i]! * gainOut) * scale;
    blended.right[i] = (incoming.right[i]! * gainIn + outgoing.right[i]! * gainOut) * scale;
  }
  return blended;
}

/**
 * Tramos de una canción, uno detrás del otro, como si fueran un solo audio. Los
 * contiguos quedan intactos; los que vuelven atrás (loops) se unen con una costura.
 * Antes del primero y después del último sigue la canción real, que es lo que el
 * cambio de velocidad necesita para no perder los bordes.
 */
export class VoiceSource implements LoadableSource {
  readonly #reader: PcmReader;
  readonly #cache: PcmCache;
  readonly #pieces: Piece[] = [];

  constructor(reader: PcmReader, segments: readonly Segment[]) {
    this.#reader = reader;
    this.#cache = new PcmCache(reader);
    let at = 0;
    for (const { start, end } of segments) {
      const last = this.#pieces.at(-1);
      if (last?.end === start) last.end = end;
      else this.#pieces.push({ at, start, end, seam: null });
      at += end - start;
    }
  }

  /** Hay que llamarla una vez antes de leer. */
  async open(): Promise<void> {
    const seams = new Map<string, StereoBlock>();
    for (const [index, piece] of this.#pieces.entries()) {
      const previous = this.#pieces[index - 1];
      if (!previous) continue;
      // Si la canción termina ahí no hay con qué mezclar, y un fade arruinaría un loop ya preparado.
      const frames = Math.min(SEAM_FRAMES, piece.end - piece.start, this.#reader.frames - previous.end);
      if (frames <= 0) continue;
      const key = `${previous.end}:${piece.start}:${frames}`;
      const seam = seams.get(key) ?? blendSeam(await this.#excerpt(piece.start, frames), await this.#excerpt(previous.end, frames));
      seams.set(key, seam);
      piece.seam = seam;
    }
  }

  async load(from: number, to: number): Promise<void> {
    const spans: SourceSpan[] = [];
    this.#forEachSpan(from, to, (start, frames) => spans.push({ from: start, to: start + frames }));
    await this.#cache.load(spans);
  }

  read(from: number, frames: number, output: StereoBlock): void {
    this.#forEachSpan(from, from + frames, (start, count, offset, piece) => {
      this.#cache.read(start, count, output, offset);
      const { seam } = piece;
      const local = start - piece.start;
      if (!seam || local < 0 || local >= seam.left.length) return;
      const end = Math.min(seam.left.length, local + count);
      output.left.set(seam.left.subarray(local, end), offset);
      output.right.set(seam.right.subarray(local, end), offset);
    });
  }

  async #excerpt(from: number, frames: number): Promise<StereoBlock> {
    const block = createStereo(frames);
    await this.#cache.load([{ from, to: from + frames }]);
    this.#cache.read(from, frames, block, 0);
    return block;
  }

  #forEachSpan(from: number, to: number, visit: (start: number, frames: number, offset: number, piece: Piece) => void): void {
    let index = this.#pieceAt(from);
    let position = from;
    while (position < to) {
      const piece = this.#pieces[index]!;
      const next = this.#pieces[index + 1];
      const stop = next ? Math.min(to, next.at) : to;
      visit(piece.start + position - piece.at, stop - position, position - from, piece);
      position = stop;
      index += 1;
    }
  }

  #pieceAt(position: number): number {
    let low = 0;
    let high = this.#pieces.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.#pieces[middle]!.at <= position) low = middle;
      else high = middle - 1;
    }
    return low;
  }
}
