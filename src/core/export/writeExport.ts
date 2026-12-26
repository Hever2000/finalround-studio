import type { ProjectRenderer } from '../render';
import type { FileEncoder } from './encoder';
import { ExportError } from './exportError';

const BLOCK_FRAMES = 16384;

export interface WriteExportOptions {
  renderer: ProjectRenderer;
  encoder: FileEncoder;
  write: (bytes: Uint8Array<ArrayBuffer>, at: number) => void;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

/** Deja que lleguen los mensajes pendientes: sin esto, un worker ocupado no se entera de que lo cancelaron. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));
/** Cada cuánto: el navegador hace esperar unos milisegundos cada vez. */
const BREATHE_MS = 100;

export async function writeExport({ renderer, encoder, write, onProgress, signal }: WriteExportOptions): Promise<{ frames: number; bytes: number }> {
  const length = renderer.total;
  if (length === 0) throw new ExportError('empty');

  let bytes = encoder.headerBytes;
  const append = (part: Uint8Array<ArrayBuffer>) => {
    if (part.length > 0) write(part, bytes);
    bytes += part.length;
  };
  renderer.seek(0);
  let lastBreath = -Infinity;
  for (let done = 0; done < length; ) {
    if (performance.now() - lastBreath > BREATHE_MS) {
      await breathe();
      lastBreath = performance.now();
    }
    if (signal?.aborted) throw new ExportError('aborted');
    const block = await renderer.render(Math.min(BLOCK_FRAMES, length - done));
    if (!block) break;
    append(encoder.encode(block));
    done += block.left.length;
    onProgress?.(done / length);
  }
  append(encoder.finish());
  write(encoder.header(length, bytes - encoder.headerBytes), 0);
  return { frames: length, bytes };
}
