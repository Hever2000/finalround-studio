import { expect, test } from '@playwright/test';
import { emptySong } from './songs';

test('en un teléfono con muesca, el aviso de versión nueva no duplica el espacio de arriba ni tapa su botón', async ({ page }) => {
  test.skip(!process.env.E2E_URL, 'Usa los módulos sueltos del servidor de desarrollo.');
  await page.setViewportSize({ width: 390, height: 664 });
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, topMax: 47 } });
  await page.goto('/songs');
  const title = page.getByRole('link', { name: 'Volver' });
  const before = (await title.boundingBox())!.y;
  await page.evaluate(async () => {
    const path = '/src/core/pwa/update.ts';
    const { updateStore } = (await import(path)) as typeof import('../src/core/pwa/update');
    updateStore.setState({ ready: true });
  });
  const button = page.getByRole('button', { name: 'Actualizar' });
  await expect(button).toBeVisible();
  const banner = (await page.getByRole('status').filter({ has: button }).boundingBox())!;
  // La pantalla baja lo que mide el aviso, sin contar otra vez la barra de estado.
  expect((await title.boundingBox())!.y - before).toBeCloseTo(banner.height - 47, 0);
  await button.click({ trial: true });

  // Mientras se importa no se puede actualizar. El final no llega: si no, terminaría antes de poder verlo.
  await page.evaluate(() => {
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener('message', (event: MessageEvent<{ type?: string }>) => {
          if (event.data.type === 'done') event.stopImmediatePropagation();
        });
      }
    };
  });
  await page.getByTestId('file-input').setInputFiles([emptySong('Milonga', 5)]);
  await expect(page.getByText('Vas a poder actualizar cuando termine')).toBeVisible();
  await expect(button).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancelar Milonga.wav' }).click();
  await expect(button).toBeVisible();
});
