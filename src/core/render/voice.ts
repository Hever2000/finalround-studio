import type { StereoBlock } from '../audio/pcm';
import { StretchReader, type StretchPool } from '../audio/stretch';
import type { PcmReader } from '../audio/types';
import { applyEnvelope } from './envelope';
import type { VoicePlan } from './plan';
import { VoiceSource } from './voiceSource';

/** Una lectura en curso: produce el audio de su plan, en orden, con volúmenes y fades. */
export class Voice {
  readonly plan: VoicePlan;
  readonly #source: VoiceSource;
  /** `null` a velocidad y tono originales: el audio se copia tal cual. */
  readonly #stretch: StretchReader | null;
  #position: number;

  private constructor(plan: VoicePlan, source: VoiceSource, stretch: StretchReader | null, position: number) {
    this.plan = plan;
    this.#source = source;
    this.#stretch = stretch;
    this.#position = position;
  }

  static async open(plan: VoicePlan, reader: PcmReader, pool: StretchPool, position: number): Promise<Voice> {
    const source = new VoiceSource(reader, plan.segments);
    await source.open();
    const isOriginal = plan.speed === 1 && plan.semitones === 0;
    const stretch = isOriginal ? null : new StretchReader(pool, source, plan.speed, plan.semitones);
    const voice = new Voice(plan, source, stretch, position);
    try {
      await stretch?.seek((position - plan.start) * plan.speed);
    } catch (error) {
      voice.dispose();
      throw error;
    }
    return voice;
  }

  async read(output: StereoBlock, frames: number): Promise<void> {
    const from = this.#position;
    const local = from - this.plan.start;
    if (this.#stretch) {
      await this.#stretch.prepare(frames);
      this.#stretch.read(output, frames);
    } else {
      await this.#source.load(local, local + frames);
      this.#source.read(local, frames, output);
    }
    this.#position += frames;
    for (const { start, end, envelope } of this.plan.clips) {
      const clipFrom = Math.max(from, start);
      const clipTo = Math.min(this.#position, end);
      if (clipFrom < clipTo) applyEnvelope(output, clipFrom - from, clipFrom - start, clipTo - start, envelope);
    }
  }

  dispose(): void {
    this.#stretch?.dispose();
  }
}
