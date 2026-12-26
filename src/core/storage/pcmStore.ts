import { PCM_CHANNELS, type PcmReader } from '../audio/types';

const FOLDER = 'pcm';
const EXTENSION = '.s16';
const BYTES_PER_FRAME = PCM_CHANNELS * Int16Array.BYTES_PER_ELEMENT;

/** Solo existe en workers, y los tipos del DOM no lo incluyen. */
interface SyncAccessHandle {
  write(data: Int16Array, options: { at: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

interface WorkerFileHandle extends FileSystemFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
}

export interface PcmWriter {
  /** Agrega muestras Int16 estéreo intercaladas al final. */
  write(samples: Int16Array): void;
  close(): void;
  /** Cierra y borra lo escrito. */
  abort(): Promise<void>;
}

export interface PcmFile {
  sourceId: string;
  lastModified: number;
  bytes: number;
}

async function folder(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(FOLDER, { create: true });
}

const fileName = (sourceId: string): string => `${sourceId}${EXTENSION}`;

/** Solo desde un worker: es la única forma de escribir por partes en todos los navegadores. */
export async function openPcmWriter(sourceId: string): Promise<PcmWriter> {
  const directory = await folder();
  const file = (await directory.getFileHandle(fileName(sourceId), { create: true })) as WorkerFileHandle;
  const handle = await file.createSyncAccessHandle();
  handle.truncate(0);
  let position = 0;
  let isOpen = true;
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    handle.close();
  };
  return {
    write(samples) {
      const written = handle.write(samples, { at: position });
      position += written;
      // Sin espacio, algunos navegadores escriben menos en vez de avisar.
      if (written < samples.byteLength) throw new DOMException('PCM incompleto', 'QuotaExceededError');
    },
    close() {
      if (isOpen) handle.flush();
      close();
    },
    async abort() {
      close();
      await deletePcm(sourceId);
    },
  };
}

/** Funciona en cualquier hilo, y varios a la vez: no toma el archivo en exclusiva. */
export async function openPcmReader(sourceId: string): Promise<PcmReader> {
  const directory = await folder();
  const file = await (await directory.getFileHandle(fileName(sourceId))).getFile();
  const total = Math.floor(file.size / BYTES_PER_FRAME);
  return {
    frames: total,
    async read(startFrame, frames) {
      const from = Math.min(total, Math.max(0, startFrame));
      const to = Math.min(total, Math.max(from, startFrame + frames));
      const stored = new Int16Array(await file.slice(from * BYTES_PER_FRAME, to * BYTES_PER_FRAME).arrayBuffer());
      if (to - from === frames) return stored;
      const samples = new Int16Array(frames * PCM_CHANNELS);
      if (stored.length > 0) samples.set(stored, (from - startFrame) * PCM_CHANNELS);
      return samples;
    },
  };
}

/** El navegador puede borrar el audio sin avisar, y la fila de la canción queda. */
export async function isPcmComplete({ id, frames }: { id: string; frames: number }): Promise<boolean> {
  try {
    return (await openPcmReader(id)).frames >= frames;
  } catch {
    return false;
  }
}

/** Lo que ocupa el audio de una canción de `frames`. */
export const pcmBytes = (frames: number): number => frames * BYTES_PER_FRAME;

/** Borrar lo que no existe no es un error. */
export async function deletePcm(sourceId: string): Promise<void> {
  const directory = await folder();
  try {
    await directory.removeEntry(fileName(sourceId));
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
  }
}

export async function listPcm(): Promise<PcmFile[]> {
  const files: PcmFile[] = [];
  for await (const entry of (await folder()).values()) {
    if (entry.kind !== 'file' || !entry.name.endsWith(EXTENSION)) continue;
    const { lastModified, size } = await entry.getFile();
    files.push({ sourceId: entry.name.slice(0, -EXTENSION.length), lastModified, bytes: size });
  }
  return files;
}
