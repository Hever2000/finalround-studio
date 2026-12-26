import { SAMPLE_RATE } from '@/domain/project';
import { PCM_CHANNELS } from './types';
import { createStereo, type StereoBlock } from './pcm';

/**
 * Nombres minificados que exporta el binario de signalsmith-stretch 1.3.2 (ver
 * docs/audio.md). Otra versión puede usar otras letras: no se actualiza uno sin el otro.
 */
interface StretchExports extends WebAssembly.Exports {
  e: WebAssembly.Memory;
  f: () => void;
  h: (channels: number, length: number) => number;
  i: () => number;
  j: () => number;
  k: () => number;
  l: () => number;
  m: () => void;
  n: (channels: number, sampleRate: number) => void;
  r: (semitones: number, tonalityLimit: number) => void;
  v: (inputFrames: number, speed: number) => void;
  w: (inputFrames: number, outputFrames: number) => void;
}

const WASM_PAGE = 65536;
const SEED = 1;

/** Frames que se procesan por vuelta. Fijo: así el resultado no depende de cuánto pida quien lee. */
const BLOCK = 512;

/** Una instancia del binario. Guarda un solo estado: no sirve para dos voces a la vez. */
class StretchInstance {
  readonly inputLatency: number;
  readonly outputLatency: number;
  /** Frames de entrada que hay que darle antes de empezar en un punto cualquiera. */
  readonly seekFrames: number;
  readonly #exports: StretchExports;
  readonly #pointer: number;
  #random = SEED;

