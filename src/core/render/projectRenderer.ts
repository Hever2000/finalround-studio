import { clamp, type Project, type Source } from '@/domain/project';
import { effectiveFades } from '@/domain/timeline';
import { createStereo, dbToGain, type StereoBlock } from '../audio/pcm';
import type { StretchPool } from '../audio/stretch';
import type { PcmReader } from '../audio/types';
import { applyFades } from './envelope';
import { Limiter, LIMITER_MEMORY, LOOK_AHEAD } from './limiter';
import { planProject, type RenderPlan, type VoicePlan } from './plan';
import { Voice } from './voice';

/** Frames que se mezclan por vuelta: acota cuánto audio se tiene en memoria. */
const MIX_FRAMES = 4096;

export interface RendererOptions {
  project: Project;
  sources: readonly Pick<Source, 'id' | 'frames'>[];
  /** Por id de canción, como lo da `normalizationGainDb`. */
  normalizationDb: Readonly<Record<string, number>>;
  openPcm: (sourceId: string) => Promise<PcmReader>;
  stretchPool: StretchPool;
}

/**
 * Convierte un proyecto en audio, de a bloques y en orden. Es lo que se escucha y
 * lo que se exporta: no puede haber diferencias entre los dos.
 */
export class ProjectRenderer {
  readonly total: number;
  readonly #options: RendererOptions;
  readonly #plan: RenderPlan;
  readonly #gain: number;
  readonly #fades: { length: number; fadeIn: number; fadeOut: number };
  readonly #limiter = new Limiter(MIX_FRAMES);
  readonly #voices = new Map<VoicePlan, Voice>();
  readonly #scratch = createStereo(MIX_FRAMES);
  readonly #mixed = createStereo(MIX_FRAMES);
  #position = 0;
  /** Va adelantado: el limitador necesita ver lo que viene. */
  #mixPosition = 0;
  #isPrimed = false;

  constructor(options: RendererOptions) {
    this.#options = options;
    const { project, normalizationDb, sources } = options;
    this.#plan = planProject(project, normalizationDb, Object.fromEntries(sources.map(({ id, frames }) => [id, frames])));
    this.total = this.#plan.total;
    this.#gain = dbToGain(project.gainDb);
    this.#fades = { length: this.total, ...effectiveFades(project, this.total) };
  }

  /** Próximo frame que va a salir. */
  get position(): number {
    return this.#position;
  }

  seek(frame: number): void {
    this.#releaseVoices();
    this.#position = clamp(Math.round(frame), 0, this.total);
    this.#mixPosition = Math.max(0, this.#position - LIMITER_MEMORY);
    this.#limiter.reset();
    this.#isPrimed = false;
  }

  /** Los próximos `frames`, o menos si termina el proyecto. `null` cuando no queda nada. */
  async render(frames: number): Promise<StereoBlock | null> {
    const count = Math.min(frames, this.total - this.#position);
    if (count <= 0) return null;
    if (!this.#isPrimed) {
      // Lo anterior a la posición, más la demora del limitador, no se escucha.
      await this.#advance(this.#position - this.#mixPosition + LOOK_AHEAD, null);
      this.#isPrimed = true;
    }
    const output = createStereo(count);
    await this.#advance(count, output);
    this.#position += count;
    return output;
  }

  /** Devuelve las instancias que usaban las voces. Después se puede volver a usar con `seek`. */
  dispose(): void {
    this.seek(this.#position);
  }

  async #advance(frames: number, output: StereoBlock | null): Promise<void> {
    for (let done = 0; done < frames; ) {
      const count = Math.min(MIX_FRAMES, frames - done);
      await this.#mix(count);
      this.#limiter.process(this.#mixed, count);
      output?.left.set(this.#mixed.left.subarray(0, count), done);
      output?.right.set(this.#mixed.right.subarray(0, count), done);
      done += count;
    }
  }

  async #mix(frames: number): Promise<void> {
    const { left, right } = this.#mixed;
    left.fill(0, 0, frames);
    right.fill(0, 0, frames);
    const from = this.#mixPosition;
    const to = from + frames;
    for (const plan of this.#plan.voices) {
      if (plan.start >= to) break;
      if (plan.end <= from || plan.clips.every(({ envelope }) => envelope.gain === 0)) continue;
      const start = Math.max(from, plan.start);
      const end = Math.min(to, plan.end);
      const voice = this.#voices.get(plan) ?? (await this.#openVoice(plan, start));
      await voice.read(this.#scratch, end - start);
      for (let i = 0; i < end - start; i += 1) {
        left[start - from + i]! += this.#scratch.left[i]!;
        right[start - from + i]! += this.#scratch.right[i]!;
      }
      if (end === plan.end) this.#closeVoice(voice);
    }
    if (this.#gain !== 1) {
      for (let i = 0; i < frames; i += 1) {
        left[i]! *= this.#gain;
        right[i]! *= this.#gain;
      }
    }
    if (from < this.total) applyFades(this.#mixed, 0, from, Math.min(to, this.total), this.#fades);
    this.#mixPosition = to;
  }

  async #openVoice(plan: VoicePlan, position: number): Promise<Voice> {
    const { openPcm, stretchPool } = this.#options;
    const voice = await Voice.open(plan, await openPcm(plan.sourceId), stretchPool, position);
    this.#voices.set(plan, voice);
    return voice;
  }

  #closeVoice(voice: Voice): void {
    this.#voices.delete(voice.plan);
    voice.dispose();
  }

  #releaseVoices(): void {
    for (const voice of this.#voices.values()) this.#closeVoice(voice);
  }
}
