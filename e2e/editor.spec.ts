import { expect, test } from '@playwright/test';
import { mp3Song, wavSong } from './songs';
import { listen, Studio } from './studio';

const A3 = 220;
const E4 = 330;
/** A3 tres semitonos más arriba. */
const C4 = A3 * 2 ** (3 / 12);

test('importar, cortar, eliminar, deshacer y seguir después de recargar', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 20, pitch: A3 }));
  await expect(studio.total).toHaveText('/ 0:20');
  await expect(page.getByRole('button', { name: /^Tango\. Tocá/ })).toBeVisible();

  await studio.tapAt(8, 20);
  await studio.tool('Cortar acá');
  await expect(studio.joint(1)).toBeVisible();
  await studio.tapAt(3, 20);
  await studio.tool('Eliminar');
  await expect(studio.total).toHaveText(/0:1[12]/);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(studio.total).toHaveText('/ 0:20');
  await page.getByRole('button', { name: 'Rehacer' }).click();
  await expect(page.getByText('Guardado', { exact: true })).toBeVisible();

  await page.reload();
  await expect(studio.total).toHaveText(/0:1[12]/);
  await expect(studio.joint(1)).toHaveCount(0);
  const sound = await listen(page, await studio.export('WAV'), [A3, E4]);
  expect(sound.seconds).toBeGreaterThan(11.5);
  expect(sound.seconds).toBeLessThan(12.5);
  expect(studio.errors).toEqual([]);
});

test('combinar dos canciones con fundido cruzado y cambiar el orden', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 10, pitch: A3 }), await mp3Song('Vals', { seconds: 8, pitch: E4 }));
  await expect(studio.total).toHaveText('/ 0:18');

  await studio.joint(1).click();
  await page.getByRole('button', { name: 'Fundido cruzado' }).click();
  await expect(studio.total).toHaveText('/ 0:16');
  await page.getByRole('slider', { name: 'Duración' }).fill('4');
  await expect(studio.total).toHaveText('/ 0:14');
  await studio.closePanel();
  const mixed = await listen(page, await studio.export('MP3'), [A3, E4]);
  expect(mixed.seconds).toBeCloseTo(14, 1);
  expect([mixed.notes[4], mixed.notes[11]]).toEqual([A3, E4]);
  await page.getByRole('button', { name: 'Cerrar' }).click();

  await studio.tool('Orden');
  const handle = page.getByRole('button', { name: 'Mover Vals' });
  await handle.focus();
  // Lo que oye un lector de pantalla.
  const heard = (text: string) => expect(page.getByText(text, { exact: true })).toBeAttached();
  await page.keyboard.press('Space');
  await heard('Vals, posición 2 de 2.');
  // dnd-kit recién escucha las flechas en un `setTimeout`: uno pedido después corre después. Una persona nunca llega antes.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
  await page.keyboard.press('ArrowUp');
  await heard('Vals, posición 1 de 2.');
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog').getByRole('listitem').first()).toContainText('Vals');
  await page.keyboard.press('Escape');

  // El Vals quedó primero, donde su transición no cuenta: vuelven a sonar una tras otra.
  await expect(studio.total).toHaveText('/ 0:18');
  const sound = await listen(page, await studio.export('MP3'), [A3, E4]);
  expect(sound.seconds).toBeCloseTo(18, 1);
  expect(sound.notes[3]).toBe(E4);
  expect(sound.notes[13]).toBe(A3);
  expect(studio.errors).toEqual([]);
});

test('la velocidad cambia la duración y no el tono; los semitonos cambian el tono y no la duración', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 12, pitch: A3 }));
  await studio.tool('Velocidad');
  await page.getByRole('button', { name: '0,75×', exact: true }).click();
  await expect(studio.total).toHaveText('/ 0:16');
  await studio.closePanel();
  const slower = await listen(page, await studio.export('WAV'), [A3, C4, A3 * 0.75]);
  expect(slower.seconds).toBeCloseTo(16, 2);
  expect(slower.notes[8]).toBe(A3);
  await page.getByRole('button', { name: 'Cerrar' }).click();

  await studio.tool('Tono');
  for (let i = 0; i < 3; i += 1) await page.getByRole('button', { name: 'Subir semitonos' }).click();
  await studio.closePanel();
  const higher = await listen(page, await studio.export('WAV'), [A3, C4, E4]);
  expect(higher.seconds).toBeCloseTo(16, 2);
  expect(higher.notes[8]).toBe(C4);
  expect(studio.errors).toEqual([]);
});

