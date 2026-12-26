import { createId } from '@/domain/id';
import { acquireLock, heldLocks, type ReleaseLock } from '../locks';

const FOLDER = 'exports';

/** Cambia en cada carga: duplicar una pestaña no copia su dueño. */
const TAB = createId();
const lockOf = (tab: string): string => `finalround-studio.exports.${tab}`;
let claim: Promise<ReleaseLock | null> | null = null;

/** Nombre para un archivo nuevo de esta pestaña. Mientras siga abierta, las demás no lo borran. */
export async function claimExportName(extension: string): Promise<string> {
  claim ??= acquireLock(lockOf(TAB), { waitMs: 1000 });
  await claim;
  return `${TAB}.${createId()}.${extension}`;
}

/** Solo existe en workers, y los tipos del DOM no lo incluyen. */
interface SyncAccessHandle {
  write(data: Uint8Array<ArrayBuffer>, options: { at: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

interface WorkerFileHandle extends FileSystemFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
}

async function folder(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(FOLDER, { create: true });
}

export interface ExportWriter {
  write(bytes: Uint8Array<ArrayBuffer>, at: number): void;
  close(): void;
}

/** Solo desde un worker. */
export async function openExportWriter(name: string): Promise<ExportWriter> {
  const file = (await (await folder()).getFileHandle(name, { create: true })) as WorkerFileHandle;
  const handle = await file.createSyncAccessHandle();
  handle.truncate(0);
  return {
    write(bytes, at) {
      // Sin espacio, algunos navegadores escriben menos en vez de avisar.
      if (handle.write(bytes, { at }) < bytes.byteLength) throw new DOMException('Exportación incompleta', 'QuotaExceededError');
    },
    close() {
      handle.flush();
      handle.close();
    },
  };
}

export async function readExport(name: string): Promise<File> {
  return (await (await folder()).getFileHandle(name)).getFile();
}

/**
 * Borra lo que exportó esta pestaña y lo que dejaron las que ya se cerraron. El
 * último archivo entregado deja de poder leerse; los de otras pestañas abiertas, no.
 */
export async function cleanupExports(): Promise<void> {
  const directory = await folder();
  const names: string[] = [];
  for await (const name of directory.keys()) names.push(name);
  // Después de listar: el dueño de un archivo ya tenía su candado al crearlo.
  const held = await heldLocks();
  const isDisposable = (name: string) => {
    const [owner = ''] = name.split('.');
    return owner === TAB || !held.has(lockOf(owner));
  };
  // Uno en uso no se puede borrar: queda para la próxima.
  await Promise.allSettled(names.filter(isDisposable).map((name) => directory.removeEntry(name)));
}
