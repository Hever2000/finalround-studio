import { openPcmReader } from '../storage/pcmStore';
import { StretchPool } from './stretch';
import type { PcmReader } from './types';
import stretchUrl from './vendor/signalsmith-stretch-1.3.2.wasm?url';
import { loadWasmModule } from './wasm';

export const loadStretchPool = async (): Promise<StretchPool> => new StretchPool(await loadWasmModule(stretchUrl));

/** Abre cada canción una sola vez. */
export function createPcmLibrary(): (sourceId: string) => Promise<PcmReader> {
  const readers = new Map<string, Promise<PcmReader>>();
  return (sourceId) => {
    let reader = readers.get(sourceId);
    if (!reader) {
      reader = openPcmReader(sourceId);
      readers.set(sourceId, reader);
      reader.catch(() => readers.delete(sourceId));
    }
    return reader;
  };
}