test('exportar solo un fragmento, y quedarse con él', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 10, pitch: A3 }), wavSong('Vals', { seconds: 8, pitch: E4 }));
  await studio.joint(1).click();
  await page.getByRole('button', { name: 'Fundido cruzado' }).click();
  await expect(studio.total).toHaveText('/ 0:16');
  await studio.closePanel();

  await studio.tapAt(13, 16);
  await page.getByRole('button', { name: 'Exportar', exact: true }).click();
  await expect(page.getByText(/^Dura 0:16/)).toBeVisible();
  await page.getByRole('button', { name: 'Solo este bloque' }).click();
  await expect(page.getByText(/^Dura 0:08/)).toBeVisible();
  const part = await listen(page, await studio.finishExport('WAV'), [A3, E4]);
  expect(part.seconds).toBeCloseTo(8, 2);
  // Ni en la transición se oye la otra canción, ni entra de a poco.
  expect(new Set(part.notes)).toEqual(new Set([E4]));
  // La introducción de estas canciones suena a 0,3 y la estrofa a 0,75.
  expect(part.levels[0]! / part.levels[1]!).toBeCloseTo(0.3 / 0.75, 2);
  await page.getByRole('button', { name: 'Cerrar' }).click();

  await studio.tool('Quedarme con este bloque');
  await expect(studio.total).toHaveText('/ 0:08');
  await expect(studio.joint(1)).toHaveCount(0);
  await page.getByRole('button', { name: 'Más', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Duplicar' }).last()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Quedarme con este bloque' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(studio.total).toHaveText('/ 0:16');
  expect(studio.errors).toEqual([]);
});

test('silenciar un fragmento y bajar el final se oyen en el archivo', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 20, pitch: A3 }));
  await studio.tapAt(6, 20);
  await studio.tool('Cortar acá');
  await studio.tapAt(3, 20);
  await studio.tool('Silenciar');
  await studio.tool('Soltar');
  await studio.tool('Inicio y final');
  await page.getByRole('group', { name: 'Valores comunes de baja al terminar' }).getByRole('button', { name: '5 s' }).click();
  await studio.closePanel();
  const { seconds, levels } = await listen(page, await studio.export('WAV'), [A3]);
  expect(seconds).toBeCloseTo(20, 2);
  expect(levels[2]).toBeLessThan(0.001);
  expect(levels[8]).toBeGreaterThan(0.05);
  expect(levels[19]).toBeLessThan(levels[14]! * 0.25);
  expect(studio.errors).toEqual([]);
});

test('práctica: empezar un proyecto vacío, repetir un pasaje más lento y escucharlo', async ({ page }) => {
  const studio = new Studio(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
  await expect(page.getByRole('heading', { name: 'Agregá tus canciones' })).toBeVisible();
  await page.getByTestId('file-input').setInputFiles(wavSong('Jive', { seconds: 10, pitch: E4, tempo: 170 }));
  await expect(studio.timeline).toBeVisible({ timeout: 30_000 });

  await studio.tool('Velocidad');
  await page.getByRole('textbox', { name: 'Quiero que dure' }).fill('0:12,5');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('slider', { name: 'Velocidad' })).toHaveAttribute('aria-valuetext', '0,8×');
  await studio.closePanel();
  await studio.tool('Repetir');
  await page.getByRole('button', { name: '×4', exact: true }).click();
  await expect(studio.total).toHaveText('/ 0:50');
  await studio.closePanel();

  await page.getByRole('button', { name: 'Reproducir' }).click();
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible();
  await expect.poll(async () => Number.parseFloat((await page.getByTestId('position').textContent())!.slice(2)), { timeout: 10_000 }).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Pausar' }).click();
  const stopped = await page.getByTestId('position').textContent();
  await page.waitForTimeout(400);
  await expect(page.getByTestId('position')).toHaveText(stopped!);
  expect(studio.errors).toEqual([]);
});

