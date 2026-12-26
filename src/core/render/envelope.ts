import type { StereoBlock } from '../audio/pcm';
import type { ClipFades } from '@/domain/timeline';
import { crossfadeIn, crossfadeOut, fadeGain } from './curves';

/** Volumen de un clip a lo largo de su duración. Todo en frames de salida. */
export interface Envelope extends ClipFades {
  length: number;
  gain: number;
  /** Desde qué ganancia llega, y en cuántos frames. */
  previousGain: number;
  rampFrames: number;
  /** Lo que tarda en subir o bajar un borde que quedaría cortado de golpe. */
  cutIn: number;
  cutOut: number;
  crossfadeIn: number;
  crossfadeOut: number;
}

function multiply({ left, right }: StereoBlock, offset: number, from: number, to: number, gainAt: (frame: number) => number): void {
  for (let frame = from; frame < to; frame += 1) {
    const i = offset + frame - from;
    const gain = gainAt(frame);
    left[i]! *= gain;
    right[i]! *= gain;
  }
}

type Fades = { length: number } & Partial<ClipFades> & Pick<ClipFades, 'fadeIn' | 'fadeOut'>;

/** Fades de entrada y salida sobre `[from, to)` de un audio de `length` frames, que está en `block` desde `offset`. */
export function applyFades(block: StereoBlock, offset: number, from: number, to: number, fades: Fades): void {
  const { length, fadeIn, fadeOut, fadeInOffset = 0, fadeOutOffset = 0 } = fades;
  multiply(block, offset, from, Math.min(to, fadeIn - fadeInOffset), (frame) => fadeGain((frame + fadeInOffset) / fadeIn));
  const start = Math.max(from, length - fadeOut + fadeOutOffset);
  multiply(block, offset + start - from, start, to, (frame) => fadeGain((length - 1 - frame + fadeOutOffset) / fadeOut));
}

const rising = ({ fadeIn, fadeInOffset }: ClipFades, frame: number): number => (fadeIn > 0 ? fadeGain((frame + fadeInOffset) / fadeIn) : 1);
const falling = ({ fadeOut, fadeOutOffset }: ClipFades, length: number, frame: number): number =>
  fadeOut > 0 ? fadeGain((length - 1 - frame + fadeOutOffset) / fadeOut) : 1;

/** Volumen que dan los fades en un frame del clip. */
export const fadeLevel = (fades: ClipFades, length: number, frame: number): number => rising(fades, frame) * falling(fades, length, frame);

/**
 * Volumen en un borde del clip: `0` o `length`. Cada curva se mira donde vale justo
 * 1 al empezar o terminar: si no, cortar ahí parecería un salto de volumen.
 */
export const edgeLevel = (fades: ClipFades, length: number, edge: number): number => rising(fades, edge) * falling(fades, length, edge - 1);

/** Aplica el volumen al tramo `[from, to)` del clip, que está en `block` desde `offset`. */
export function applyEnvelope(block: StereoBlock, offset: number, from: number, to: number, envelope: Envelope): void {
  const { length, gain, previousGain, rampFrames } = envelope;
  const rampEnd = Math.min(to, rampFrames);
  multiply(block, offset, from, rampEnd, (frame) => previousGain + (gain - previousGain) * fadeGain((frame + 1) / rampFrames));
  // Con ganancia 1 no se toca nada: el audio sale idéntico.
  const steady = Math.max(from, rampEnd);
  if (gain !== 1) multiply(block, offset + steady - from, steady, to, () => gain);

  applyFades(block, offset, from, to, envelope);
  // Aparte: achicar el fade para que entre el del corte haría que cortar cambie el sonido.
  applyFades(block, offset, from, to, { length, fadeIn: envelope.cutIn, fadeOut: envelope.cutOut });

  multiply(block, offset, from, Math.min(to, envelope.crossfadeIn), (frame) => crossfadeIn((frame + 0.5) / envelope.crossfadeIn));
  const outStart = length - envelope.crossfadeOut;
  const start = Math.max(from, outStart);
  multiply(block, offset + start - from, start, to, (frame) => crossfadeOut((frame - outStart + 0.5) / envelope.crossfadeOut));
}
