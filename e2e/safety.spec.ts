import { expect, test, type Page } from '@playwright/test';
import { emptySong, wavSong } from './songs';
import { Studio } from './studio';

// Lo que puede hacer perder trabajo: cerrar, recargar, otra pestaña, un disco lleno.

const tango = (seconds = 10) => wavSong('Tango', { seconds, pitch: 220 });
const saved = (page: Page) => expect(page.getByText('Guardado', { exact: true })).toBeVisible();
const drafts = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('.draft.')).length);

/** Cualquier guardado falla hasta que se apague. */
const breakSaving = (page: Page) =>
  page.evaluate(() => {
    const store = IDBObjectStore.prototype;
    const { put } = store;
    store.put = () => {
      throw new DOMException('Sin disco', 'UnknownError');
    };
    Object.assign(window, { repairSaving: () => Object.assign(store, { put }) });
  });

/** Las canciones se decodifican de verdad, pero el final no llega: si no, en un equipo lento terminarían antes de que la prueba salga. */
const holdImports = (page: Page) =>
  page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener('message', (event: MessageEvent<{ type?: string }>) => {
          if (event.data.type === 'done') event.stopImmediatePropagation();
        });
      }
    };
  });

test('un cambio seguido de recargar no se pierde', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(tango());
  await saved(page);
  await studio.tapAt(6, 10);
  await page.keyboard.press('s');
  await page.reload();
  await expect(studio.joint(1)).toBeVisible();

  // En medio de un gesto el guardado espera: es el caso que depende del borrador.
  await studio.tool('Volumen general');
  await page.getByRole('slider', { name: 'Volumen general' }).fill('-7');
  await page.reload();
  await expect(studio.joint(1)).toBeVisible();
  await studio.tool('Volumen general');
  await expect(page.getByRole('slider', { name: 'Volumen general' })).toHaveAttribute('aria-valuetext', '\u22127 dB');
  expect(await drafts(page)).toBe(0);
  expect(studio.errors).toEqual([]);
});

test('si guardar falla justo al cerrar, el inicio muestra el proyecto con los últimos cambios', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(tango());
  await saved(page);
  await breakSaving(page);
  await studio.tapAt(6, 10);
  await page.keyboard.press('s');
  await page.keyboard.press('Delete');
  await expect(studio.total).toHaveText(/0:0[56]/);
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Tango.*0:0[56]/ })).toBeVisible();
  expect(await drafts(page)).toBe(0);
});

test('un proyecto abierto en otra pestaña no se puede cambiar desde acá', async ({ page, context }) => {
  const studio = new Studio(page);
  await studio.importFromHome(tango());
  await saved(page);
  const other = await context.newPage();
  const otherStudio = new Studio(other);
  await other.goto(page.url());
  await expect(other.getByRole('heading', { name: 'Este proyecto está abierto en otra pestaña' })).toBeVisible();

  await other.goto('/projects');
  await other.getByRole('button', { name: 'Opciones de Tango' }).click();
  await other.getByRole('button', { name: 'Eliminar' }).click();
  await other.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click();
  await expect(other.getByText('Está abierto en otra pestaña. Cerrala y probá de nuevo.')).toBeVisible();
  await expect(other.getByRole('listitem')).toHaveCount(1);

  await other.goto(page.url());
  await expect(other.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await page.close();
  await other.getByRole('button', { name: 'Reintentar' }).click();
  await expect(otherStudio.total).toHaveText('/ 0:10');
  // Recargar enseguida: la página anterior todavía puede estar soltándolo.
  await other.reload();
  await expect(otherStudio.total).toHaveText('/ 0:10');
  expect([...studio.errors, ...otherStudio.errors]).toEqual([]);
});

test('salir y volver a entrar enseguida abre el proyecto con todo', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(tango());
  await studio.tapAt(6, 10);
  await page.keyboard.press('s');
  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(page.getByRole('heading', { name: '¿Qué vas a preparar?' })).toBeVisible();
  await page.goBack();
  await expect(studio.joint(1)).toBeVisible();
  expect(studio.errors).toEqual([]);
});

test('el archivo exportado sigue disponible aunque otra pestaña se abra y exporte', async ({ page, context }) => {
  const studio = new Studio(page);
  await studio.importFromHome(tango(4));
  await studio.export('WAV');
  const other = await context.newPage();
  const otherStudio = new Studio(other);
  await otherStudio.importFromHome(wavSong('Vals', { seconds: 3, pitch: 330 }));
  await otherStudio.export('WAV');

  const files = () => other.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('exports');
    let count = 0;
    for await (const _ of folder.keys()) count += 1;
    return count;
  });
  expect(await files()).toBe(2);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar' }).click();
  expect(await (await download).failure()).toBeNull();

  // Cerrada la primera, lo suyo sobra.
  await page.close();
  await other.reload();
  await expect(otherStudio.timeline).toBeVisible();
  expect(await files()).toBe(0);
});

