import { expect, test, type Page } from '@playwright/test';

// Lo que se ve si la app no llega a abrir. El script principal es uno en desarrollo y otro en el build.
const MAIN = /\/(src\/main\.tsx|assets\/index-[^/]+\.js)(\?.*)?$/;
const failed = (page: Page) => page.getByRole('heading', { name: 'No se pudo abrir Studio' });
const slow = (page: Page) => page.getByRole('heading', { name: 'Studio está tardando en abrir' });
const home = (page: Page) => page.getByRole('heading', { name: '¿Qué vas a preparar?' });

test('si el script principal no se puede descargar, lo explica y deja reintentar', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route(MAIN, (route) => route.abort());
  await page.goto('/');
  await expect(failed(page)).toBeVisible();
  await expect(page.locator('#splash')).toHaveCount(0);
  await page.unroute(MAIN);
  await page.getByRole('button', { name: 'Recargar' }).click();
  await expect(home(page)).toBeVisible();
  await expect(failed(page)).toHaveCount(0);
});

test('un navegador que no entiende el script principal también lo explica', async ({ page }) => {
  await page.route(MAIN, (route) => route.fulfill({ contentType: 'text/javascript', body: 'class { esto no es válido' }));
  await page.goto('/');
  await expect(failed(page)).toBeVisible();
});

test('si tarda no lo da por roto, y cuando la app abre reemplaza el aviso', async ({ page }) => {
  await page.clock.install();
  let deliver: (() => void) | undefined;
  const held = new Promise<void>((resolve) => (deliver = resolve));
  await page.route(MAIN, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#splash')).toBeVisible();
  await page.clock.runFor(25_000);
  await expect(page.locator('#splash')).toBeVisible();
  await page.clock.runFor(6000);
  await expect(slow(page)).toBeVisible();
  deliver?.();
  await expect(home(page)).toBeVisible();
  await expect(slow(page)).toHaveCount(0);
});

test('un error de una extensión no se confunde con uno de la app', async ({ page }) => {
  await page.route(MAIN, () => new Promise(() => {}));
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#splash')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { filename: 'chrome-extension://abc/content.js', message: 'x' })));
  await expect(page.locator('#splash')).toBeVisible();
  await expect(failed(page)).toHaveCount(0);
});

test('el aviso de arranque queda guardado para usarlo sin conexión', async ({ page, context }) => {
  test.skip(Boolean(process.env.E2E_URL), 'El service worker solo existe en el build.');
  await page.goto('/');
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(home(page)).toBeVisible();
  const script = await page.evaluate(async () => (await fetch('/boot-check.js')).text());
  expect(script).toContain('No se pudo abrir Studio');
});
