import { createStore, type StoreApi } from 'zustand/vanilla';
import { importAudioFile, ImportError } from '@/core/import';
import { startJob } from '@/core/jobs';
import { claimImports, requestPersistence } from '@/core/storage';
import { createId } from '@/domain/id';
import type { Source } from '@/domain/project';

export type ImportFailure = ImportError['code'] | 'unknown';

export interface ImportItem {
  id: string;
  fileName: string;
  /** De 0 a 1. */
  progress: number;
  status: 'waiting' | 'running' | 'failed';
  failure?: ImportFailure;
}

interface Job {
  file: File;
  controller: AbortController;
}

/**
 * Importa archivos de a uno: decodificar varios a la vez no entra en la memoria de
 * un teléfono. Uno que falla queda a la vista y no frena a los demás.
 */
export class ImportQueue {
  readonly store: StoreApi<{ items: readonly ImportItem[] }> = createStore(() => ({ items: [] }));
  readonly #jobs = new Map<string, Job>();
  readonly #onSource: (source: Source) => Promise<void>;
  #isRunning = false;

  constructor(onSource: (source: Source) => Promise<void>) {
    this.#onSource = onSource;
  }

  get isBusy(): boolean {
    return this.#jobs.size > 0;
  }

  add(files: readonly File[]): void {
    const items = files.map((file): ImportItem => {
      const id = createId();
      this.#jobs.set(id, { file, controller: new AbortController() });
      return { id, fileName: file.name, progress: 0, status: 'waiting' };
    });
    // Los errores de la tanda anterior ya se leyeron.
    this.store.setState((state) => ({ items: [...state.items.filter(({ status }) => status !== 'failed'), ...items] }));
    void this.#run();
  }

  /** Cancela una importación en curso o descarta un error. */
  dismiss(id: string): void {
    this.#jobs.get(id)?.controller.abort();
    this.#jobs.delete(id);
    this.#remove(id);
  }

  dispose(): void {
    for (const id of this.#jobs.keys()) this.dismiss(id);
  }

  async #run(): Promise<void> {
    if (this.#isRunning) return;
    this.#isRunning = true;
    const finish = startJob('import');
    const release = await claimImports();
    for (let next = this.#next(); next; next = this.#next()) await this.#import(...next);
    release();
    finish();
    this.#isRunning = false;
  }

  #next(): [string, Job] | undefined {
    return this.#jobs.entries().next().value;
  }

  async #import(id: string, { file, controller }: Job): Promise<void> {
    this.#patch(id, { status: 'running' });
    const { signal } = controller;
    try {
      const source = await importAudioFile(file, { signal, onProgress: (progress) => this.#patch(id, { progress }) });
      if (!signal.aborted) {
        void requestPersistence();
        await this.#onSource(source);
      }
      this.#remove(id);
    } catch (error) {
      const failure = error instanceof ImportError ? error.code : 'unknown';
      if (signal.aborted || failure === 'aborted') this.#remove(id);
      else this.#patch(id, { status: 'failed', failure });
    }
    this.#jobs.delete(id);
  }

  #patch(id: string, patch: Partial<ImportItem>): void {
    this.store.setState((state) => ({ items: state.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  }

  #remove(id: string): void {
    this.store.setState((state) => ({ items: state.items.filter((item) => item.id !== id) }));
  }
}