test('un archivo que no es audio se explica y no frena a los demás', async ({ page }) => {
  const studio = new Studio(page);
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles([
    { name: 'letra.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('esto no es audio') },
    wavSong('Tango', { seconds: 5, pitch: A3 }),
  ]);
  await expect(studio.total).toHaveText('/ 0:05', { timeout: 30_000 });
  await expect(page.getByRole('alert')).toContainText('Usá un archivo MP3 o WAV');
  await page.getByRole('button', { name: 'Quitar el aviso de letra.mp3' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('si el navegador borró el audio, lo dice y deja seguir', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 5, pitch: A3 }), wavSong('Vals', { seconds: 5, pitch: E4 }));
  await expect(page.getByText('Guardado', { exact: true })).toBeVisible();
  await page.goto('/');
  await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('pcm');
    // El primero que aparezca: alcanza con que falte uno.
    for await (const name of folder.keys()) {
      await folder.removeEntry(name);
      break;
    }
  });
  await page.getByRole('link', { name: /Tango/ }).click();
  await expect(page.getByRole('alert')).toContainText('Falta el audio de');
  await page.getByRole('button', { name: 'Quitar esos bloques' }).click();
  await expect(studio.total).toHaveText('/ 0:05');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('en computadora: teclado, y arrastrar con el mouse desplaza la vista', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 20, pitch: A3 }));
  await studio.tapAt(10, 20);
  await page.keyboard.press('s');
  await expect(studio.joint(1)).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(studio.total).toHaveText(/0:(09|10)/);
  await page.keyboard.press('Control+z');
  await expect(studio.total).toHaveText('/ 0:20');

  // Con la pieza acercada, lo que estaba bajo el mouse se va con él.
  await page.getByRole('button', { name: 'Acercar' }).click();
  await page.getByRole('button', { name: 'Acercar' }).click();
  const box = (await studio.timeline.boundingBox())!;
  const before = await studio.playheadX();
  const position = await studio.position();
  await page.mouse.move(before + 200, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(before + 100, box.y + 150, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => studio.playheadX()).toBeCloseTo(before - 100, 0);
  expect(await studio.position()).toBe(position);
  await expect(studio.total).toHaveText('/ 0:20');
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeVisible();
  expect(studio.errors).toEqual([]);
});

for (const [width, height] of [[390, 844], [360, 640], [844, 390], [1440, 900]] as const) {
  test(`a ${width}×${height} nada queda afuera de la pantalla`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const studio = new Studio(page);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.goto('/');
    expect(await overflow()).toBeLessThanOrEqual(0);
    await studio.importFromHome(wavSong('Tango', { seconds: 6, pitch: A3 }), wavSong('Vals con un nombre larguísimo para probar', { seconds: 6, pitch: E4 }));
    const isInside = async () => {
      for (const name of ['Exportar', 'Reproducir', 'Más']) await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
      expect(await overflow()).toBeLessThanOrEqual(0);
    };
    await isInside();
    await studio.joint(1).click();
    await expect(page.getByRole('button', { name: 'Listo', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Reproducir' })).toBeInViewport({ ratio: 1 });
    expect((await studio.timeline.boundingBox())!.height).toBeGreaterThan(150);
    await studio.closePanel();
    await page.getByRole('button', { name: 'Más', exact: true }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Quedarme con este bloque' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Seleccionar' })).toHaveCount(0);
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
}

test.describe('con el dedo', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('desplazar y pellizcar', async ({ page }) => {
    const studio = new Studio(page);
    await studio.importFromHome(wavSong('Tango', { seconds: 30, pitch: A3 }));
    const box = (await studio.timeline.boundingBox())!;
    const y = box.y + box.height * 0.5;
    const drag = (...fingers: { from: number; to: number; y?: number }[]) => studio.touch(fingers.map((finger) => ({ y, ...finger })));
    /** Qué momento de la pieza hay en un punto de la pantalla. */
    const timeAt = async (ratio: number) => {
      await page.touchscreen.tap(box.x + box.width * ratio, y - 100);
      return Number.parseFloat((await page.getByTestId('position').textContent())!.slice(2));
    };

    const wide = (await timeAt(0.8)) - (await timeAt(0.2));
    await drag({ from: 160, to: 80 }, { from: 230, to: 310 });
    await expect(page.getByRole('button', { name: 'Ver todo' })).toBeEnabled();
    const near = (await timeAt(0.8)) - (await timeAt(0.2));
    expect(near).toBeLessThan(wide * 0.5);

    const before = await timeAt(0.5);
    await drag({ from: 300, to: 200 });
    await page.waitForTimeout(100);
    expect(await timeAt(0.5)).toBeGreaterThan(before);

    expect(studio.errors).toEqual([]);
  });
});
