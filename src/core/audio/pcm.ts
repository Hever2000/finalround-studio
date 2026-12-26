/** La misma escala en los dos sentidos: un WAV de 16 bits entra y sale sin cambios. */
export const PCM_SCALE = 32768;

export function toInt16(sample: number): number {
  const scaled = Math.round(sample * PCM_SCALE);
  return scaled > 32767 ? 32767 : scaled < -32768 ? -32768 : scaled;
}

export interface StereoBlock {
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
}

export const createStereo = (frames: number): StereoBlock => ({ left: new Float32Array(frames), right: new Float32Array(frames) });

export const dbToGain = (db: number): number => 10 ** (db / 20);
