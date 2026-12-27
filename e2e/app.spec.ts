import { expect, test, type Page } from '@playwright/test';
import { wavSong } from './songs';
import { Studio } from './studio';

/** Deja los proyectos guardados con dos horas más. Devuelve cuántos hay. */
const ageProjects = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const opening = indexedDB.open('finalround-studio');
        opening.addEventListener('error', () => reject(opening.error));
        opening.addEventListener('success', () => {
          const transaction = opening.result.transaction('projects', 'readwrite');
          const reading = transaction.objectStore('projects').getAll();
          reading.addEventListener('success', () => {
            for (const project of reading.result) transaction.objectStore('projects').put({ ...project, updatedAt: project.updatedAt - 7_200_000 });
          });
          transaction.addEventListener('complete', () => {
            opening.result.close();
            resolve(reading.result.length);
          });
        });
      }),
  );

test('la primera vez, el inicio invita a empezar', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: '¿Qué vas a preparar?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Importar canciones' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Seguí donde dejaste' })).toHaveCount(0);
});

test('una ruta que no existe ofrece volver al inicio', async ({ page }) => {
  await page.goto('/no-existe');
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL('/');
});

test('un proyecto que no existe lo dice', async ({ page }) => {
  await page.goto('/editor/no-existe');
  await expect(page.getByRole('heading', { name: 'Este proyecto ya no está' })).toBeVisible();
});

test('un proyecto que no se llegó a usar no queda en la lista', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
  await expect(page.getByRole('heading', { name: 'Agregá tus canciones' })).toBeVisible();
  await page.getByRole('link', { name: 'Volver' }).click();
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Todavía no guardaste proyectos' })).toBeVisible();
});

test('si la página se cierra con un proyecto sin usar abierto, tampoco queda en la lista, y después se borra', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
  const empty = page.getByRole('heading', { name: 'Agregá tus canciones' });
  await expect(empty).toBeVisible();
  const editor = page.url();
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Todavía no guardaste proyectos' })).toBeVisible();

  // Como si hubieran pasado dos horas: lo reciente no se borra, puede estar abriéndose.
  expect(await ageProjects(page)).toBe(1);
  await page.goto(editor);
  await expect(empty).toBeVisible();
  await page.goto('/');
  await expect.poll(() => ageProjects(page)).toBe(0);
});

test('cambiar el nombre, duplicar y eliminar proyectos', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(wavSong('Tango', { seconds: 4, pitch: 220 }));
  await page.getByRole('link', { name: 'Volver' }).click();
  await page.getByRole('link', { name: 'Ver todos' }).click();

  await page.getByRole('button', { name: 'Opciones de Tango' }).click();
  await page.getByRole('button', { name: 'Cambiar nombre' }).click();
  await page.getByRole('textbox', { name: 'Nombre del proyecto' }).fill('Gala');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('link', { name: /^Gala/ })).toBeVisible();

  await page.getByRole('button', { name: 'Opciones de Gala' }).click();
  await page.getByRole('button', { name: 'Duplicar' }).click();
  await expect(page.getByRole('link', { name: /Gala \(copia\)/ })).toBeVisible();

  await page.getByRole('button', { name: 'Opciones de Gala', exact: true }).click();
  await page.getByRole('button', { name: 'Eliminar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(1);
  expect(studio.errors).toEqual([]);
});

test('el tema claro se recuerda', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Usar tema claro' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#edf0f8');
});
