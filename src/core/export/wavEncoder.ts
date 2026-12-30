import { SAMPLE_RATE } from '@/domain/project';
import { PCM_CHANNELS } from '../audio/types';
import type { FileEncoder } from './encoder';
import { WAV_HEADER_BYTES, type WavQuality } from './format';

/**
 * Ruido triangular de ±1 LSB, siempre el mismo: al bajar a 16 bits reemplaza la
 * distorsión de los pasajes muy suaves por un soplido inaudible. Lo que ya es de 16
 * bits no lo necesita: una canción sin cambios, y el silencio, salen idénticos.
 */
function createDither(): () => number {
  let state = 1;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return () => next() - next();
}

export function createWavEncoder(bits: WavQuality): FileEncoder {
  const sampleBytes = bits / 8;
  const frameBytes = sampleBytes * PCM_CHANNELS;
  const scale = 2 ** (bits - 1);
  const dither = createDither();

  const quantize = (sample: number): number => {
    const scaled = sample * scale;
    const noise = bits === 16 && !Number.isInteger(scaled) ? dither() : 0;
    return Math.max(-scale, Math.min(scale - 1, Math.round(scaled + noise)));
  };

  return {
    headerBytes: WAV_HEADER_BYTES,
    encode({ left, right }) {
      const bytes = new Uint8Array(left.length * frameBytes);
      const view = new DataView(bytes.buffer);
      let offset = 0;
      for (let i = 0; i < left.length; i += 1) {
        for (const sample of [left[i]!, right[i]!]) {
          const value = quantize(sample);
          view.setInt16(offset, bits === 16 ? value : value & 0xffff, true);
          if (bits === 24) view.setInt8(offset + 2, value >> 16);
          offset += sampleBytes;
        }
      }
      return bytes;
    },
    finish: () => new Uint8Array(),
    header(_frames, audioBytes) {
      const bytes = new Uint8Array(WAV_HEADER_BYTES);
      const view = new DataView(bytes.buffer);
      const tag = (offset: number, text: string) => bytes.set(new TextEncoder().encode(text), offset);
      tag(0, 'RIFF');
      view.setUint32(4, WAV_HEADER_BYTES - 8 + audioBytes, true);
      tag(8, 'WAVEfmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, PCM_CHANNELS, true);
      view.setUint32(24, SAMPLE_RATE, true);
      view.setUint32(28, SAMPLE_RATE * frameBytes, true);
      view.setUint16(32, frameBytes, true);
      view.setUint16(34, bits, true);
      tag(36, 'data');
      view.setUint32(40, audioBytes, true);
      return bytes;
    },
  };
}
