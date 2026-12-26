import type { StereoBlock } from '../audio/pcm';

/** Convierte audio en bytes de un archivo, por partes. */
export interface FileEncoder {
  /** Lo que ocupa el encabezado: el audio empieza después. */
  readonly headerBytes: number;
  encode(block: StereoBlock): Uint8Array<ArrayBuffer>;
  /** Lo que quedaba sin entregar. */
  finish(): Uint8Array<ArrayBuffer>;
  /** Se pide al final, cuando ya se sabe cuánto se escribió. */
  header(frames: number, audioBytes: number): Uint8Array<ArrayBuffer>;
}
