/** Demora que agrega LAME al principio, en frames de audio. */
const ENCODER_DELAY = 576;
const MP3_FRAME_SAMPLES = 1152;
const TOC_ENTRIES = 100;
/** Dónde va la etiqueta en un cuadro MPEG-1 estéreo: después del encabezado y la información lateral. */
const TAG_OFFSET = 4 + 32;

interface InfoFrame {
  /** Los cuatro bytes iniciales de cualquier cuadro del archivo. */
  firstHeader: Uint8Array;
  frameBytes: number;
  kbps: number;
  /** Cuadros con audio, sin contar este. */
  audioFrames: number;
  audioBytes: number;
  /** Frames de audio que se codificaron. */
  inputFrames: number;
}

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

/**
 * Cuadro inicial con la etiqueta Info/LAME. El MP3 agrega silencio en las dos
 * puntas; acá se dice cuánto, y los reproductores lo descartan: la duración queda exacta.
 */
export function createInfoFrame({ firstHeader, frameBytes, kbps, audioFrames, audioBytes, inputFrames }: InfoFrame): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(frameBytes);
  const view = new DataView(frame.buffer);
  const text = (offset: number, value: string) => frame.set(new TextEncoder().encode(value), offset);

  frame.set(firstHeader.subarray(0, 4));
  frame[1]! |= 1; // Sin CRC.
  frame[2]! &= ~2; // Sin byte de relleno.

  let offset = TAG_OFFSET;
  text(offset, 'Info');
  view.setUint32(offset + 4, 0b1111); // Trae cuadros, bytes, índice y calidad.
  view.setUint32(offset + 8, audioFrames);
  view.setUint32(offset + 12, audioBytes + frameBytes);
  offset += 16;
  // Índice para saltar por tiempo: con bitrate constante es una recta.
  for (let i = 0; i < TOC_ENTRIES; i += 1) frame[offset + i] = Math.floor((i * 256) / TOC_ENTRIES);
  offset += TOC_ENTRIES + 4;

  text(offset, 'LAME3.100');
  frame[offset + 9] = 0x01; // Bitrate constante.
  frame[offset + 20] = Math.min(255, kbps);
  const padding = audioFrames * MP3_FRAME_SAMPLES - ENCODER_DELAY - inputFrames;
  if (padding < 0 || padding > 0xfff) throw new Error(`Relleno de MP3 imposible: ${padding}`);
  frame[offset + 21] = ENCODER_DELAY >> 4;
  frame[offset + 22] = ((ENCODER_DELAY & 0xf) << 4) | (padding >> 8);
  frame[offset + 23] = padding & 0xff;
  view.setUint32(offset + 28, audioBytes + frameBytes);
  const crcOffset = offset + 34;
  view.setUint16(crcOffset, crc16(frame.subarray(0, crcOffset)));
  return frame;
}
