import { LOUDNESS_BLOCK_FRAMES } from '@/domain/loudness';
import { SAMPLE_RATE, type SourceAnalysis } from '@/domain/project';
import { PCM_SCALE } from '../audio/pcm';
import { PCM_CHANNELS } from '../audio/types';

const PEAKS_PER_SECOND = 100;
const PEAK_FRAMES = SAMPLE_RATE / PEAKS_PER_SECOND;

interface Coefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Los dos filtros de la ponderación K. La norma los da solo para 48 kHz; estos son
 * los parámetros analógicos equivalentes, llevados a 44,1 kHz.
 */
function kWeighting(): [Coefficients, Coefficients] {
  const shelf = Math.tan((Math.PI * 1681.974450955533) / SAMPLE_RATE);
  const shelfQ = 0.7071752369554196;
  const high = 10 ** (3.999843853973347 / 20);
  const band = high ** 0.4996667741545416;
  const shelfNorm = 1 + shelf / shelfQ + shelf ** 2;
  const pass = Math.tan((Math.PI * 38.13547087602444) / SAMPLE_RATE);
  const passQ = 0.5003270373238773;
  const passNorm = 1 + pass / passQ + pass ** 2;
  return [
    {
      b0: (high + (band * shelf) / shelfQ + shelf ** 2) / shelfNorm,
      b1: (2 * (shelf ** 2 - high)) / shelfNorm,
      b2: (high - (band * shelf) / shelfQ + shelf ** 2) / shelfNorm,
      a1: (2 * (shelf ** 2 - 1)) / shelfNorm,
      a2: (1 - shelf / shelfQ + shelf ** 2) / shelfNorm,
    },
    { b0: 1, b1: -2, b2: 1, a1: (2 * (pass ** 2 - 1)) / passNorm, a2: (1 - pass / passQ + pass ** 2) / passNorm },
  ];
}

const STAGES = kWeighting();

/** Los dos filtros en serie, para un canal. */
function createKFilter(): (sample: number) => number {
  const [first, second] = STAGES;
  let [x1, x2, y1, y2, z1, z2] = [0, 0, 0, 0, 0, 0];
  return (x) => {
    const y = first.b0 * x + first.b1 * x1 + first.b2 * x2 - first.a1 * y1 - first.a2 * y2;
    const z = second.b0 * y + second.b1 * y1 + second.b2 * y2 - second.a1 * z1 - second.a2 * z2;
    [x2, x1, y2, y1, z2, z1] = [x1, x, y1, y, z1, z];
    return z;
  };
}

const toPeak = (sample: number): number => Math.round((sample * 127) / PCM_SCALE);

/** Mide la canción mientras se importa, sin tenerla entera en memoria. */
export class Analyzer {
  readonly #peaks: number[] = [];
  readonly #loudness: number[] = [];
  readonly #filters = [createKFilter(), createKFilter()] as const;
  #min = [0, 0];
  #max = [0, 0];
  #peakFrames = 0;
  #energy = 0;
  #loudnessFrames = 0;
  #peak = 0;

  /** Int16 estéreo intercalado. */
  add(samples: Int16Array): void {
    const [filterLeft, filterRight] = this.#filters;
    for (let i = 0; i < samples.length; i += PCM_CHANNELS) {
      const left = samples[i]!;
      const right = samples[i + 1]!;
      if (left < this.#min[0]!) this.#min[0] = left;
      if (left > this.#max[0]!) this.#max[0] = left;
      if (right < this.#min[1]!) this.#min[1] = right;
      if (right > this.#max[1]!) this.#max[1] = right;
      this.#peakFrames += 1;
      if (this.#peakFrames === PEAK_FRAMES) this.#closePeak();

      this.#energy += filterLeft(left / PCM_SCALE) ** 2 + filterRight(right / PCM_SCALE) ** 2;
      this.#loudnessFrames += 1;
      if (this.#loudnessFrames === LOUDNESS_BLOCK_FRAMES) {
        this.#loudness.push(this.#energy / LOUDNESS_BLOCK_FRAMES);
        this.#energy = 0;
        this.#loudnessFrames = 0;
      }
    }
  }

  /** El último bloque de volumen, si quedó incompleto, no cuenta: así lo pide la norma. */
  finish(): Omit<SourceAnalysis, 'sourceId'> {
    if (this.#peakFrames > 0) this.#closePeak();
    return {
      peaksPerSecond: PEAKS_PER_SECOND,
      peaks: Int8Array.from(this.#peaks),
      loudnessBlocks: Float32Array.from(this.#loudness),
      peak: this.#peak / PCM_SCALE,
    };
  }

  #closePeak(): void {
    const [left, right] = [0, 1].map((channel) => Math.max(-this.#min[channel]!, this.#max[channel]!)) as [number, number];
    const strongest = right > left ? 1 : 0;
    this.#peaks.push(toPeak(this.#min[strongest]!), toPeak(this.#max[strongest]!));
    this.#peak = Math.max(this.#peak, left, right);
    this.#min = [0, 0];
    this.#max = [0, 0];
    this.#peakFrames = 0;
  }
}