  constructor(module: WebAssembly.Module) {
    const bytes = () => new Uint8Array(this.#exports.e.buffer);
    const instance = new WebAssembly.Instance(module, {
      a: {
        // random_get: determinista, para que el mismo proyecto dé siempre el mismo archivo.
        a: (pointer: number, length: number) => {
          const memory = bytes();
          for (let i = 0; i < length; i += 1) {
            this.#random = (Math.imul(this.#random, 1664525) + 1013904223) >>> 0;
            memory[pointer + i] = this.#random >>> 24;
          }
          return 0;
        },
        b: (requested: number) => {
          const current = this.#exports.e.buffer.byteLength;
          try {
            this.#exports.e.grow(Math.ceil((Math.max(requested >>> 0, current * 1.5) - current) / WASM_PAGE));
            return 1;
          } catch {
            return 0;
          }
        },
        c: (target: number, source: number, length: number) => {
          bytes().copyWithin(target, source, source + length);
        },
        d: () => {
          throw new Error('signalsmith-stretch se detuvo');
        },
      },
    });
    this.#exports = instance.exports as StretchExports;
    this.#exports.f();
    this.#exports.n(PCM_CHANNELS, SAMPLE_RATE);
    this.inputLatency = this.#exports.k();
    this.outputLatency = this.#exports.l();
    this.seekFrames = this.#exports.i() + this.#exports.j();
    // `seekFrames` supera siempre lo que pide un bloque a la velocidad máxima.
    this.#pointer = this.#exports.h(PCM_CHANNELS, this.seekFrames);
  }

  /** La memoria puede crecer en cualquier llamada, y ahí las vistas anteriores dejan de valer. */
  #view(channel: number, frames: number): Float32Array {
    return new Float32Array(this.#exports.e.buffer, this.#pointer + channel * this.seekFrames * Float32Array.BYTES_PER_ELEMENT, frames);
  }

  setInput(input: StereoBlock, frames: number): void {
    this.#view(0, frames).set(input.left.subarray(0, frames));
    this.#view(1, frames).set(input.right.subarray(0, frames));
  }

  start(semitones: number, speed: number): void {
    this.#random = SEED;
    this.#exports.r(semitones, 0);
    this.#exports.m();
    this.#exports.v(this.seekFrames, speed);
  }

  process(inputFrames: number, outputFrames: number, output: StereoBlock): void {
    this.#exports.w(inputFrames, outputFrames);
    output.left.set(this.#view(2, outputFrames));
    output.right.set(this.#view(3, outputFrames));
  }
}

/** Reutiliza instancias: crear una lleva unos milisegundos y más de 1 MB. */
export class StretchPool {
  readonly #module: WebAssembly.Module;
  readonly #free: StretchInstance[] = [];

  constructor(module: WebAssembly.Module) {
    this.#module = module;
  }

  acquire(): StretchInstance {
    return this.#free.pop() ?? new StretchInstance(this.#module);
  }

  release(instance: StretchInstance): void {
    this.#free.push(instance);
  }
}

/** Audio de entrada: `load` trae el tramo y después `read` lo copia sin esperar. */
export interface LoadableSource {
  load(from: number, to: number): Promise<void>;
  read(from: number, frames: number, output: StereoBlock): void;
}

/** Cambia velocidad y tono de `source`, alineado: el frame de salida `n` es el de entrada `n * speed`. */
export class StretchReader {
  readonly #pool: StretchPool;
  readonly #instance: StretchInstance;
  readonly #source: LoadableSource;
  readonly #speed: number;
  readonly #semitones: number;
  readonly #input: StereoBlock;
  readonly #output = createStereo(BLOCK);
  #inputBase = 0;
  #produced = 0;
  #available = 0;

  constructor(pool: StretchPool, source: LoadableSource, speed: number, semitones: number) {
    this.#pool = pool;
    this.#instance = pool.acquire();
    this.#source = source;
    this.#speed = speed;
    this.#semitones = semitones;
    this.#input = createStereo(this.#instance.seekFrames);
  }

  /**
   * El próximo frame leído corresponde a la posición `position` de la entrada.
   * Arranca un poco antes y descarta, para que las ventanas ya estén llenas ahí.
   */
  async seek(position: number): Promise<void> {
    const { inputLatency, outputLatency, seekFrames } = this.#instance;
    const warmUp = outputLatency;
    this.#inputBase = Math.round(position - warmUp * this.#speed) + inputLatency;
    this.#produced = 0;
    this.#available = 0;
    await this.#source.load(this.#inputBase - seekFrames, this.#inputBase);
    this.#source.read(this.#inputBase - seekFrames, seekFrames, this.#input);
    this.#instance.setInput(this.#input, seekFrames);
    this.#instance.start(this.#semitones, this.#speed);

    let discard = warmUp + outputLatency;
    await this.prepare(discard);
    while (discard > 0) {
      this.#fill();
      const skipped = Math.min(discard, this.#available);
      this.#available -= skipped;
      discard -= skipped;
    }
  }

  /** Trae la entrada que van a necesitar los próximos `frames`. */
  async prepare(frames: number): Promise<void> {
    const blocks = Math.ceil((frames - this.#available) / BLOCK);
    if (blocks > 0) await this.#source.load(this.#inputAt(this.#produced), this.#inputAt(this.#produced + blocks * BLOCK));
  }

  read(output: StereoBlock, frames: number): void {
    let done = 0;
    while (done < frames) {
      if (this.#available === 0) this.#fill();
      const from = BLOCK - this.#available;
      const count = Math.min(frames - done, this.#available);
      output.left.set(this.#output.left.subarray(from, from + count), done);
      output.right.set(this.#output.right.subarray(from, from + count), done);
      this.#available -= count;
      done += count;
    }
  }

  dispose(): void {
    this.#pool.release(this.#instance);
  }

  #inputAt(produced: number): number {
    return this.#inputBase + Math.round(produced * this.#speed);
  }

  #fill(): void {
    const from = this.#inputAt(this.#produced);
    const frames = this.#inputAt(this.#produced + BLOCK) - from;
    this.#source.read(from, frames, this.#input);
    this.#instance.setInput(this.#input, frames);
    this.#instance.process(frames, BLOCK, this.#output);
    this.#produced += BLOCK;
    this.#available = BLOCK;
  }
}
