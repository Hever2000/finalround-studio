import { createStereo, dbToGain, type StereoBlock } from '../audio/pcm';

/** -1 dBFS: margen para que el MP3, que no reproduce los picos exactos, tampoco sature. */
export const CEILING = dbToGain(-1);

/** 5 ms: baja antes de que llegue el pico. También es la demora entre entrada y salida. */
export const LOOK_AHEAD = 220;

/** Frames que tarda en volver del silencio total al volumen normal. */
const RELEASE = 8820;

/** Frames previos que alcanzan para que el estado sea el mismo que viniendo desde el principio. */
export const LIMITER_MEMORY = RELEASE + 2 * LOOK_AHEAD;

const WINDOW = LOOK_AHEAD + 1;

interface Demand {
  frame: number;
  gain: number;
}

/**
 * Evita que la suma sature. Mientras nada pase el techo, la salida es la entrada
 * bit a bit, `LOOK_AHEAD` frames más tarde.
 */
export class Limiter {
  #frame = 0;
  #release = 1;
  /** Bajas pedidas que todavía cuentan, de menor a mayor ganancia. */
  #demands: Demand[] = [];
  /** Promedio móvil: convierte los escalones en rampas que llegan a tiempo. */
  readonly #window = new Float64Array(WINDOW).fill(1);
  #sum = WINDOW;
  #lowered = 0;
  /** Lo que ya entró y todavía no salió, seguido del bloque actual. */
  readonly #line: StereoBlock;

  constructor(maxFrames: number) {
    this.#line = createStereo(LOOK_AHEAD + maxFrames);
  }

  reset(): void {
    this.#frame = 0;
    this.#release = 1;
    this.#demands = [];
    this.#window.fill(1);
    this.#sum = WINDOW;
    this.#lowered = 0;
    this.#line.left.fill(0);
    this.#line.right.fill(0);
  }

  /** Reemplaza `block` por la salida. */
  process(block: StereoBlock, frames: number): void {
    const { left, right } = this.#line;
    left.set(block.left.subarray(0, frames), LOOK_AHEAD);
    right.set(block.right.subarray(0, frames), LOOK_AHEAD);
    if (this.#isIdle() && !this.#hasPeak(frames)) {
      block.left.set(left.subarray(0, frames));
      block.right.set(right.subarray(0, frames));
      this.#frame += frames;
    } else {
      for (let i = 0; i < frames; i += 1) {
        const gain = this.#next(Math.max(Math.abs(left[LOOK_AHEAD + i]!), Math.abs(right[LOOK_AHEAD + i]!)));
        block.left[i] = left[i]! * gain;
        block.right[i] = right[i]! * gain;
      }
    }
    left.copyWithin(0, frames, frames + LOOK_AHEAD);
    right.copyWithin(0, frames, frames + LOOK_AHEAD);
  }

  #isIdle(): boolean {
    return this.#release === 1 && this.#lowered === 0 && this.#demands.length === 0;
  }

  #hasPeak(frames: number): boolean {
    const { left, right } = this.#line;
    for (let i = LOOK_AHEAD; i < LOOK_AHEAD + frames; i += 1) {
      if (Math.abs(left[i]!) > CEILING || Math.abs(right[i]!) > CEILING) return true;
    }
    return false;
  }

  /** Entra el pico de un frame y sale la ganancia del que está `LOOK_AHEAD` atrás. */
  #next(peak: number): number {
    const frame = this.#frame;
    this.#frame += 1;
    if (peak > CEILING) {
      const gain = CEILING / peak;
      while (this.#demands.length > 0 && this.#demands.at(-1)!.gain >= gain) this.#demands.pop();
      this.#demands.push({ frame, gain });
    }
    if (this.#demands.length > 0 && this.#demands[0]!.frame < frame - LOOK_AHEAD) this.#demands.shift();
    this.#release = Math.min(1, this.#release + 1 / RELEASE, this.#demands[0]?.gain ?? 1);

    const slot = frame % WINDOW;
    const oldest = this.#window[slot]!;
    this.#window[slot] = this.#release;
    this.#lowered += (this.#release < 1 ? 1 : 0) - (oldest < 1 ? 1 : 0);
    // Con todo en 1 se vuelve al valor exacto, sin arrastrar redondeos.
    this.#sum = this.#lowered === 0 ? WINDOW : this.#sum + this.#release - oldest;
    return this.#sum / WINDOW;
  }
}
