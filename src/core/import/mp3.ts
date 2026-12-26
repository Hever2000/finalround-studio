import { MPEGDecoder } from 'mpg123-decoder';
import type { StereoBlock } from '../audio/pcm';

const READ_BYTES = 256 * 1024;
/** Lo que se decodifica por vez: a 128 kbps ya son 4 s de audio. */
const DECODE_BYTES = 64 * 1024;
const SEARCH_BYTES = 64 * 1024;

const MPEG1_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MPEG1_RATES = [44_100, 48_000, 32_000];

export interface Mp3Info {
  /** Dónde empieza el audio, después de las etiquetas. */
  start: number;
  sampleRate: number;
  channels: number;
}

interface FrameHeader {
  bytes: number;
  sampleRate: number;
  channels: number;
}

function parseFrame(data: Uint8Array, offset: number): FrameHeader | null {
  const [sync, version, rates, mode] = data.subarray(offset, offset + 4);
  if (sync !== 0xff || version === undefined || rates === undefined || mode === undefined || (version & 0xe0) !== 0xe0) return null;
  const mpeg = (version >> 3) & 3;
  const isLayer3 = ((version >> 1) & 3) === 1;
  const kbps = (mpeg === 3 ? MPEG1_KBPS : MPEG2_KBPS)[rates >> 4];
  const baseRate = MPEG1_RATES[(rates >> 2) & 3];
  if (mpeg === 1 || !isLayer3 || !kbps || !baseRate) return null;
  const sampleRate = baseRate / (mpeg === 3 ? 1 : mpeg === 2 ? 2 : 4);
  const bytes = Math.floor(((mpeg === 3 ? 144 : 72) * kbps * 1000) / sampleRate) + ((rates >> 1) & 1);
  return { bytes, sampleRate, channels: mode >> 6 === 3 ? 1 : 2 };
}

/** Tamaño de la etiqueta ID3v2 inicial, que puede traer una imagen de varios MB. */
function tagBytes(data: Uint8Array): number {
  if (data.length < 10 || String.fromCharCode(...data.subarray(0, 3)) !== 'ID3') return 0;
  const size = data.subarray(6, 10).reduce((total, byte) => total * 128 + (byte & 0x7f), 0);
  const hasFooter = (data[5]! & 0x10) !== 0;
  return 10 + size + (hasFooter ? 10 : 0);
}

/** `null` si no es un MP3. Pide dos cuadros seguidos: uno solo puede ser casualidad. */
export async function findMp3(file: Blob): Promise<Mp3Info | null> {
  let start = 0;
  for (let tag = -1; tag !== 0; start += tag) tag = tagBytes(new Uint8Array(await file.slice(start, start + 10).arrayBuffer()));
  const data = new Uint8Array(await file.slice(start, start + SEARCH_BYTES).arrayBuffer());
  for (let offset = 0; offset + 4 <= data.length; offset += 1) {
    const frame = parseFrame(data, offset);
    if (!frame) continue;
    const next = offset + frame.bytes;
    if (start + next >= file.size || parseFrame(data, next)) return { start: start + offset, sampleRate: frame.sampleRate, channels: frame.channels };
  }
  return null;
}

export interface Mp3Block extends StereoBlock {
  sampleRate: number;
  /** Bytes del archivo ya leídos. */
  bytesRead: number;
}

export async function* decodeMp3(file: Blob, { start }: Mp3Info): AsyncGenerator<Mp3Block> {
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    for (let offset = start; offset < file.size; offset += READ_BYTES) {
      const data = new Uint8Array(await file.slice(offset, offset + READ_BYTES).arrayBuffer());
      for (let from = 0; from < data.length; from += DECODE_BYTES) {
        const { channelData, samplesDecoded, sampleRate } = decoder.decode(data.subarray(from, from + DECODE_BYTES));
        const [left, right] = channelData as Float32Array<ArrayBuffer>[];
        if (samplesDecoded === 0 || !left || !right) continue;
        yield { left, right, sampleRate, bytesRead: Math.min(file.size, offset + from + DECODE_BYTES) };
      }
    }
  } finally {
    decoder.free();
  }
}
