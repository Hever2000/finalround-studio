import { expect, test } from '@playwright/test';
import { wavSong } from './songs';
import { silencesIn, Studio } from './studio';

// Con las animaciones puestas, como las ve la mayoría.
test.use({ hasTouch: true, isMobile: true, contextOptions: { reducedMotion: 'no-preference' } });

const SONG = wavSong('Tango', { seconds: 20, pitch: 220 });

async function cutAt(studio: Studio, second: number, total: number): Promise<void> {
  await studio.tapAt(second, total);
  await studio.tool('Cortar acá');
}

const undo = (studio: Studio) => studio.page.getByRole('button', { name: 'Deshacer' }).click();

test('cortar y separar: el silencio queda en el archivo y lo que sigue se corre entero', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(SONG);
  await cutAt(studio, 14, 20);
  await expect(page.getByRole('status').filter({ hasText: 'separar los bloques' })).toBeVisible();
  await cutAt(studio, 6, 20);
  await expect(studio.joint(2)).toBeVisible();

  // Queda elegida la parte del medio: con ella se corre también la última.
  const scale = await studio.secondsPerPixel(20);
  await studio.dragBlock('Mover el bloque', 70);
  const opened = 70 * scale;
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: silencio');
  await expect(studio.joint(2)).toHaveAccessibleName('Transición 2: corte directo');

  const { seconds, silences } = await silencesIn(page, await studio.export('WAV'));
  expect(seconds).toBeCloseTo(20 + opened, 1);
  expect(silences).toHaveLength(1);
  expect(silences[0]!.start).toBeCloseTo(6, 0);
  expect(silences[0]!.end - silences[0]!.start).toBeCloseTo(opened, 1);
  await page.getByRole('button', { name: 'Cerrar' }).click();

  // A la izquierda frena en el borde del anterior, sin encimarse.
  await studio.dragBlock('Mover el bloque', -200);
  await expect(studio.total).toHaveText('/ 0:20');
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: corte directo');
  await undo(studio);
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: silencio');
  await undo(studio);
  await expect(studio.total).toHaveText('/ 0:20');
  await expect(studio.joint(2)).toBeVisible();
  expect(studio.errors).toEqual([]);
});

test('recortar el final deja quieto al que sigue, y estirarlo frena en él', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(SONG);
  await cutAt(studio, 10, 20);
  await studio.tapAt(4, 20);
  const scale = await studio.secondsPerPixel(20);
  await studio.dragBlock('Final del bloque', -60);
  await expect(studio.total).toHaveText('/ 0:20');
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: silencio');
  const { seconds, silences } = await silencesIn(page, await studio.export('WAV'));
  expect(seconds).toBeCloseTo(20, 2);
  expect(silences).toHaveLength(1);
  expect(silences[0]!.start).toBeCloseTo(10 - 60 * scale, 0);
  expect(silences[0]!.end).toBeCloseTo(10, 0);
  await page.getByRole('button', { name: 'Cerrar' }).click();

  await studio.dragBlock('Final del bloque', 150);
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: corte directo');
  await expect(studio.total).toHaveText('/ 0:20');
  await undo(studio);
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: silencio');
  await undo(studio);
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: corte directo');
  expect(studio.errors).toEqual([]);
});

test('recortar el comienzo sigue al dedo y no corre la música', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(SONG);
  await cutAt(studio, 10, 20);
  await studio.tapAt(15, 20);
  const scale = await studio.secondsPerPixel(20);
  const [start, end] = [studio.block('Comienzo del bloque'), studio.block('Final del bloque')];
  const [startX, endX] = [(await start.boundingBox())!.x, (await end.boundingBox())!.x];
  await studio.dragBlock('Comienzo del bloque', 50, { hold: true });
  expect((await start.boundingBox())!.x - startX).toBeCloseTo(50, 0);
  await studio.lift();
  await page.waitForTimeout(300);
  expect((await start.boundingBox())!.x - startX).toBeCloseTo(50, 0);
  expect((await end.boundingBox())!.x).toBeCloseTo(endX, 0);
  await expect(studio.total).toHaveText('/ 0:20');

  // El primero también: la pieza pasa a empezar en silencio.
  await studio.tapAt(4, 20);
  await studio.dragBlock('Comienzo del bloque', 40);
  const { seconds, silences } = await silencesIn(page, await studio.export('WAV'));
  expect(seconds).toBeCloseTo(20, 2);
  expect(silences.map((silence) => Math.round(silence.start))).toEqual([0, 10]);
  expect(silences[0]!.end).toBeCloseTo(40 * scale, 0);
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await undo(studio);
  await undo(studio);
  await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: corte directo');
  expect(studio.errors).toEqual([]);
});