test('con cambios sin guardar pregunta antes de salir, y al reintentar deja ir', async ({ page }) => {
  const studio = new Studio(page);
  await studio.importFromHome(tango());
  await saved(page);
  await breakSaving(page);
  await studio.tapAt(6, 10);
  await page.keyboard.press('s');
  await expect(page.getByRole('alert')).toContainText('No se pudieron guardar');
  await page.getByRole('link', { name: 'Volver' }).click();
  const dialog = page.getByRole('dialog', { name: '¿Salir del proyecto?' });
  await expect(dialog).toContainText('Los últimos cambios no se guardaron');
  await dialog.getByRole('button', { name: 'Quedarme' }).click();
  await expect(studio.joint(1)).toBeVisible();

  await page.evaluate(() => (window as unknown as { repairSaving: () => void }).repairSaving());
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await saved(page);
  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(page.getByRole('heading', { name: 'Seguí donde dejaste' })).toBeVisible();
});

test('salir en medio de una importación pregunta, también con Atrás', async ({ page }) => {
  const studio = new Studio(page);
  await holdImports(page);
  await page.goto('/');
  await page.getByTestId('file-input').setInputFiles([emptySong('Milonga', 400)]);
  await expect(page.getByRole('progressbar')).toBeVisible();
  // Recién aparecido, el editor todavía no llegó a registrar que tiene que preguntar.
  await expect(page.getByText(/^[1-9]\d* %$/)).toBeVisible();
  const dialog = page.getByRole('dialog', { name: '¿Salir del proyecto?' });
  await page.goBack();
  await expect(dialog).toContainText('Se cancelan las canciones');
  await dialog.getByRole('button', { name: 'Quedarme' }).click();
  await expect(page).toHaveURL(/\/editor\//);
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.getByRole('link', { name: 'Volver' }).click();
  await dialog.getByRole('button', { name: 'Salir' }).click();
  await expect(page).toHaveURL('/');
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Todavía no guardaste proyectos' })).toBeVisible();
  expect(studio.errors).toEqual([]);
});

/** Desde ahora los trabajos no terminan: da tiempo a salir en medio de uno. */
const holdJobs = (page: Page) =>
  page.evaluate(() => {
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener('message', (event: MessageEvent<{ type?: string }>) => {
          if (event.data.type === 'done') event.stopImmediatePropagation();
        });
      }
    };
  });

test('un toque en el fondo no corta la exportación, y Atrás pregunta antes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  const studio = new Studio(page);
  await studio.importFromHome(tango(4));
  await saved(page);
  await holdJobs(page);
  await page.getByRole('button', { name: 'Exportar', exact: true }).click();
  await page.getByRole('button', { name: 'Crear archivo' }).click();
  const working = page.getByRole('dialog', { name: 'Creando el archivo' });
  await expect(working).toBeVisible();
  await page.mouse.click(195, 30);
  await expect(working).toBeVisible();

  const leaving = page.getByRole('dialog', { name: '¿Salir del proyecto?' });
  await page.goBack();
  await expect(leaving).toContainText('Se cancela el archivo que se está creando');
  await leaving.getByRole('button', { name: 'Quedarme' }).click();
  await expect(leaving).toHaveCount(0);
  await expect(working).toBeVisible();

  // El Atrás de Android llega como Escape. Repetido y sin tocar nada en el medio, Chrome cierra el diálogo igual.
  const closes = await working.evaluateHandle((dialog) => {
    const seen = { count: 0 };
    dialog.addEventListener('close', () => (seen.count += 1));
    return seen;
  });
  for (let press = 0; press < 5; press += 1) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await expect(working).toBeVisible();
    expect(await working.evaluate((dialog) => dialog.matches(':modal'))).toBe(true);
  }
  // Si no, la prueba no pasó por el cierre forzado.
  expect(await closes.evaluate(({ count }) => count)).toBeGreaterThan(0);

  // Cancelada, ya no hay por qué preguntar.
  await working.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByRole('dialog', { name: 'Exportar' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/');
  expect(studio.errors).toEqual([]);
});

test('un toque en el fondo no descarta el archivo listo, y la cruz sí lo cierra', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  const studio = new Studio(page);
  await studio.importFromHome(tango(4));
  await studio.export('MP3');
  const done = page.getByRole('dialog', { name: 'Tu archivo está listo' });
  await page.mouse.click(195, 30);
  await expect(done).toBeVisible();
  expect((await done.getByRole('slider').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await done.getByRole('button', { name: 'Cerrar' }).click();
  await expect(done).toHaveCount(0);

  await studio.export('MP3');
  await page.keyboard.press('Escape');
  await expect(done).toHaveCount(0);
});

test('seleccionar texto y soltar afuera no cierra el panel; tocar el fondo sí', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  const studio = new Studio(page);
  await studio.importFromHome(tango(4));
  await page.getByRole('button', { name: /Tocá para cambiar el nombre/ }).click();
  const box = (await page.getByRole('textbox', { name: 'Nombre del proyecto' }).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(20, box.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.mouse.click(20, 400);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('instalada en iOS, el tema claro pone un fondo oscuro detrás de la hora', async ({ page }) => {
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, topMax: 47 } });
  await page.goto('/');
  const strip = () => page.evaluate(() => {
    const { height, backgroundColor, content } = getComputedStyle(document.body, '::before');
    return content === 'none' ? null : { height, backgroundColor };
  });
  expect(await strip()).toBeNull();
  await page.getByRole('button', { name: 'Usar tema claro' }).click();
  expect(await strip()).toEqual({ height: '47px', backgroundColor: 'rgb(14, 22, 51)' });
});
