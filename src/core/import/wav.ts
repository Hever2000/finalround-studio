import { createStereo, type StereoBlock } from '../audio/pcm';
import { ImportError } from './importError';

const READ_BYTES = 256 * 1024;
const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

type ReadSample = (view: DataView, offset: number) => number;

const PCM_READERS: Record<number, ReadSample> = {
  1: (view, offset) => (view.getUint8(offset) - 128) / 2 ** 7,
  2: (view, offset) => view.getInt16(offset, true) / 2 ** 15,
  3: (view, offset) => (view.getUint16(offset, true) + view.getInt8(offset + 2) * 2 ** 16) / 2 ** 23,
  4: (view, offset) => view.getInt32(offset, true) / 2 ** 31,
};

/** Un valor que no es número arruinaría todo lo que toque el filtro. */
const FLOAT_READERS: Record<number, ReadSample> = {
  4: (view, offset) => view.getFloat32(offset, true) || 0,
  8: (view, offset) => view.getFloat64(offset, true) || 0,
};

export interface WavInfo {
  sampleRate: number;
  channels: number;
  /** Bytes de un frame, con todos los canales. */
  frameBytes: number;
  readSample: ReadSample;
  dataStart: number;
  frames: number;
}

async function readView(file: Blob, from: number, bytes: number): Promise<DataView> {
  return new DataView(await file.slice(from, from + bytes).arrayBuffer());
}

const tagAt = (view: DataView, offset: number): string => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));

export function isWav(header: DataView): boolean {
  return header.byteLength >= 12 && ['RIFF', 'RF64'].includes(tagAt(header, 0)) && tagAt(header, 8) === 'WAVE';
}

function parseFormat(view: DataView): Omit<WavInfo, 'dataStart' | 'frames'> {
  if (view.byteLength < 16) throw new ImportError('corrupt');
  const declared = view.getUint16(0, true);
  // En el formato extendido, el tipo real son los dos primeros bytes del identificador.
  const format = declared === FORMAT_EXTENSIBLE && view.byteLength >= 26 ? view.getUint16(24, true) : declared;
  const channels = view.getUint16(2, true);
  const sampleRate = view.getUint32(4, true);
  const frameBytes = view.getUint16(12, true);
  if (format !== FORMAT_PCM && format !== FORMAT_FLOAT) throw new ImportError('unsupported');
  if (channels === 0 || frameBytes === 0 || sampleRate < 1000 || sampleRate > 768_000) throw new ImportError('corrupt');
  const readSample = (format === FORMAT_PCM ? PCM_READERS : FLOAT_READERS)[frameBytes / channels];
  if (!readSample) throw new ImportError('unsupported');
  return { sampleRate, channels, frameBytes, readSample };
}

export async function parseWav(file: Blob): Promise<WavInfo> {
  let format: ReturnType<typeof parseFormat> | undefined;
  let offset = 12;
  while (offset + 8 <= file.size) {
    const header = await readView(file, offset, 8);
    const tag = tagAt(header, 0);
    const size = header.getUint32(4, true);
    const start = offset + 8;
    if (tag === 'fmt ') {
      format = parseFormat(await readView(file, start, Math.min(size, 40)));
    } else if (tag === 'data') {
      if (!format) throw new ImportError('corrupt');
      // Quien graba en directo no sabe el tamaño y deja 0 o el máximo: vale lo que haya.
      const available = file.size - start;
      const bytes = size === 0 ? available : Math.min(size, available);
      const frames = Math.floor(bytes / format.frameBytes);
      if (frames === 0) throw new ImportError('empty');
      return { ...format, dataStart: start, frames };
    }
    // Los bloques de tamaño impar llevan un byte de relleno.
    offset = start + size + (size % 2);
  }
  throw new ImportError('corrupt');
}

export async function* decodeWav(file: Blob, info: WavInfo): AsyncGenerator<StereoBlock> {
  const { channels, frameBytes, readSample, dataStart, frames } = info;
  const sampleBytes = frameBytes / channels;
  const chunkFrames = Math.max(1, Math.floor(READ_BYTES / frameBytes));
  for (let done = 0; done < frames; ) {
    const count = Math.min(chunkFrames, frames - done);
    const view = await readView(file, dataStart + done * frameBytes, count * frameBytes);
    const block = createStereo(count);
    for (let i = 0; i < count; i += 1) {
      block.left[i] = readSample(view, i * frameBytes);
      // Con más de dos canales se usan los frontales.
      block.right[i] = channels > 1 ? readSample(view, i * frameBytes + sampleBytes) : block.left[i]!;
    }
    done += count;
    yield block;
  }
}
