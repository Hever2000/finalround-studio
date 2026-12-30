import { openPcmWriter, type PcmWriter } from '../storage/pcmStore';
import { estimateStorage, isQuotaError } from '../storage/storage';
import { decodeFile, type DecodedFile, type DecodeOptions } from './decodeFile';
import { ImportError, isReadError, type ImportErrorCode } from './importError';

async function checkSpace(bytes: number): Promise<void> {
  const estimate = await estimateStorage();
  if (estimate && estimate.quotaBytes - estimate.usedBytes < bytes) throw new ImportError('quota');
}

async function openWriter(sourceId: string): Promise<PcmWriter> {
  try {
    return await openPcmWriter(sourceId);
  } catch (cause) {
    throw new ImportError(isQuotaError(cause) ? 'quota' : 'storage-unavailable', { cause });
  }
}

function codeOf(cause: unknown): ImportErrorCode {
  if (isQuotaError(cause)) return 'quota';
  if (isReadError(cause)) return 'unreadable';
  // Del navegador, al escribir, o por falta de memoria. Los del decodificador son de otro tipo.
  return cause instanceof DOMException || cause instanceof RangeError ? 'unknown' : 'corrupt';
}

/** Solo desde un worker. Si algo falla no queda nada escrito. */
export async function importToStorage(file: Blob, sourceId: string, options: Pick<DecodeOptions, 'onProgress' | 'signal'>): Promise<DecodedFile> {
  const writer = await openWriter(sourceId);
  try {
    const decoded = await decodeFile(file, { ...options, onSize: checkSpace, write: (samples) => writer.write(samples) });
    writer.close();
    return decoded;
  } catch (cause) {
    await writer.abort();
    if (cause instanceof ImportError) throw cause;
    throw new ImportError(codeOf(cause), { cause });
  }
}
