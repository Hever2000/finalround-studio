// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installStore } from '@/core/pwa';
import { InstallHint } from '@/features/home/InstallHint';
import { stubLocalStorage } from '../helpers/fakeBrowser';

let stored: Map<string, string>;

beforeEach(() => {
  stored = stubLocalStorage();
});
afterEach(cleanup);

const card = () => screen.queryByRole('complementary');
const blocked = () => {
  throw new DOMException('Bloqueado', 'SecurityError');
};
const installButton = () => screen.queryByRole('button', { name: 'Instalar' });

it('sin nada para ofrecer no muestra nada', () => {
  installStore.setState({ mode: 'none' });
  render(<InstallHint />);
  expect(card()).toBeNull();
});

it('en iOS explica los pasos, sin botón de instalar', () => {
  installStore.setState({ mode: 'ios' });
  render(<InstallHint />);
  expect(card()?.textContent).toContain('Tocá Compartir');
  expect(installButton()).toBeNull();
});

it('si el navegador lo ofrece hay un botón, sin los pasos de iOS, y se va al usarlo', async () => {
  installStore.setState({ mode: 'prompt' });
  render(<InstallHint />);
  expect(card()?.textContent).not.toContain('Tocá Compartir');
  await userEvent.click(installButton()!);
  expect(card()).toBeNull();
});

it('ocultar el aviso se recuerda', async () => {
  installStore.setState({ mode: 'prompt' });
  const { unmount } = render(<InstallHint />);
  await userEvent.click(screen.getByRole('button', { name: 'Ocultar este aviso' }));
  expect(card()).toBeNull();
  expect(stored.size).toBe(1);
  unmount();
  render(<InstallHint />);
  expect(card()).toBeNull();
});

it('sin localStorage se muestra igual', () => {
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
  installStore.setState({ mode: 'ios' });
  render(<InstallHint />);
  expect(card()).not.toBeNull();
});
