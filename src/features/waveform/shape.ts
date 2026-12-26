import type { Clip, SourceAnalysis } from '@/domain/project';
import { SAMPLE_RATE } from '@/domain/project';

/** Lo más fuerte y lo habitual de una columna, de 0 a 1. */
export interface Level {
  peak: number;
  body: number;
}

const SILENCE: Level = { peak: 0, body: 0 };

const amplitudeAt = (peaks: Int8Array, index: number): number => {
  const low = peaks[index * 2];
  const high = peaks[index * 2 + 1];
  return low === undefined || high === undefined ? 0 : Math.max(Math.abs(low), Math.abs(high)) / 127;
};

/**
 * Nivel del tramo `[from, to)`, en frames de la canción. Si el tramo es más corto
 * que un pico, interpola entre los dos vecinos: de cerca se ve una curva y no escalones.
 */
export function levelBetween({ peaks, peaksPerSecond }: Pick<SourceAnalysis, 'peaks' | 'peaksPerSecond'>, from: number, to: number): Level {
  const count = peaks.length >> 1;
  if (count === 0) return SILENCE;
  const scale = peaksPerSecond / SAMPLE_RATE;
  const first = from * scale;
  const last = to * scale;
  if (last - first < 1) {
    // Cada pico representa el centro de su intervalo.
    const center = Math.min(count - 1, Math.max(0, (first + last) / 2 - 0.5));
    const left = Math.floor(center);
    const mix = center - left;
    const value = amplitudeAt(peaks, left) * (1 - mix) + amplitudeAt(peaks, Math.min(count - 1, left + 1)) * mix;
    return { peak: value, body: value };
  }
  let peak = 0;
  let sum = 0;
  const start = Math.max(0, Math.floor(first));
  const end = Math.min(count, Math.max(start + 1, Math.floor(last)));
  for (let index = start; index < end; index += 1) {
    const value = amplitudeAt(peaks, index);
    if (value > peak) peak = value;
    sum += value;
  }
  return end > start ? { peak, body: sum / (end - start) } : SILENCE;
}

/** Nivel de un clip entre dos puntos de su salida, contados desde su inicio. */
export function clipLevel(clip: Pick<Clip, 'start' | 'end' | 'speed'>, analysis: Pick<SourceAnalysis, 'peaks' | 'peaksPerSecond'>, from: number, to: number): Level {
  const iteration = clip.end - clip.start;
  const offset = (Math.max(0, from) * clip.speed) % iteration;
  const start = clip.start + offset;
  // Una columna que pasa de una vuelta a la otra muestra solo el final de la primera.
  return levelBetween(analysis, start, Math.min(clip.end, start + (to - from) * clip.speed));
}