test('escuchar un fragmento en bucle, también si se elige otro', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(SONG);
  await cutAt(studio, 16, 20);
  await cutAt(studio, 14, 20);
  await studio.tapAt(15, 20);
  await page.getByRole('button', { name: 'Escuchar este bloque en bucle' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Este bloque en bucle' })).toBeVisible();
  await studio.tapAt(3, 20);
  await expect(page.getByRole('button', { name: 'Otro bloque en bucle' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Reproducir' }).click();
  // El fragmento dura 2 s: en 5 da más de dos vueltas.
  const heard: number[] = [];
  await expect.poll(async () => heard.push(await studio.position()), { timeout: 10_000, intervals: [100] }).toBeGreaterThan(45);
  const playing = heard.filter((second) => second > 4);
  expect(Math.min(...playing)).toBeGreaterThan(13.5);
  expect(Math.max(...playing)).toBeLessThan(16.5);
  expect(playing.some((second, i) => i > 0 && second < playing[i - 1]! - 1)).toBe(true);

  // Si el fragmento desaparece, el bucle se apaga.
  await page.getByRole('button', { name: 'Pausar' }).click();
  await studio.tapAt(15, 20);
  await studio.tool('Eliminar');
  await expect(page.getByRole('button', { name: /en bucle$/ })).toHaveAttribute('aria-pressed', 'false');
  expect(studio.errors).toEqual([]);
});

test('sin arrastrar: silencio desde la transición, desde Recortar y con el teclado', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(SONG);
  await cutAt(studio, 10, 20);
  await studio.joint(1).click();
  await page.getByRole('button', { name: 'Silencio', exact: true }).click();
  await expect(studio.total).toHaveText('/ 0:22');
  await page.getByRole('button', { name: 'Duración del silencio: 1 s después' }).click();
  await expect(studio.total).toHaveText('/ 0:23');
  await studio.closePanel();

  await studio.block('Mover el bloque').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(studio.block('Mover el bloque')).toHaveAttribute('aria-valuetext', 'Silencio de 4 s');
  await expect(studio.total).toHaveText('/ 0:24');

  await studio.tapAt(3, 24);
  await studio.tool('Recortar');
  await page.getByRole('textbox', { name: 'Silencio antes' }).fill('2');
  await page.keyboard.press('Enter');
  await expect(studio.total).toHaveText('/ 0:26');
  await studio.closePanel();

  await studio.tool('Orden');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Silencio de 2 s' })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Transición: silencio de 4 s' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Cortar en un silencio no hace nada y lo explica.
  await studio.tapAt(14.5, 26);
  await studio.tool('Cortar acá');
  await expect(page.getByRole('status').filter({ hasText: 'Acá hay silencio' })).toBeVisible();
  const { silences } = await silencesIn(page, await studio.export('WAV'));
  expect(silences.map(({ start, end }) => Math.round(end - start))).toEqual([2, 4]);
  expect(studio.errors).toEqual([]);
});

test('con el fragmento ocupando la pantalla, un dedo desplaza y dos pellizcan', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(SONG);
  await cutAt(studio, 10, 20);
  const box = (await studio.timeline.boundingBox())!;
  const y = box.y + box.height * 0.6;
  await studio.touch([{ from: 230, to: 120, y }, { from: 300, to: 385, y }]);
  await expect(page.getByRole('button', { name: 'Ver todo' })).toBeEnabled();
  await studio.touch([{ from: 330, to: 60, y }]);
  await page.waitForTimeout(100);
  await expect(studio.block('Mover el bloque')).toBeInViewport();
  await expect(studio.block('Comienzo del bloque')).toHaveCount(0);
  await expect(studio.total).toHaveText('/ 0:20');
  await expect(studio.joint(1)).toHaveCount(0);
  expect(studio.errors).toEqual([]);
});
