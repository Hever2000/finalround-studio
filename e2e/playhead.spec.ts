import { expect, test } from '@playwright/test';
import { wavSong } from './songs';
import { Studio } from './studio';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

const SONG = wavSong('Tango', { seconds: 20, pitch: 220 });

test('con el mouse: se agarra en cualquier altura, sigue al puntero y no cambia el proyecto', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const studio = new Studio(page);
  await studio.importFromHome(SONG);
  await studio.tapAt(15, 20);
  await studio.tool('Cortar acá');
  await studio.tapAt(5, 20);
  const box = (await studio.timeline.boundingBox())!;
  const scale = await studio.secondsPerPixel(20);
  const cursor = (x: number, y: number) => page.evaluate(([left, top]) => getComputedStyle(document.elementFromPoint(left!, top!)!).cursor, [x, y]);

  for (const y of [box.y + 20, box.y + box.height * 0.5, box.y + box.height - 10]) {
    const x = await studio.playheadX();
    const before = await studio.position();
    await page.mouse.move(x + 60, y);
    expect(await cursor(x + 60, y)).not.toBe('ew-resize');
    await page.mouse.move(x + 5, y);
    expect(await cursor(x + 5, y)).toBe('ew-resize');
    await page.mouse.down();
    await page.mouse.move(x + 105, y, { steps: 5 });
    // Sin saltar al puntero: conserva los 5 px de diferencia.
    await expect.poll(() => studio.playheadX()).toBeCloseTo(x + 100, 0);
    expect(await studio.position()).toBeCloseTo(before + 100 * scale, 0);
    await page.mouse.up();
    await page.waitForTimeout(150);
    expect(await studio.playheadX()).toBeCloseTo(x + 100, 0);
  }
  // Más allá del final, frena.
  const x = await studio.playheadX();
  await page.mouse.move(x, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + 200, { steps: 5 });
  await page.mouse.up();
  expect(await studio.position()).toBe(20);

  // Nada de eso es un paso: lo último para deshacer sigue siendo el corte.
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(studio.joint(1)).toHaveCount(0);
  expect(studio.errors).toEqual([]);
});

test.describe('con el dedo', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('mientras suena: pausa al arrastrar y sigue desde donde se soltó', async ({ page }) => {
    const studio = new Studio(page);
    await studio.importFromHome(SONG);
    await studio.tapAt(3, 20);
    await page.getByRole('button', { name: 'Reproducir' }).click();
    await expect.poll(() => studio.position()).toBeGreaterThan(3.3);
    const box = (await studio.timeline.boundingBox())!;
    const from = await studio.playheadX();
    await studio.touch([{ from, to: from + 150, y: box.y + box.height * 0.6 }], { hold: true });
    await expect(page.getByRole('button', { name: 'Reproducir' })).toBeVisible();
    const held = await studio.position();
    expect(held).toBeGreaterThan(9);
    await page.waitForTimeout(300);
    expect(await studio.position()).toBe(held);
    await studio.lift();
    await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible();
    // Nunca vuelve para atrás mientras arranca.
    const after: number[] = [];
    await expect.poll(async () => after.push(await studio.position()), { intervals: [50] }).toBeGreaterThan(15);
    expect(Math.min(...after)).toBeGreaterThanOrEqual(held);
    await expect.poll(() => studio.position()).toBeGreaterThan(held + 0.5);
    expect(studio.errors).toEqual([]);
  });

  test('sobre un tirador gana el tirador, y la cabeza siempre se puede agarrar', async ({ page }) => {
    const studio = new Studio(page);
    await studio.importFromHome(SONG);
    await studio.tapAt(10, 20);
    // La línea queda justo en el comienzo del segundo fragmento.
    await studio.tool('Cortar acá');
    const box = (await studio.timeline.boundingBox())!;
    const from = await studio.playheadX();
    const position = await studio.position();
    await studio.dragBlock('Comienzo del bloque', 40);
    await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: silencio');
    expect(await studio.position()).toBe(position);
    await page.getByRole('button', { name: 'Deshacer' }).click();

    await studio.touch([{ from: from + 10, to: from + 70, y: box.y + 18 }]);
    await expect.poll(() => studio.playheadX()).toBeCloseTo(from + 60, 0);
    await expect(studio.joint(1)).toHaveAccessibleName('Transición 1: corte directo');
    // Sigue elegido el mismo fragmento.
    await expect(studio.block('Comienzo del bloque')).toBeVisible();
    expect((await studio.block('Mover el bloque').boundingBox())!.x).toBeGreaterThan(from);
    expect(studio.errors).toEqual([]);
  });

  test('con la pieza acercada, en el borde la vista avanza con el dedo quieto', async ({ page }) => {
    const studio = new Studio(page);
    await studio.importFromHome(SONG);
    await studio.tapAt(6, 20);
    for (let i = 0; i < 2; i += 1) await page.getByRole('button', { name: 'Acercar' }).click();
    const box = (await studio.timeline.boundingBox())!;
    const y = box.y + box.height * 0.6;
    const from = await studio.playheadX();
    const right = box.x + box.width - 6;
    await studio.touch([{ from, to: right, y }], { hold: true });
    const reached = await studio.position();
    await expect.poll(() => studio.position()).toBeGreaterThan(reached + 2);
    expect(await studio.playheadX()).toBeCloseTo(right, 0);
    await studio.lift();
    await page.waitForTimeout(100);
    const dropped = await studio.position();
    await page.waitForTimeout(300);
    expect(await studio.position()).toBe(dropped);

    // Lejos de la línea, el dedo sigue desplazando.
    await studio.touch([{ from: 100, to: 200, y }]);
    await expect.poll(() => studio.playheadX()).toBeGreaterThan(right + 20);
    expect(await studio.position()).toBe(dropped);
    expect(studio.errors).toEqual([]);
  });
});
