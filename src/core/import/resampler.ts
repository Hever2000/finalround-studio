import { SAMPLE_RATE } from '@/domain/project';
import { createStereo, type StereoBlock } from '../audio/pcm';

/** Atenuación de lo que quedaría fuera de banda: por debajo del ruido de 16 bits. */
const STOPBAND_DB = 96;
/** Parte de la banda que ocupa el corte: a 48 kHz, los graves y agudos hasta 20 kHz pasan enteros. */
const TRANSITION = 0.093;
/** Con frecuencias raras no se guardan todas las fases: la más cercana ya da un error inaudible. */
const MAX_PHASES = 16384;

const greatestCommonDivisor = (a: number, b: number): number => (b === 0 ? a : greatestCommonDivisor(b, a % b));

function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; term > sum * 1e-12; k += 1) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

/** Un filtro pasabajos (sinc con ventana de Kaiser) por cada posición posible entre dos muestras. */
function designPhases(inputRate: number, phases: number): { taps: number; table: Float32Array } {
  const band = Math.min(1, SAMPLE_RATE / inputRate);
  const beta = 0.1102 * (STOPBAND_DB - 8.7);
  const half = Math.ceil((STOPBAND_DB - 8) / (2.285 * 2 * Math.PI * TRANSITION * band) / 2);
  const taps = half * 2;
  const table = new Float32Array(taps * phases);
  const row = new Float64Array(taps);
  const scale = bessel0(beta);
  for (let phase = 0; phase < phases; phase += 1) {
    let sum = 0;
    for (let tap = 0; tap < taps; tap += 1) {
      const distance = tap - half + 1 - phase / phases;
      const angle = Math.PI * distance * band;
      const sinc = angle === 0 ? 1 : Math.sin(angle) / angle;
      const window = bessel0(beta * Math.sqrt(Math.max(0, 1 - (distance / half) ** 2))) / scale;
      row[tap] = sinc * window;
      sum += row[tap]!;
    }
    for (let tap = 0; tap < taps; tap += 1) table[phase * taps + tap] = row[tap]! / sum;
  }
  return { taps, table };
}

/**
 * Pasa audio a 44100 Hz por partes, sin demora: el frame de salida `n` es el
 * instante `n / 44100` de la entrada. En total salen `round(entrada * 44100 / frecuencia)`.
 */
export class Resampler {
  readonly #inputRate: number;
  /** La posición avanza `#step / #ratio` frames de entrada por cada uno de salida. */
  readonly #step: number;
  readonly #ratio: number;
  readonly #phases: number;
  readonly #taps: number;
  readonly #table: Float32Array;
  /** Entrada pendiente. El primer frame es `#base` contando desde el principio. */
  #pending: StereoBlock;
  #pendingFrames: number;
  #base: number;
  #position = 0;
  #remainder = 0;
  #received = 0;
  #sent = 0;

  constructor(inputRate: number) {
    const divisor = greatestCommonDivisor(inputRate, SAMPLE_RATE);
    this.#inputRate = inputRate;
    this.#step = inputRate / divisor;
    this.#ratio = SAMPLE_RATE / divisor;
    this.#phases = Math.min(this.#ratio, MAX_PHASES);
    const { taps, table } = designPhases(inputRate, this.#phases);
    this.#taps = taps;
    this.#table = table;
    // Silencio antes del comienzo, para que el filtro quede centrado en el primer frame.
    this.#pendingFrames = taps / 2 - 1;
    this.#base = -this.#pendingFrames;
    this.#pending = createStereo(this.#pendingFrames);
  }

  process(input: StereoBlock): StereoBlock {
    this.#received += input.left.length;
    this.#append(input);
    return this.#produce(Infinity);
  }

  /** Lo que faltaba al terminar la entrada. */
  finish(): StereoBlock {
    this.#append(createStereo(this.#taps));
    return this.#produce(Math.round((this.#received * SAMPLE_RATE) / this.#inputRate) - this.#sent);
  }

  #append({ left, right }: StereoBlock): void {
    const joined = createStereo(this.#pendingFrames + left.length);
    joined.left.set(this.#pending.left);
    joined.right.set(this.#pending.right);
    joined.left.set(left, this.#pendingFrames);
    joined.right.set(right, this.#pendingFrames);
    this.#pending = joined;
    this.#pendingFrames = joined.left.length;
  }

  #produce(limit: number): StereoBlock {
    const taps = this.#taps;
    const reach = taps / 2;
    const { left, right } = this.#pending;
    // El último frame de entrada que el filtro puede tener como centro. Sobra uno, por el redondeo de fase.
    const last = this.#base + this.#pendingFrames - 2 - reach;
    const possible = Math.floor(((last - this.#position + 1) * this.#ratio - this.#remainder - 1) / this.#step) + 1;
    const count = Math.max(0, Math.min(limit, possible));
    const output = createStereo(count);
    for (let i = 0; i < count; i += 1) {
      let phase = this.#remainder;
      let center = this.#position;
      if (this.#phases !== this.#ratio) {
        phase = Math.round((phase * this.#phases) / this.#ratio);
        if (phase === this.#phases) [phase, center] = [0, center + 1];
      }
      const row = phase * taps;
      const first = center - reach + 1 - this.#base;
      let sumLeft = 0;
      let sumRight = 0;
      for (let tap = 0; tap < taps; tap += 1) {
        const weight = this.#table[row + tap]!;
        sumLeft += left[first + tap]! * weight;
        sumRight += right[first + tap]! * weight;
      }
      output.left[i] = sumLeft;
      output.right[i] = sumRight;
      this.#remainder += this.#step;
      const advance = Math.floor(this.#remainder / this.#ratio);
      this.#position += advance;
      this.#remainder -= advance * this.#ratio;
    }
    this.#sent += count;
    const consumed = Math.min(this.#pendingFrames, Math.max(0, this.#position - reach + 1 - this.#base));
    this.#pending = { left: left.slice(consumed), right: right.slice(consumed) };
    this.#pendingFrames -= consumed;
    this.#base += consumed;
    return output;
  }
}
