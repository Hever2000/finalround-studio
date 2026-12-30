import { createEncoder } from 'wasm-media-encoders';
import { mp3Module, RATE } from './audioSignals';

export type WavEncoding = 'u8' | 's16' | 's24' | 's32' | 'f32' | 'f64';

const ENCODINGS: Record<WavEncoding, { bytes: number; format: number; write: (view: DataView, offset: number, value: number) => void }> = {
  u8: { bytes: 1, format: 1, write: (view, offset, value) => view.setUint8(offset, Math.round(value * 127) + 128) },
  s16: { bytes: 2, format: 1, write: (view, offset, value) => view.setInt16(offset, Math.round(value * 32768), true) },
  s24: {
    bytes: 3,
    format: 1,
    write: (view, offset, value) => {
      const scaled = Math.round(value * 2 ** 23);
      view.setUint16(offset, scaled & 0xffff, true);
      view.setInt8(offset + 2, scaled >> 16);
    },
  },
  s32: { bytes: 4, format: 1, write: (view, offset, value) => view.setInt32(offset, Math.round(value * 2 ** 31), true) },
  f32: { bytes: 4, format: 3, write: (view, offset, value) => view.setFloat32(offset, value, true) },
  f64: { bytes: 8, format: 3, write: (view, offset, value) => view.setFloat64(offset, value, true) },
};

interface WavOptions {
  encoding?: WavEncoding;
  rate?: number;
  extensible?: boolean;
  /** Tamaño que declara el bloque de datos, si no es el real. */
  declaredBytes?: number;
  /** Bloques antes de los datos. */
  extraChunks?: { tag: string; bytes: number }[];
  /** Bytes después de los datos. */
  trailing?: number;
}

export function wavFile(channels: readonly Float32Array[], options: WavOptions = {}): Uint8Array<ArrayBuffer> {
  const { encoding = 's16', rate = RATE, extensible = false, declaredBytes, extraChunks = [], trailing = 0 } = options;
  const { bytes, format, write } = ENCODINGS[encoding];
  const frames = channels[0]!.length;
  const dataBytes = frames * channels.length * bytes;
  const formatBytes = extensible ? 40 : 16;
  const extraBytes = extraChunks.reduce((sum, chunk) => sum + 8 + chunk.bytes + (chunk.bytes % 2), 0);
  const total = 12 + 8 + formatBytes + extraBytes + 8 + dataBytes + trailing;
  const file = new Uint8Array(total);
  const view = new DataView(file.buffer);
  let offset = 0;
  const tag = (text: string) => {
    for (const char of text) view.setUint8(offset++, char.charCodeAt(0));
  };
  const u16 = (value: number) => { view.setUint16(offset, value, true); offset += 2; };
  const u32 = (value: number) => { view.setUint32(offset, value, true); offset += 4; };
  tag('RIFF');
  u32(declaredBytes ?? total - 8);
  tag('WAVEfmt ');
  u32(formatBytes);
  u16(extensible ? 0xfffe : format);
  u16(channels.length);
  u32(rate);
  u32(rate * channels.length * bytes);
  u16(channels.length * bytes);
  u16(bytes * 8);
  if (extensible) {
    u16(22);
    u16(bytes * 8);
    u32(0);
    u16(format);
    offset += 14;
  }
  for (const chunk of extraChunks) {
    tag(chunk.tag);
    u32(chunk.bytes);
    file.fill(0x41, offset, offset + chunk.bytes);
    offset += chunk.bytes + (chunk.bytes % 2);
  }
  tag('data');
  u32(declaredBytes ?? dataBytes);
  for (let i = 0; i < frames; i += 1) {
    for (const channel of channels) {
      write(view, offset, channel[i]!);
      offset += bytes;
    }
  }
  return file;
}

/** El mismo WAV en el formato para archivos de más de 4 GB: el tamaño del audio va en un bloque aparte. */
export function wav64File(wav: Uint8Array, dataBytes: number | bigint, container = 'RF64'): Uint8Array<ArrayBuffer> {
  const sizes = new Uint8Array(36);
  sizes.set(new TextEncoder().encode('ds64'));
  const view = new DataView(sizes.buffer);
  view.setUint32(4, 28, true);
  view.setBigUint64(8, BigInt(wav.length + 28), true);
  view.setBigUint64(16, BigInt(dataBytes), true);
  return concat([new TextEncoder().encode(container), new Uint8Array(4).fill(0xff), wav.subarray(8, 12), sizes, wav.subarray(12)]);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

/** MP3 sin etiqueta de duración, como los que hacen muchos programas. */
export async function mp3File(channels: readonly Float32Array[], { rate = RATE, bitrate = 192 }: { rate?: number; bitrate?: 192 | 320 } = {}): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = await createEncoder('audio/mpeg', mp3Module);
  encoder.configure({ sampleRate: rate, channels: channels.length as 1 | 2, bitrate });
  const parts: Uint8Array[] = [];
  for (let i = 0; i < channels[0]!.length; i += 4096) parts.push(encoder.encode(channels.map((channel) => channel.subarray(i, i + 4096))).slice());
  parts.push(encoder.finalize().slice());
  return concat(parts);
}

export function id3Tag(bytes: number): Uint8Array<ArrayBuffer> {
  const tag = Uint8Array.from({ length: bytes + 10 }, (_, i) => (i * 7919) & 0xff);
  tag.set([0x49, 0x44, 0x33, 3, 0, 0, (bytes >> 21) & 127, (bytes >> 14) & 127, (bytes >> 7) & 127, bytes & 127]);
  return tag;
}

export function randomBytes(length: number, seed = 1): Uint8Array<ArrayBuffer> {
  let state = seed;
  return Uint8Array.from({ length }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 24;
  });
}

/** Etiqueta APEv2, que va al final del archivo. El encabezado es opcional y no cuenta en el tamaño que declara. */
export function apeTag(content: Uint8Array, hasHeader = true): Uint8Array<ArrayBuffer> {
  const edge = (isHeader: boolean) => {
    const bytes = new Uint8Array(32);
    bytes.set(new TextEncoder().encode('APETAGEX'));
    const view = new DataView(bytes.buffer);
    view.setUint32(8, 2000, true);
    view.setUint32(12, content.length + 32, true);
    view.setUint32(16, 1, true);
    view.setUint32(20, ((hasHeader ? 0x80000000 : 0) | (isHeader ? 0x20000000 : 0)) >>> 0, true);
    return bytes;
  };
  return concat([...(hasHeader ? [edge(true)] : []), content, edge(false)]);
}
