import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startJob } from '@/core/jobs';
import { applyUpdate, beforeReload, installStore, listenForInstall, promptInstall } from '@/core/pwa';

const reload = vi.fn<() => void>();

beforeEach(() => {
  reload.mockReset();
  vi.stubGlobal('window', { location: { reload } });
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => undefined } });
});

it('actualizar espera a que se guarde lo pendiente antes de recargar', async () => {
  let finish: (() => void) | undefined;
  const cancel = beforeReload(() => new Promise<void>((resolve) => (finish = resolve)));
  const update = applyUpdate();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(reload).not.toHaveBeenCalled();
  finish?.();
  await update;
  expect(reload).toHaveBeenCalledOnce();
  cancel();
});

it('un guardado que falla o se traba no impide actualizar', async () => {
  vi.useFakeTimers();
  const cancels = [beforeReload(() => Promise.reject(new Error('disco'))), beforeReload(() => new Promise(() => {}))];
  const update = applyUpdate();
  await vi.advanceTimersByTimeAsync(5000);
  await update;
  expect(reload).toHaveBeenCalledOnce();
  for (const cancel of cancels) cancel();
  vi.useRealTimers();
});

it('no recarga si mientras se guardaba empezó una importación', async () => {
  let finish: (() => void) | undefined;
  const cancel = beforeReload(async () => void (finish = startJob('import')));
  await applyUpdate();
  expect(reload).not.toHaveBeenCalled();
  finish?.();
  cancel();
  await applyUpdate();
  expect(reload).toHaveBeenCalledOnce();
});

const mode = () => installStore.getState().mode;

function open({ isInstalled = false, ...device }: { isInstalled?: boolean; standalone?: boolean; maxTouchPoints?: number } = {}): EventTarget {
  const page = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: isInstalled }) });
  vi.stubGlobal('window', page);
  vi.stubGlobal('navigator', { maxTouchPoints: 0, ...device });
  listenForInstall();
  return page;
}

function offer(page: EventTarget) {
  const prompt = vi.fn<() => Promise<void>>().mockResolvedValue();
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
  page.dispatchEvent(event);
  return { event, prompt };
}

describe('instalar la app', () => {
  it('usa el diálogo del navegador una sola vez, y vuelve a ofrecerlo si el navegador avisa de nuevo', async () => {
    const page = open({ maxTouchPoints: 5 });
    expect(mode()).toBe('none');
    const { event, prompt } = offer(page);
    expect(event.defaultPrevented).toBe(true);
    expect(mode()).toBe('prompt');
    await promptInstall();
    await promptInstall();
    expect(prompt).toHaveBeenCalledOnce();
    expect(mode()).toBe('none');

    // Chrome puede avisar otra vez después de que la persona cancela.
    offer(page);
    expect(mode()).toBe('prompt');
  });

  it('deja de ofrecerlo si se instala desde el menú del navegador', async () => {
    const page = open();
    const { prompt } = offer(page);
    page.dispatchEvent(new Event('appinstalled'));
    expect(mode()).toBe('none');
    await promptInstall();
    expect(prompt).not.toHaveBeenCalled();
  });

  it('en iOS se instala a mano', () => {
    open({ standalone: false, maxTouchPoints: 5 });
    expect(mode()).toBe('ios');
  });

  it('en una Mac con Safari no hay nada que explicar', () => {
    open({ standalone: false });
    expect(mode()).toBe('none');
  });

  it('ya instalada no ofrece nada', () => {
    open({ isInstalled: true, standalone: true, maxTouchPoints: 5 });
    expect(mode()).toBe('none');
    offer(open({ isInstalled: true }));
    expect(mode()).toBe('none');
  });
});
