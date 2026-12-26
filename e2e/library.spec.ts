import { expect, test, type Page } from '@playwright/test';
import { wavSong } from './songs';
import { listen, Studio } from './studio';

const A3 = 220;
const E4 = 330;
const TANGO = wavSong('Tango', { seconds: 6, pitch: A3 });
const VALS = wavSong('Vals', { seconds: 5, pitch: E4 });

const songs = (page: Page) => page.getByRole('main').getByRole('checkbox');

/** Cada archivo de audio guardado. */
const storedFiles = (page: Page) =>
  page.evaluate(async () => {
    const names: string[] = [];
    try {
      const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('pcm');
      for await (const name of folder.keys()) names.push(name);
    } catch {
      // Todavía no hay carpeta.
    }
    return names;
  });

async function removeProject(page: Page, name: string): Promise<void> {
  await page.goto('/projects');
  await page.getByRole('button', { name: `Opciones de ${name}` }).click();
  await page.getByRole('button', { name: 'Eliminar' }).click();
  await expect(page.getByRole('dialog')).toContainText('Sus canciones siguen en Mis canciones');
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click();
  await expect(page.getByRole('heading', { name: 'Todavía no guardaste proyectos' })).toBeVisible();
}

test('una canción queda guardada aunque se elimine su proyecto, y se reusa sin buscar el archivo', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(TANGO, VALS);
  await expect(page.getByText('Guardado', { exact: true })).toBeVisible();
  await removeProject(page, 'Tango');
  await page.reload();
  await page.goto('/');
  await page.getByRole('link', { name: /Mis canciones/ }).click();
  await expect(songs(page)).toHaveCount(2);
  await expect(page.getByText(/^2 canciones\. Ocupan/)).toBeVisible();

  // Quedan en el orden en que se eligen.
  await page.getByText('Vals', { exact: true }).click();
  await page.getByText('Tango', { exact: true }).click();
  await page.getByRole('button', { name: 'Usar en un proyecto nuevo' }).click();
  await expect(studio.total).toHaveText('/ 0:11');
  await expect(page.getByRole('button', { name: /^Vals\. Tocá/ })).toBeVisible();
  const { notes } = await listen(page, await studio.export('WAV'), [A3, E4]);
  expect([notes[2], notes[8]]).toEqual([E4, A3]);
  expect(studio.errors).toEqual([]);
});

test('en el editor se agregan canciones guardadas o del dispositivo', async ({ page }) => {
  const studio = new Studio(page);
  // Sin nada guardado, abre directo el selector de archivos.
  await page.goto('/');
  await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Elegir canciones' }).click();
  await (await chooser).setFiles([TANGO, VALS]);
  await expect(studio.total).toHaveText('/ 0:11', { timeout: 30_000 });

  await studio.tool('Agregar canción');
  await page.getByRole('dialog').getByText('Vals', { exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Agregar', exact: true }).click();
  await expect(studio.total).toHaveText('/ 0:16');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(studio.total).toHaveText('/ 0:11');

  await studio.tool('Orden');
  await page.getByRole('dialog').getByRole('button', { name: 'Agregar canción' }).click();
  const second = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('button', { name: 'Importar del dispositivo' }).click();
  await (await second).setFiles([TANGO]);
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(3, { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(studio.total).toHaveText('/ 0:17');
  expect(await storedFiles(page)).toHaveLength(2);
  expect(studio.errors).toEqual([]);
});

test('importar sin proyecto y volver a importar lo mismo no duplica', async ({ page }) => {
  const studio = new Studio(page);
  await page.goto('/songs');
  await expect(page.getByRole('heading', { name: 'Todavía no hay canciones' })).toBeVisible();
  const input = page.getByTestId('file-input');
  await input.setInputFiles([TANGO, VALS]);
  await expect(songs(page)).toHaveCount(2, { timeout: 30_000 });
  await input.setInputFiles({ ...TANGO, name: 'Tango (1).wav' });
  await expect(page.getByRole('list', { name: 'Canciones que se están importando' })).toHaveCount(0, { timeout: 30_000 });
  await expect(songs(page)).toHaveCount(2);
  expect(await storedFiles(page)).toHaveLength(2);
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Todavía no guardaste proyectos' })).toBeVisible();
  expect(studio.errors).toEqual([]);
});

test('eliminar una canción en uso avisa qué proyectos la pierden, y no se puede con uno abierto en otra pestaña', async ({ page, context }) => {
  const studio = new Studio(page);
  await studio.importFromHome(TANGO);
  await expect(page.getByText('Guardado', { exact: true })).toBeVisible();

  const other = await context.newPage();
  await other.goto('/songs');
  const remove = async () => {
    await other.getByRole('button', { name: 'Opciones de Tango' }).click();
    await other.getByRole('button', { name: 'Eliminar' }).click();
    await expect(other.getByRole('dialog')).toContainText('La usa «Tango»');
    await other.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click();
  };
  await remove();
  await expect(other.getByRole('status').filter({ hasText: 'No se eliminó' })).toBeVisible();
  await expect(songs(other)).toHaveCount(1);

  await page.goto('/');
  await remove();
  await expect(other.getByRole('heading', { name: 'Todavía no hay canciones' })).toBeVisible();
  expect(await storedFiles(page)).toEqual([]);
  await page.getByRole('link', { name: /Tango/ }).click();
  await expect(page.getByRole('alert')).toContainText('eliminaste de Mis canciones');
  expect(studio.errors).toEqual([]);
});

test('si el navegador borró el audio, importarla de nuevo recupera los proyectos', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(TANGO);
  await expect(page.getByText('Guardado', { exact: true })).toBeVisible();
  await page.goto('/');
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('pcm', { recursive: true }));
  await page.getByRole('link', { name: /^Tango/ }).click();
  await expect(page.getByRole('alert')).toContainText('Falta el audio de «Tango»');
  await page.getByTestId('file-input').setInputFiles(TANGO);
  await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 30_000 });
  await expect(studio.total).toHaveText('/ 0:06');
  const { notes } = await listen(page, await studio.export('WAV'), [A3, E4]);
  expect(notes[3]).toBe(A3);
  expect(studio.errors).toEqual([]);
});

test('un proyecto de antes, hecho con una plantilla, se abre y suena igual', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(TANGO);
  await expect(page.getByText('Guardado', { exact: true })).toBeVisible();
  await page.goto('/');
  // Como lo guardaba la versión anterior: con plantilla, y la canción sin huella.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('finalround-studio');
        opening.addEventListener('error', () => reject(opening.error));
        opening.addEventListener('success', () => {
          const transaction = opening.result.transaction(['projects', 'sources'], 'readwrite');
          for (const [name, patch] of [['projects', { template: 'show', fadeOut: 44_100 * 3 }], ['sources', { fingerprint: undefined }]] as const) {
            const store = transaction.objectStore(name);
            const reading = store.getAll();
            reading.addEventListener('success', () => {
              for (const row of reading.result) store.put({ ...row, ...patch });
            });
          }
          transaction.addEventListener('complete', () => {
            opening.result.close();
            resolve();
          });
        });
      }),
  );
  await page.reload();
  await page.getByRole('link', { name: /^Tango/ }).click();
  await expect(studio.total).toHaveText('/ 0:06');
  const { seconds, levels } = await listen(page, await studio.export('WAV'), [A3]);
  expect(seconds).toBeCloseTo(6, 2);
  expect(levels[5]).toBeLessThan(levels[2]! * 0.5);
  await page.goto('/songs');
  await expect(songs(page)).toHaveCount(1);
  expect(studio.errors).toEqual([]);
});
