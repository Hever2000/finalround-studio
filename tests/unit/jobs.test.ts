import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isWorking, jobsStore, startJob } from '@/core/jobs';

class Screen extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';

  show(state: DocumentVisibilityState) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

let screen: Screen;
/** Los bloqueos de pantalla que se dieron. */
let given: { released: boolean; release: () => Promise<void> }[];
const active = () => given.filter(({ released }) => !released).length;
const request = vi.fn<() => Promise<(typeof given)[number]>>();
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  screen = new Screen();
  given = [];
  request.mockReset();
  request.mockImplementation(async () => {
    const lock = { released: false, release: async () => void (lock.released = true) };
    given.push(lock);
    return lock;
  });
  vi.stubGlobal('document', screen);
  vi.stubGlobal('navigator', { wakeLock: { request } });
});

it('cuenta los trabajos de cada tipo, y terminar dos veces el mismo no resta de más', () => {
  const [first, second] = [startJob('import'), startJob('import')];
  const third = startJob('export');
  expect(jobsStore.getState()).toEqual({ import: 2, export: 1 });
  first();
  first();
  third();
  expect(jobsStore.getState()).toEqual({ import: 1, export: 0 });
  expect(isWorking()).toBe(true);
  second();
  expect(isWorking()).toBe(false);
});

describe('la pantalla no se apaga', () => {
  it('mientras quede algún trabajo, con un solo pedido', async () => {
    const [first, second] = [startJob('import'), startJob('export')];
    expect(request).toHaveBeenCalledExactlyOnceWith('screen');
    await settle();
    first();
    await settle();
    expect(active()).toBe(1);
    second();
    await settle();
    expect(active()).toBe(0);
  });

  it('si el trabajo termina antes de que el navegador responda, tampoco queda prendida', async () => {
    startJob('import')();
    await settle();
    expect(given).toHaveLength(1);
    expect(active()).toBe(0);
  });

  it('al volver a la app se pide otra vez, solo si sigue trabajando', async () => {
    const finish = startJob('import');
    await settle();
    // El sistema lo suelta al ocultar la página.
    given[0]!.released = true;
    screen.show('hidden');
    await settle();
    expect(request).toHaveBeenCalledOnce();
    screen.show('visible');
    await settle();
    expect(active()).toBe(1);
    finish();
    await settle();
    screen.show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    expect(active()).toBe(0);
  });

  it('que el navegador no lo tenga o lo niegue no impide trabajar', async () => {
    request.mockRejectedValue(new DOMException('Batería baja', 'NotAllowedError'));
    startJob('import')();
    await settle();
    vi.stubGlobal('navigator', {});
    startJob('export')();
    await settle();
    expect(isWorking()).toBe(false);
  });
});
