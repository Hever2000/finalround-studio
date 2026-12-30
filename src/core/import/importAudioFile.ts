import { createId } from '@/domain/id';
import type { Source, SourceAnalysis } from '@/domain/project';
import { JobError, runJob, type JobControls } from '../audio/workerJob';
import { sourcesRepo } from '../db';
import { deletePcm, isPcmComplete } from '../storage/pcmStore';
import { isQuotaError, isStorageSupported } from '../storage/storage';
import type { DecodedFile } from './decodeFile';
import { fingerprintOf } from './fingerprint';
import type { ImportRequest } from './import.worker';
import { ImportError, isImportErrorCode, isReadError } from './importError';

const withoutExtension = (fileName: string): string => fileName.replace(/\.[^.]+$/, '').trim() || fileName;

function toImportError(cause: unknown): ImportError {
  // Un worker que se cae pudo quedarse sin memoria, o no llegar a cargar: no es culpa del archivo.
  if (cause instanceof JobError) return new ImportError(isImportErrorCode(cause.code) ? cause.code : 'unknown', { cause });
  return cause instanceof ImportError ? cause : new ImportError(isQuotaError(cause) ? 'quota' : 'unknown', { cause });
}

async function importNow(file: File, options: JobControls): Promise<Source> {
  if (options.signal?.aborted) throw new ImportError('aborted');
  if (!(await isStorageSupported())) throw new ImportError('storage-unavailable');
  const fingerprint = await fingerprintOf(file, options.signal).catch((cause: unknown) => {
    if (options.signal?.aborted) throw new ImportError('aborted', { cause });
    throw new ImportError(isReadError(cause) ? 'unreadable' : 'unknown', { cause });
  });
  const known = await sourcesRepo.findByFingerprint(fingerprint).catch((cause: unknown) => {
    throw toImportError(cause);
  });
  // Con el mismo id: si el navegador borró su audio, los proyectos que la usan lo recuperan.
  if (known) return (await isPcmComplete(known)) ? known : restore(known, file, options);

  const id = createId();
  const { analysis, ...details } = await decodeTo(id, file, options);
  try {
    const twin = await sourcesRepo.findUnmarkedTwin(details.frames, analysis);
    if (twin) {
      await deletePcm(id);
      if (!(await isPcmComplete(twin))) await restore(twin, file, options);
      return await sourcesRepo.setFingerprint(twin, fingerprint);
    }
    const source: Source = { id, name: withoutExtension(file.name), fileName: file.name, createdAt: Date.now(), ...details, fingerprint };
    await sourcesRepo.add(source, { sourceId: id, ...analysis });
    return source;
  } catch (error) {
    await deletePcm(id).catch(() => {});
    throw toImportError(error);
  }
}

/** Deja el audio escrito, o nada. */
async function decodeTo(sourceId: string, file: File, options: JobControls): Promise<DecodedFile> {
  try {
    const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
    const decoded = await runJob<ImportRequest, DecodedFile>(worker, { sourceId, file }, options);
    if (options.signal?.aborted) throw new ImportError('aborted');
    return decoded;
  } catch (error) {
    // Lo que no se pueda borrar ahora lo limpia la app al abrir.
    await deletePcm(sourceId).catch(() => {});
    throw toImportError(error);
  }
}

async function restore(source: Source, file: File, options: JobControls): Promise<Source> {
  const { analysis } = await decodeTo(source.id, file, options);
  const restored: SourceAnalysis = { sourceId: source.id, ...analysis };
  await sourcesRepo.restore(source, restored).catch((cause: unknown) => {
    throw toImportError(cause);
  });
  return source;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Importa una canción y la deja guardada en la biblioteca. Un archivo que ya se
 * importó no se guarda dos veces: devuelve la canción que ya estaba. Si se piden varias van de a una: dos
 * decodificaciones a la vez no entran en la memoria de un teléfono.
 */
export function importAudioFile(file: File, options: JobControls = {}): Promise<Source> {
  const result = queue.then(() => importNow(file, options));
  queue = result.catch(() => {});
  return result;
}
