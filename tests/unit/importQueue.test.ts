import { beforeEach, expect, it, vi } from 'vitest';
import { importAudioFile, ImportError } from '@/core/import';
import { isWorking } from '@/core/jobs';
import { heldLocks } from '@/core/locks';
import type { Source } from '@/domain/project';
import { ImportQueue } from '@/features/import/ImportQueue';
import { sourceOf } from '../helpers/editor';
import { stubLocks } from '../helpers/fakeBrowser';

vi.mock('@/core/import', async (original) => ({ ...(await original<typeof import('@/core/import')>()), importAudioFile: vi.fn<typeof importAudioFile>() }));

const importer = vi.mocked(importAudioFile);
const file = (name: string) => new File(['x'], name);
const settled = (queue: ImportQueue) => vi.waitFor(() => expect(queue.isBusy).toBe(false));

beforeEach(() => {
  importer.mockReset();
  importer.mockImplementation(async (input) => sourceOf(input.name, 100));
});

it('un archivo que falla queda a la vista y los demás siguen, en orden', async () => {
  importer.mockImplementation(async (input) => {
    if (input.name === 'mal.mp3') throw new ImportError('corrupt');
    return sourceOf(input.name, 100);
  });
  const added: string[] = [];
  const queue = new ImportQueue(async (source: Source) => void added.push(source.id));
  queue.add([file('a.mp3'), file('mal.mp3'), file('b.wav')]);
  await settled(queue);
  expect(added).toEqual(['a.mp3', 'b.wav']);
  expect(queue.store.getState().items).toMatchObject([{ fileName: 'mal.mp3', status: 'failed', failure: 'corrupt' }]);
});

it('muestra el avance que informa el importador', async () => {
  let report: ((progress: number) => void) | undefined;
  let finish: (() => void) | undefined;
  importer.mockImplementation((input, options) => {
    report = options?.onProgress;
    return new Promise((resolve) => (finish = () => resolve(sourceOf(input.name, 100))));
  });
  const queue = new ImportQueue(async () => {});
  queue.add([file('a.mp3'), file('b.mp3')]);
  await vi.waitFor(() => expect(report).toBeDefined());
  report?.(0.4);
  expect(queue.store.getState().items).toMatchObject([{ status: 'running', progress: 0.4 }, { status: 'waiting', progress: 0 }]);
  finish?.();
  await vi.waitFor(() => expect(queue.store.getState().items).toHaveLength(1));
  finish?.();
  await settled(queue);
});

it('cancelar corta la que está en curso y sigue con la próxima', async () => {
  importer.mockImplementationOnce((_, options) => new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new ImportError('aborted')))));
  const added: string[] = [];
  const queue = new ImportQueue(async (source) => void added.push(source.id));
  queue.add([file('a.mp3'), file('b.mp3')]);
  await vi.waitFor(() => expect(importer).toHaveBeenCalledOnce());
  queue.dismiss(queue.store.getState().items[0]!.id);
  await settled(queue);
  expect(added).toEqual(['b.mp3']);
  expect(queue.store.getState().items).toEqual([]);
});

it('mientras importa, la app sabe que está trabajando y las otras pestañas también', async () => {
  stubLocks();
  const during: unknown[] = [];
  importer.mockImplementation(async (input) => {
    during.push([isWorking(), (await heldLocks()).size]);
    if (input.name === 'mal.mp3') throw new ImportError('corrupt');
    return sourceOf(input.name, 100);
  });
  const queue = new ImportQueue(async () => {});
  queue.add([file('mal.mp3'), file('a.mp3')]);
  await vi.waitFor(() => expect(isWorking()).toBe(false));
  expect(during).toEqual([[true, 1], [true, 1]]);
  await vi.waitFor(async () => expect((await heldLocks()).size).toBe(0));
});
