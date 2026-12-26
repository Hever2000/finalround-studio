import { PCM_CHANNELS, type PcmReader } from '../audio/types';
import { PCM_SCALE, type StereoBlock } from '../audio/pcm';

const CHUNK_FRAMES = 16384;
/** Unos 1,9 s por voz (330 KB), sin importar cuánto dure la canción. */
const MAX_CHUNKS = 5;

export interface SourceSpan {
  from: number;
  to: number;
}

/** Lee la canción de a pedazos y recuerda los últimos. */
export class PcmCache {
  readonly #reader: PcmReader;
  /** El orden de inserción es el de uso: el primero es el más viejo. */
  readonly #chunks = new Map<number, Int16Array>();

  constructor(reader: PcmReader) {
    this.#reader = reader;
  }

  async load(spans: readonly SourceSpan[]): Promise<void> {
    const needed = new Set<number>();
    for (const { from, to } of spans) {
      const last = Math.min(to, this.#reader.frames) - 1;
      for (let index = Math.floor(Math.max(0, from) / CHUNK_FRAMES); index * CHUNK_FRAMES <= last; index += 1) needed.add(index);
    }
    const loaded = await Promise.all(
      [...needed].map(async (index) => [index, this.#chunks.get(index) ?? (await this.#reader.read(index * CHUNK_FRAMES, CHUNK_FRAMES))] as const),
    );
    for (const [index, chunk] of loaded) {
      this.#chunks.delete(index);
      this.#chunks.set(index, chunk);
    }
    for (const index of this.#chunks.keys()) {
      if (this.#chunks.size <= MAX_CHUNKS || needed.has(index)) break;
      this.#chunks.delete(index);
    }
  }

  /** Copia frames ya cargados a `output` desde `offset`. Fuera de la canción es silencio. */
  read(from: number, frames: number, { left, right }: StereoBlock, offset: number): void {
    const end = from + frames;
    let position = from;
    while (position < end) {
      const target = offset + position - from;
      if (position < 0 || position >= this.#reader.frames) {
        const stop = position < 0 ? Math.min(end, 0) : end;
        left.fill(0, target, target + stop - position);
        right.fill(0, target, target + stop - position);
        position = stop;
        continue;
      }
      const index = Math.floor(position / CHUNK_FRAMES);
      const chunk = this.#chunks.get(index);
      if (!chunk) throw new Error('PCM sin cargar');
      const stop = Math.min(end, (index + 1) * CHUNK_FRAMES, this.#reader.frames);
      let sample = (position - index * CHUNK_FRAMES) * PCM_CHANNELS;
      for (let i = target; i < target + stop - position; i += 1) {
        left[i] = chunk[sample]! / PCM_SCALE;
        right[i] = chunk[sample + 1]! / PCM_SCALE;
        sample += PCM_CHANNELS;
      }
      position = stop;
    }
  }
}
