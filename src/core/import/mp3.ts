import { MPEGDecoder } from 'mpg123-decoder';
import { createStereo, type StereoBlock } from '../audio/pcm';

const READ_BYTES = 256 * 1024;
/** Lo que se entrega por vez: a 128 kbps ya son 4 s de audio. */
const BLOCK_BYTES = 64 * 1024;
/**
 * Menos que un cuadro común. El decodificador da una sola frecuencia por llamada: de
 * a pedazos chicos se sabe dónde cambia. No tarda más que de a pedazos grandes.
 */
const PIECE_BYTES = 256;
/** Un cambio de frecuencia más corto es un cuadro dañado (10 cuadros). */
const RATE_CHANGE_FRAMES = 11_520;
/** Algunos archivos traen mucho relleno antes del primer cuadro. */
const SEARCH_BYTES = 1024 * 1024;
/** Hasta acá alcanza con dos cuadros seguidos. Más lejos, por casualidad, podrían aparecer en cualquier archivo. */
const NEAR_BYTES = 64 * 1024;
const FAR_FRAMES = 4;

const MPEG1_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MPEG1_RATES = [44_100, 48_000, 32_000];

export interface Mp3Info {
  /** Dónde empieza el audio, después de las etiquetas. */
  start: number;
  /** Dónde termina, antes de las etiquetas del final. */
  end: number;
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

const ID3V1_BYTES = 128;
const APE_BYTES = 32;
const LYRICS_MARK = 'LYRICS200';
const LYRICS_SIZE_DIGITS = 6;

/**
 * Tamaño de la etiqueta con la que termina `data`: ID3v1, APEv2 o Lyrics3. Hay que
 * sacarlas: adentro de una imagen, el decodificador cree encontrar cuadros y los hace sonar.
 */
function endTagBytes(data: Uint8Array<ArrayBuffer>): number {
  const textAt = (fromEnd: number, length: number) => String.fromCharCode(...data.subarray(Math.max(0, data.length - fromEnd)).subarray(0, length));
  if (textAt(ID3V1_BYTES, 3) === 'TAG') return ID3V1_BYTES;
  if (data.length >= APE_BYTES && textAt(APE_BYTES, 8) === 'APETAGEX') {
    const footer = new DataView(data.buffer, data.byteOffset + data.length - APE_BYTES);
    const size = footer.getUint32(12, true);
    const hasHeader = footer.getUint32(20, true) >>> 31 === 1;
    return size < APE_BYTES ? 0 : size + (hasHeader ? APE_BYTES : 0);
  }
  if (textAt(LYRICS_MARK.length, LYRICS_MARK.length) === LYRICS_MARK) {
    const size = textAt(LYRICS_MARK.length + LYRICS_SIZE_DIGITS, LYRICS_SIZE_DIGITS);
    return /^\d{6}$/.test(size) ? Number(size) + LYRICS_SIZE_DIGITS + LYRICS_MARK.length : 0;
  }
  return 0;
}

async function findEnd(file: Blob, start: number): Promise<number> {
  let end = file.size;
  while (end > start) {
    const tag = endTagBytes(new Uint8Array(await file.slice(Math.max(start, end - ID3V1_BYTES), end).arrayBuffer()));
    // Un tamaño que no entra es de una etiqueta dañada, o no es una etiqueta.
    if (tag === 0 || end - tag <= start) break;
    end -= tag;
  }
  return end;
}

/** Si en `offset` empiezan `count` cuadros seguidos de la misma frecuencia, o los que haya hasta `end`. */
function startsFrames(data: Uint8Array, offset: number, end: number, count: number): boolean {
  const first = parseFrame(data, offset);
  let position = offset;
  for (let found = 0; found < count; found += 1) {
    // Uno solo puede ser casualidad, salvo que sea todo el archivo.
    if (position >= end) return found > 1 || offset === 0;
    const frame = parseFrame(data, position);
    if (!frame || frame.sampleRate !== first?.sampleRate) return false;
    position += frame.bytes;
  }
  return true;
}

/** `null` si no es un MP3. */
export async function findMp3(file: Blob): Promise<Mp3Info | null> {
  let start = 0;
  for (let tag = -1; tag !== 0; start += tag) tag = tagBytes(new Uint8Array(await file.slice(start, start + 10).arrayBuffer()));
  const end = await findEnd(file, start);
  const data = new Uint8Array(await file.slice(start, Math.min(end, start + SEARCH_BYTES)).arrayBuffer());
  for (let offset = data.indexOf(0xff); offset !== -1; offset = data.indexOf(0xff, offset + 1)) {
    if (!startsFrames(data, offset, end - start, offset < NEAR_BYTES ? 2 : FAR_FRAMES)) continue;
    const { sampleRate, channels } = parseFrame(data, offset)!;
    return { start: start + offset, end, sampleRate, channels };
  }
  return null;
}

export interface Mp3Block extends StereoBlock {
  sampleRate: number;
  /** Bytes del archivo ya leídos. */
  bytesRead: number;
}

interface Run {
  sampleRate: number;
  frames: number;
  parts: StereoBlock[];
}

const createRun = (sampleRate: number): Run => ({ sampleRate, frames: 0, parts: [] });

function append(run: Run, parts: readonly StereoBlock[]): void {
  for (const part of parts) {
    run.parts.push(part);
    run.frames += part.left.length;
  }
}

function join({ parts, frames }: Run): StereoBlock {
  const joined = createStereo(frames);
  let offset = 0;
  for (const { left, right } of parts) {
    joined.left.set(left, offset);
    joined.right.set(right, offset);
    offset += left.length;
  }
  return joined;
}

/** Cada bloque tiene una sola frecuencia, aunque el archivo sean varios pegados. */
export async function* decodeMp3(file: Blob, { start, end, sampleRate }: Mp3Info): AsyncGenerator<Mp3Block> {
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    let run = createRun(sampleRate);
    /** Lo que llegó con otra frecuencia, hasta saber si es un cambio o un cuadro dañado. */
    let doubtful = createRun(sampleRate);
    const settle = () => {
      append(run, doubtful.parts);
      doubtful = createRun(run.sampleRate);
    };
    for (let offset = start; offset < end; offset += READ_BYTES) {
      const data = new Uint8Array(await file.slice(offset, Math.min(end, offset + READ_BYTES)).arrayBuffer());
      for (let from = 0; from < data.length; from += PIECE_BYTES) {
        const decoded = decoder.decode(data.subarray(from, from + PIECE_BYTES));
        const [left, right] = decoded.channelData as Float32Array<ArrayBuffer>[];
        const bytesRead = Math.min(end, offset + from + PIECE_BYTES);
        if (decoded.samplesDecoded > 0 && left && right) {
          if (decoded.sampleRate !== doubtful.sampleRate) settle();
          if (decoded.sampleRate === run.sampleRate) {
            append(run, [{ left, right }]);
          } else {
            doubtful.sampleRate = decoded.sampleRate;
            append(doubtful, [{ left, right }]);
          }
          if (doubtful.frames >= RATE_CHANGE_FRAMES) {
            yield { ...join(run), sampleRate: run.sampleRate, bytesRead };
            run = doubtful;
            doubtful = createRun(run.sampleRate);
          }
        }
        if (bytesRead === end) settle();
        if (run.frames > 0 && (bytesRead === end || (bytesRead - start) % BLOCK_BYTES === 0)) {
          yield { ...join(run), sampleRate: run.sampleRate, bytesRead };
          run = createRun(run.sampleRate);
        }
      }
    }
  } finally {
    decoder.free();
  }
}
