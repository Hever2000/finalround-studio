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

const [FIRST, SECOND] = kWeighting();

/**
 * Los dos filtros en serie, para un canal. Pasa por acá cada muestra de la canción:
 * sin crear objetos. El orden de las cuentas no se puede cambiar, porque una canción
 * ya guardada se reconoce por estos valores, bit por bit.
 */
class KFilter {
  #x1 = 0;
  #x2 = 0;
  #y1 = 0;
  #y2 = 0;
  #z1 = 0;
  #z2 = 0;

  next(x: number): number {
    const y = FIRST.b0 * x + FIRST.b1 * this.#x1 + FIRST.b2 * this.#x2 - FIRST.a1 * this.#y1 - FIRST.a2 * this.#y2;
    const z = SECOND.b0 * y + SECOND.b1 * this.#y1 + SECOND.b2 * this.#y2 - SECOND.a1 * this.#z1 - SECOND.a2 * this.#z2;
    this.#x2 = this.#x1;
    this.#x1 = x;
    this.#y2 = this.#y1;
    this.#y1 = y;
    this.#z2 = this.#z1;
    this.#z1 = z;
    return z;
  }
}

const toPeak = (sample: number): number => Math.round((sample * 127) / PCM_SCALE);

/** Mide la canción mientras se importa, sin tenerla entera en memoria. */
export class Analyzer {
  readonly #peaks: number[] = [];
  readonly #loudness: number[] = [];
  readonly #left = new KFilter();
  readonly #right = new KFilter();
  #minLeft = 0;
  #maxLeft = 0;
  #minRight = 0;
  #maxRight = 0;
  #peakFrames = 0;
  #energy = 0;
  #loudnessFrames = 0;
  #peak = 0;

  /** Int16 estéreo intercalado. */
  add(samples: Int16Array): void {
    for (let i = 0; i < samples.length; i += PCM_CHANNELS) {
      const left = samples[i]!;
      const right = samples[i + 1]!;
      if (left < this.#minLeft) this.#minLeft = left;
      if (left > this.#maxLeft) this.#maxLeft = left;
      if (right < this.#minRight) this.#minRight = right;
      if (right > this.#maxRight) this.#maxRight = right;
      this.#peakFrames += 1;
      if (this.#peakFrames === PEAK_FRAMES) this.#closePeak();

      this.#energy += this.#left.next(left / PCM_SCALE) ** 2 + this.#right.next(right / PCM_SCALE) ** 2;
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
    const left = Math.max(-this.#minLeft, this.#maxLeft);
    const right = Math.max(-this.#minRight, this.#maxRight);
    if (right > left) this.#peaks.push(toPeak(this.#minRight), toPeak(this.#maxRight));
    else this.#peaks.push(toPeak(this.#minLeft), toPeak(this.#maxLeft));
    this.#peak = Math.max(this.#peak, left, right);
    this.#minLeft = 0;
    this.#maxLeft = 0;
    this.#minRight = 0;
    this.#maxRight = 0;
    this.#peakFrames = 0;
  }
}
