import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createStereo, toInt16, type StereoBlock } from '@/core/audio/pcm';
import { StretchPool } from '@/core/audio/stretch';
import { ProjectRenderer } from '@/core/render';
import { layoutProject } from '@/domain/timeline';
import type { Project } from '@/domain/project';
import { memoryPcmReader } from './memoryPcm';

export const RATE = 44100;

const compile = (path: string) => new WebAssembly.Module(readFileSync(path));
export const stretchModule = compile(join(import.meta.dirname, '../../src/core/audio/vendor/signalsmith-stretch-1.3.2.wasm'));
export const mp3Module = compile(createRequire(import.meta.url).resolve('wasm-media-encoders/wasm/mp3'));

export const sine = (frames: number, frequency: number, amplitude = 0.3, rate = RATE): Float32Array =>
  Float32Array.from({ length: frames }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / rate));

/** Ruido determinista en [-amplitude, amplitude]. */
export function noise(frames: number, amplitude = 0.3, seed = 1): Float32Array {
  let state = seed;
  return Float32Array.from({ length: frames }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return amplitude * (state / 2 ** 31 - 1);
  });
}

export function toPcm(left: Float32Array, right = left): Int16Array {
  const pcm = new Int16Array(left.length * 2);
  for (const [i, sample] of left.entries()) {
    pcm[i * 2] = toInt16(sample);
    pcm[i * 2 + 1] = toInt16(right[i]!);
  }
  return pcm;
}

export function rms(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += samples[i]! ** 2;
  return Math.sqrt(sum / (to - from));
}

export const peakOf = (samples: Float32Array): number => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);

export const maxDifference = (a: Float32Array, b: Float32Array, from = 0, to = a.length): number => {
  let max = 0;
  for (let i = from; i < to; i += 1) max = Math.max(max, Math.abs(a[i]! - b[i]!));
  return max;
};

/** Igualdad bit a bit. `toEqual` tarda segundos con audios enteros. */
export function firstDifference(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  return a.findIndex((sample, i) => sample !== b[i]);
}

/** Amplitud de una frecuencia, con ventana de Hann. */
export function toneAmplitude(samples: Float32Array, frequency: number, from = 0, frames = samples.length - from, rate = RATE): number {
  let real = 0;
  let imaginary = 0;
  for (let i = 0; i < frames; i += 1) {
    const value = samples[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frames - 1)));
    const angle = (2 * Math.PI * frequency * i) / rate;
    real += value * Math.cos(angle);
    imaginary += value * Math.sin(angle);
  }
  return (4 * Math.hypot(real, imaginary)) / frames;
}

/** Goertzel: lo mismo que `toneAmplitude` pero barato, para poder barrer muchas frecuencias. */
function power(windowed: Float64Array, frequency: number, rate: number): number {
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / rate);
  let previous = 0;
  let beforePrevious = 0;
  for (const value of windowed) {
    const current = value + coefficient * previous - beforePrevious;
    beforePrevious = previous;
    previous = current;
  }
  return previous ** 2 + beforePrevious ** 2 - coefficient * previous * beforePrevious;
}

export function dominantFrequency(samples: Float32Array, from = 0, frames = Math.min(32768, samples.length - from), rate = RATE): number {
  const windowed = Float64Array.from({ length: frames }, (_, i) => samples[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frames - 1))));
  let step = rate / frames;
  let best = { frequency: 0, power: 0 };
  const consider = (frequency: number) => {
    const found = power(windowed, frequency, rate);
    if (found > best.power) best = { frequency, power: found };
  };
  for (let frequency = 40; frequency < 2000; frequency += step) consider(frequency);
  for (; step > 0.01; step /= 2) {
    const center = best.frequency;
    consider(center - step / 2);
    consider(center + step / 2);
  }
  return best.frequency;
}

/** Arma el motor sobre canciones en memoria. */
export function rendererOf(project: Project, songs: Record<string, Int16Array>, normalizationDb: Record<string, number> = {}): ProjectRenderer {
  return new ProjectRenderer({
    project,
    sources: Object.entries(songs).map(([id, pcm]) => ({ id, frames: pcm.length / 2 })),
    normalizationDb,
    openPcm: async (id) => memoryPcmReader(songs[id]!),
    stretchPool: new StretchPool(stretchModule),
  });
}

export async function renderAll(renderer: ProjectRenderer, blockFrames = 8192): Promise<StereoBlock> {
  const output = createStereo(renderer.total - renderer.position);
  let done = 0;
  for (let block = await renderer.render(blockFrames); block; block = await renderer.render(blockFrames)) {
    output.left.set(block.left, done);
    output.right.set(block.right, done);
    done += block.left.length;
  }
  if (done !== output.left.length) throw new Error(`Salieron ${done} frames de ${output.left.length}`);
  return output;
}

export async function renderProject(project: Project, songs: Record<string, Int16Array>, normalizationDb?: Record<string, number>): Promise<StereoBlock> {
  const renderer = rendererOf(project, songs, normalizationDb);
  if (renderer.total !== layoutProject(project).total) throw new Error('La duración no coincide con la línea de tiempo');
  return renderAll(renderer);
}
