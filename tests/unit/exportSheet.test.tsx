// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exportProject, type ExportResult } from '@/core/export';
import { jobsStore } from '@/core/jobs';
import { ExportSheet } from '@/features/export';
import { clipOf, projectOf } from '../helpers/projects';

vi.mock('@/core/export', async (original) => ({ ...(await original<typeof import('@/core/export')>()), exportProject: vi.fn<typeof exportProject>() }));

const exporter = vi.mocked(exportProject);
const project = { ...projectOf(clipOf('a', 44_100), clipOf('b', 88_200)), name: 'Gala' };
const result: ExportResult = { file: new File(['x'], 'Gala.mp3'), frames: 132_300, bytes: 1 };
const exports = () => jobsStore.getState().export;
const openSheet = (clipId: string | null = null) => render(<ExportSheet project={project} sources={[]} analyses={[]} clipId={clipId} onClose={() => {}} />);
const pressEscape = () => fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
const tapBackdrop = () => {
  const dialog = screen.getByRole('dialog');
  fireEvent.pointerDown(dialog);
  fireEvent.click(dialog);
};
const create = () => userEvent.click(screen.getByRole('button', { name: 'Crear archivo' }));

function showModal(this: HTMLDialogElement) {
  this.open = true;
}

beforeEach(() => {
  // jsdom no abre diálogos ni conoce las preferencias del sistema.
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = vi.fn<() => void>();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  exporter.mockReset();
});
afterEach(cleanup);

it('un bloque solo propone otro nombre que la pieza entera, y no pisa el que se escribió', async () => {
  openSheet('b');
  const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Nombre del archivo' });
  expect(name.value).toBe('Gala');
  await userEvent.click(screen.getByRole('button', { name: 'Solo este bloque' }));
  expect(name.value).toBe('Gala (bloque 2)');
  await userEvent.clear(name);
  await userEvent.type(name, 'Final');
  await userEvent.click(screen.getByRole('button', { name: 'Toda la pieza' }));
  expect(name.value).toBe('Final');
});

it('desplazar la página con el dedo sobre el reproductor no mueve el audio', async () => {
  exporter.mockResolvedValue(result);
  openSheet();
  await create();
  const slider = await screen.findByRole<HTMLInputElement>('slider');
  const audio = document.querySelector('audio')!;
  const slideTo = (value: string) => {
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value } });
  };
  slideTo('1');
  fireEvent.pointerUp(slider);
  expect(audio.currentTime).toBe(1);
  slideTo('2.5');
  fireEvent.change(slider, { target: { value: '2.8' } });
  expect(audio.currentTime).toBe(2.8);
  fireEvent.pointerCancel(slider);
  expect(audio.currentTime).toBe(1);
  expect(slider.value).toBe('1');
  // Si no llegó a moverlo, lo que está sonando sigue de largo.
  fireEvent.pointerDown(slider);
  audio.currentTime = 1.2;
  fireEvent.pointerCancel(slider);
  expect(audio.currentTime).toBe(1.2);
});

it('la app sabe que está exportando hasta que termina, falla, se cancela o se cierra', async () => {
  let finish: ((value: ExportResult) => void) | undefined;
  exporter.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  const { unmount } = openSheet();
  await create();
  expect(exports()).toBe(1);
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(exports()).toBe(0);

  await create();
  finish!(result);
  await screen.findByRole('heading', { name: 'Tu archivo está listo' });
  expect(exports()).toBe(0);

  await userEvent.click(screen.getByRole('button', { name: 'Exportar de nuevo' }));
  exporter.mockRejectedValueOnce(new Error('disco'));
  await create();
  await screen.findByRole('alert');
  expect(exports()).toBe(0);

  await userEvent.click(screen.getByRole('button', { name: 'Intentar de nuevo' }));
  expect(exports()).toBe(1);
  unmount();
  expect(exports()).toBe(0);
});

it('Escape o el Atrás de Android no cancelan la exportación; el archivo listo sí se cierra', async () => {
  let finish: ((value: ExportResult) => void) | undefined;
  exporter.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  const onClose = vi.fn<() => void>();
  render(<ExportSheet project={project} sources={[]} analyses={[]} clipId={null} onClose={onClose} />);
  await create();
  pressEscape();
  expect(exports()).toBe(1);
  expect(screen.getByRole('heading', { name: 'Creando el archivo' })).toBeTruthy();
  finish!(result);
  await screen.findByRole('heading', { name: 'Tu archivo está listo' });
  pressEscape();
  expect(onClose).toHaveBeenCalledOnce();
});

it('tocar el fondo no cancela la exportación ni descarta el archivo listo', async () => {
  let finish: ((value: ExportResult) => void) | undefined;
  exporter.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  openSheet();
  await create();
  tapBackdrop();
  expect(screen.getByRole('heading', { name: 'Creando el archivo' })).toBeTruthy();
  finish!(result);
  await screen.findByRole('heading', { name: 'Tu archivo está listo' });
  tapBackdrop();
  expect(screen.getByRole('heading', { name: 'Tu archivo está listo' })).toBeTruthy();
});

it('si no se puede compartir, lo dice en el mismo panel y sugiere descargar', async () => {
  const share = vi.fn<() => Promise<void>>().mockRejectedValue(new DOMException('Muy grande', 'NotAllowedError'));
  Object.assign(navigator, { share, canShare: () => true });
  exporter.mockResolvedValue(result);
  openSheet();
  await create();
  const button = await screen.findByRole('button', { name: 'Compartir' });
  await userEvent.click(button);
  await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('No se pudo compartir'));
  expect(screen.getByRole('alert').textContent).toContain('Descargar');
  // Cancelar el menú del sistema no es un error.
  share.mockRejectedValue(new DOMException('Cancelado', 'AbortError'));
  await userEvent.click(button);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  Object.assign(navigator, { share: undefined, canShare: undefined });
});
