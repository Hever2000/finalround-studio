import { expect, test, type Locator, type Page } from '@playwright/test';
import { wavSong } from './songs';
import { Studio } from './studio';

const TANGO = wavSong('Tango', { seconds: 12, pitch: 220 });
const VALS = wavSong('Vals', { seconds: 12, pitch: 330 });

/** Si un toque en el medio le llega: nada lo tapa ni quedó afuera de la pantalla. */
const isHittable = (target: Locator): Promise<boolean> =>
  target.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });

const transport = (page: Page) =>
  ['Ir al comienzo', 'Retroceder 5 segundos', 'Reproducir', 'Avanzar 5 segundos', /en bucle$/, 'Alejar', 'Ver todo', 'Acercar'].map((name) => page.getByRole('button', { name, exact: true }));

/** Agranda la letra como lo hace el navegador: en la raíz. */
const enlargeText = (page: Page) => page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = '200%')));

for (const [width, height] of [[320, 568], [360, 640], [390, 664], [390, 844]] as const) {
  test(`a ${width}×${height}, los paneles se recorren hasta el final`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const studio = new Studio(page);
    await studio.importFromHome(TANGO, VALS);
    await studio.tapAt(18, 24);
    for (const [tool, last] of [
      ['Velocidad', page.getByRole('switch', { name: 'Aplicar a toda la canción' }).or(page.getByRole('textbox', { name: 'Quiero que dure' })).last()],
      ['Fundidos', page.getByRole('group', { name: 'Valores comunes de baja al terminar' }).getByRole('button').last()],
      ['Recortar', page.getByRole('textbox', { name: 'Silencio antes' })],
      ['Transición', page.getByRole('textbox', { name: /empieza en$/ })],
    ] as const) {
      await studio.tool(tool);
      const box = (await page.getByRole('region', { name: tool }).boundingBox())!;
      expect(box.y + box.height, tool).toBeLessThanOrEqual(height);
      await last.scrollIntoViewIfNeeded();
      expect(await isHittable(last), tool).toBe(true);
      expect(await isHittable(page.getByRole('button', { name: 'Reproducir' })), tool).toBe(true);
      expect((await studio.timeline.boundingBox())!.height, tool).toBeGreaterThan(110);
      await studio.closePanel();
    }
    expect(studio.errors).toEqual([]);
  });
}

for (const [width, height] of [[568, 320], [640, 360], [667, 375], [712, 340], [740, 360], [800, 360], [844, 390]] as const) {
  test(`a ${width}×${height}, un panel abierto no tapa la reproducción`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const studio = new Studio(page);
    await studio.importFromHome(TANGO, VALS);
    const check = async () => {
      for (const button of transport(page)) if (await button.isVisible()) expect(await isHittable(button), String(button)).toBe(true);
    };
    await check();
    await studio.joint(1).click();
    await expect(page.getByRole('region', { name: 'Transición' })).toBeVisible();
    await check();
    for (const button of transport(page).slice(0, 5)) await expect(button).toBeVisible();
    expect((await studio.timeline.boundingBox())!.height).toBeGreaterThan(110);
  });
}

for (const [width, height] of [[390, 844], [390, 664], [844, 390]] as const) {
  test(`con la letra al 200 % a ${width}×${height}, se llega a todo`, async ({ page }) => {
    await enlargeText(page);
    await page.setViewportSize({ width, height });
    const studio = new Studio(page);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Nuevo proyecto' })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await studio.importFromHome(TANGO, VALS);
    expect(await overflow()).toBeLessThanOrEqual(0);
    for (const target of [page.getByRole('button', { name: 'Exportar', exact: true }), ...transport(page), page.getByRole('button', { name: 'Más', exact: true })]) {
      await target.scrollIntoViewIfNeeded();
      expect(await isHittable(target), String(target)).toBe(true);
      const box = (await target.boundingBox())!;
      expect(box.x, String(target)).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, String(target)).toBeLessThanOrEqual(width);
    }
    expect((await studio.timeline.boundingBox())!.height).toBeGreaterThan(110);
    await page.goto('/');
    await expect(page.getByRole('link', { name: /Tango/ })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
}

test('en 320 px, el nombre del proyecto y el estado del guardado se leen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await new Studio(page).importFromHome(TANGO);
  const status = page.getByText('Guardado', { exact: true });
  await expect(status).toBeVisible();
  const title = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
  expect(title.width).toBeGreaterThan(75);
  // El texto entra en su lugar, sin quedar debajo de los botones.
  expect(await status.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  const undo = (await page.getByRole('button', { name: 'Deshacer' }).boundingBox())!;
  expect(title.x + title.width).toBeLessThanOrEqual(undo.x);
});

test('el foco va al panel al abrirlo y vuelve a su botón al cerrarlo', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(TANGO, VALS);
  const focused = () => page.evaluate(() => document.activeElement?.textContent);
  await studio.tool('Velocidad');
  await expect.poll(focused).toBe('Velocidad');
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H2');
  await page.getByRole('button', { name: 'Subir velocidad' }).focus();
  await studio.closePanel();
  await expect.poll(focused).toBe('Velocidad');
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON');

  // También desde «Más», que se cierra antes.
  await page.getByRole('button', { name: 'Más', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Tono' }).click();
  await expect.poll(focused).toBe('Tono');
  await studio.closePanel();
  await expect.poll(focused).toBe('Más');
});

test('en computadora la barra sigue a la vista: el foco no se mueve', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const studio = new Studio(page);
  await studio.importFromHome(TANGO);
  await studio.tool('Velocidad');
  await expect(page.getByRole('region', { name: 'Velocidad' })).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON');
  await page.getByRole('button', { name: 'Subir velocidad' }).click();
  await studio.closePanel();
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Velocidad');
});

test.describe('con el dedo', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('deslizar sobre un control desplaza el panel sin cambiar el valor; de costado lo cambia', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    const studio = new Studio(page);
    await studio.importFromHome(TANGO, VALS);
    await studio.tool('Fundidos');
    const slider = page.getByRole('slider', { name: 'Baja al terminar' });
    const value = () => slider.getAttribute('aria-valuetext');
    const scroller = page.getByRole('region', { name: 'Fundidos' }).locator('.overflow-y-auto');
    const client = await page.context().newCDPSession(page);
    const swipe = async (dx: number, dy: number) => {
      const box = (await slider.boundingBox())!;
      const point = (progress: number) => [{ x: box.x + box.width * 0.4 + dx * progress, y: box.y + box.height / 2 + dy * progress }];
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) });
      for (let step = 1; step <= 10; step += 1) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(step / 10) });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(200);
    };
    expect(await value()).toBe('Sin');
    await swipe(0, -90);
    expect(await scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(40);
    expect(await value()).toBe('Sin');
    await expect(page.getByRole('button', { name: 'Deshacer' })).toBeEnabled();

    await swipe(60, 0);
    expect(await value()).not.toBe('Sin');
    // Otro control no lo pisa.
    await page.getByRole('button', { name: 'Subir sube al empezar' }).click();
    expect(await value()).not.toBe('Sin');
    expect(studio.errors).toEqual([]);
  });
});
