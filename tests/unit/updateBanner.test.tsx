// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { UpdateBanner } from '@/app/UpdateBanner';
import { startJob } from '@/core/jobs';
import { updateStore } from '@/core/pwa';

afterEach(cleanup);

const button = () => screen.queryByRole('button', { name: 'Actualizar' });

it.each(['import', 'export'] as const)('no deja actualizar en medio de un trabajo (%s), y explica por qué', (kind) => {
  updateStore.setState({ ready: true });
  render(<UpdateBanner />);
  expect(button()).not.toBeNull();
  let finish: (() => void) | undefined;
  act(() => void (finish = startJob(kind)));
  expect(button()).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('cuando termine');
  act(() => finish?.());
  expect(button()).not.toBeNull();
});
