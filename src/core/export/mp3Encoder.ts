import { createEncoder } from 'wasm-media-encoders';
import { SAMPLE_RATE } from '@/domain/project';
import { createStereo } from '../audio/pcm';
import { PCM_CHANNELS } from '../audio/types';
import type { FileEncoder } from './encoder';
import { mp3FrameBytes, type Mp3Quality } from './format';
import { createInfoFrame } from './mp3InfoFrame';

/** LAME baja un poco el volumen según el bitrate, para no saturar. De eso ya se ocupa el limitador. */
const LAME_SCALE: Record<Mp3Quality, number> = { 128: 0.95, 192: 0.97, 320: 1 };

export async function createMp3Encoder(module: WebAssembly.Module, kbps: Mp3Quality): Promise<FileEncoder> {
  const encoder = await createEncoder('audio/mpeg', module);
  encoder.configure({ sampleRate: SAMPLE_RATE, channels: PCM_CHANNELS, bitrate: kbps });
  const frameBytes = mp3FrameBytes(kbps);
  const gain = 1 / LAME_SCALE[kbps];
  let firstHeader: Uint8Array | null = null;

  /** El codificador devuelve una vista de su memoria, que pisa en la próxima llamada. */
  const keep = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => {
    const copy = new Uint8Array(bytes);
    if (copy.length >= 4) firstHeader ??= copy.subarray(0, 4);
    return copy;
  };

  return {
    headerBytes: frameBytes,
    encode({ left, right }) {
      if (gain === 1) return keep(encoder.encode([left, right]));
      const scaled = createStereo(left.length);
      for (let i = 0; i < left.length; i += 1) {
        scaled.left[i] = left[i]! * gain;
        scaled.right[i] = right[i]! * gain;
      }
      return keep(encoder.encode([scaled.left, scaled.right]));
    },
    finish: () => keep(encoder.finalize()),
    header(frames, audioBytes) {
      if (!firstHeader) throw new Error('El codificador no devolvió audio');
      // Con bitrate constante, los cuadros se cuentan por tamaño: el relleno promedia justo.
      const audioFrames = Math.round((audioBytes * SAMPLE_RATE) / (144_000 * kbps));
      return createInfoFrame({ firstHeader, frameBytes, kbps, audioFrames, audioBytes, inputFrames: frames });
    },
  };
}
