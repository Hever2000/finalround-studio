import { PCM_CHANNELS, type PcmReader } from '@/core/audio/types';

/** `PcmReader` sobre muestras en memoria (Int16 estéreo intercalado). */
export function memoryPcmReader(samples: Int16Array): PcmReader {
  const total = samples.length / PCM_CHANNELS;
  return {
    frames: total,
    async read(startFrame, frames) {
      const out = new Int16Array(frames * PCM_CHANNELS);
      const from = Math.min(total, Math.max(0, startFrame));
      const to = Math.min(total, Math.max(from, startFrame + frames));
      if (to > from) out.set(samples.subarray(from * PCM_CHANNELS, to * PCM_CHANNELS), (from - startFrame) * PCM_CHANNELS);
      return out;
    },
  };
}
