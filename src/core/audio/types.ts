/** El PCM se guarda y se procesa siempre en estéreo. */
export const PCM_CHANNELS = 2;

/** Audio decodificado de una canción, a 44100 Hz. */
export interface PcmReader {
  readonly frames: number;
  /** Int16 estéreo intercalado, `frames * 2` muestras. Lo que cae fuera de la canción es silencio. */
  read(startFrame: number, frames: number): Promise<Int16Array>;
}
