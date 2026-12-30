import { expect, type CDPSession, type Download, type Locator, type Page } from '@playwright/test';
import type { SongFile } from './songs';

export interface Finger {
  from: number;
  to: number;
  y: number;
}

/** Lo que hace una persona en la app, con los nombres que ve en pantalla. */
export class Studio {
  readonly page: Page;
  readonly errors: string[] = [];
  #touch: CDPSession | undefined;

  constructor(page: Page) {
    this.page = page;
    page.on('pageerror', (error) => this.errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') this.errors.push(message.text());
    });
  }

  get total(): Locator {
    return this.page.getByTestId('total');
  }

  get timeline(): Locator {
    return this.page.getByRole('slider', { name: 'Cursor de reproducción' });
  }

  /** Lo que marca el tiempo grande, en segundos. */
  async position(): Promise<number> {
    const [minutes, seconds] = (await this.page.getByTestId('position').textContent())!.replace(',', '.').split(':').map(Number);
    return minutes! * 60 + seconds!;
  }

  /** Dónde está la línea del cursor en la pantalla. */
  async playheadX(): Promise<number> {
    return (await this.page.getByTestId('playhead').boundingBox())!.x;
  }

  joint(number: number): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^Transición ${number}:`) });
  }

  async importFromHome(...songs: SongFile[]): Promise<void> {
    await this.page.goto('/');
    await this.page.getByTestId('file-input').setInputFiles(songs);
    await expect(this.timeline).toBeVisible({ timeout: 30_000 });
    await expect(this.page.getByRole('list', { name: 'Canciones que se están importando' })).toHaveCount(0, { timeout: 30_000 });
    // Mientras se anima el cambio de pantalla, los toques no llegan a la onda.
    const isReachable = () =>
      this.timeline.evaluate((element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      });
    await expect.poll(isReachable).toBe(true);
  }

  /** Toca la onda en una proporción de su ancho visible. */
  async tapTimeline(ratio: number): Promise<void> {
    const box = (await this.timeline.boundingBox())!;
    await this.page.mouse.click(box.x + box.width * ratio, box.y + box.height * 0.4);
  }

  /** Lleva el cursor a un punto de la pieza, con la pieza entera a la vista. */
  async tapAt(second: number, total: number): Promise<void> {
    const box = (await this.timeline.boundingBox())!;
    const margin = 20;
    await this.tapTimeline((margin + ((box.width - margin * 2) * second) / total) / box.width);
  }

  /** Lleva cada dedo de un lugar al otro. Con `hold`, no los levanta. */
  async touch(fingers: readonly Finger[], { hold = false } = {}): Promise<void> {
    this.#touch ??= await this.page.context().newCDPSession(this.page);
    const client = this.#touch;
    await this.page.evaluate(() => {
      const reached = new Map<number, number>();
      Object.assign(window, { reached });
      window.addEventListener('pointermove', ({ pointerId, clientX }) => reached.set(pointerId, clientX), { capture: true });
    });
    const points = (progress: number) => fingers.map(({ from, to, y }, id) => ({ id, x: from + (to - from) * progress, y }));
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
    for (let step = 1; step <= 10; step += 1) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(step / 10) });
    if (!hold) return this.lift();
    // El navegador entrega los movimientos con el próximo cuadro, y puede tardar más que en responder.
    await this.page.waitForFunction((targets) => {
      const reached = [...(window as unknown as { reached: Map<number, number> }).reached.values()];
      return targets.every((target) => reached.some((x) => Math.abs(x - target) < 1));
    }, fingers.filter(({ from, to }) => from !== to).map(({ to }) => to));
  }

  async lift(): Promise<void> {
    await this.#touch?.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  /** Un control del fragmento elegido. */
  block(part: 'Comienzo del bloque' | 'Final del bloque' | 'Mover el bloque'): Locator {
    return this.page.getByRole('slider', { name: part });
  }

  /** Arrastra un control con el dedo. */
  async dragBlock(part: Parameters<Studio['block']>[0], pixels: number, options?: { hold: boolean }): Promise<void> {
    // Al soltar o deshacer, la pieza tarda un momento en acomodarse.
    await this.page.waitForTimeout(250);
    const box = (await this.block(part).boundingBox())!;
    const from = box.x + box.width / 2;
    await this.touch([{ from, to: from + pixels, y: box.y + box.height / 2 }], options);
  }

  /** Segundos que entran en un píxel, con la pieza entera a la vista. */
  async secondsPerPixel(total: number): Promise<number> {
    return total / ((await this.timeline.boundingBox())!.width - 40);
  }

  /** Por la barra si está a la vista; si no, por «Más». */
  async tool(name: string): Promise<void> {
    const inBar = this.page.getByRole('toolbar').getByRole('button', { name, exact: true });
    if ((await inBar.count()) > 0) {
      await inBar.click();
      return;
    }
    await this.page.getByRole('button', { name: 'Más', exact: true }).click();
    await this.page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
  }

  async closePanel(): Promise<void> {
    await this.page.getByRole('button', { name: 'Listo', exact: true }).click();
  }

  async export(format: 'MP3' | 'WAV'): Promise<Download> {
    const { page } = this;
    await page.getByRole('button', { name: 'Exportar', exact: true }).click();
    return this.finishExport(format);
  }

  async finishExport(format: 'MP3' | 'WAV'): Promise<Download> {
    const { page } = this;
    await page.getByRole('button', { name: format, exact: true }).click();
    await page.getByRole('button', { name: 'Crear archivo' }).click();
    await expect(page.getByRole('heading', { name: 'Tu archivo está listo' })).toBeVisible({ timeout: 60_000 });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Descargar' }).click();
    return download;
  }
}

async function readAll(download: Download): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of await download.createReadStream()) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('base64');
}

export interface Silence {
  start: number;
  end: number;
}

/** Los tramos de más de medio segundo en cero exacto, en segundos, y lo que dura el archivo. */
export async function silencesIn(page: Page, download: Download): Promise<{ seconds: number; silences: Silence[] }> {
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (char) => char.codePointAt(0)!);
    const audio = await new OfflineAudioContext(2, 1, 44_100).decodeAudioData(bytes.buffer);
    const [left, right] = [audio.getChannelData(0), audio.getChannelData(1)];
    const silences: { start: number; end: number }[] = [];
    let start = 0;
    for (let i = 0; i <= left.length; i += 1) {
      if (i < left.length && left[i] === 0 && right[i] === 0) continue;
      if (i - start > 22_050) silences.push({ start: start / 44_100, end: i / 44_100 });
      start = i + 1;
    }
    return { seconds: audio.duration, silences };
  }, await readAll(download));
}

export interface Sound {
  seconds: number;
  /** Volumen eficaz de cada segundo. */
  levels: number[];
  /** Hz de la nota más fuerte de cada segundo, entre las que se pidieron. */
  notes: number[];
}

/** Abre el archivo descargado con el decodificador del navegador, que no comparte código con la app. */
export async function listen(page: Page, download: Download, candidates: readonly number[]): Promise<Sound> {
  return page.evaluate(
    async ({ data, frequencies }) => {
      const bytes = Uint8Array.from(atob(data), (char) => char.codePointAt(0)!);
      const audio = await new OfflineAudioContext(2, 1, 44_100).decodeAudioData(bytes.buffer);
      const samples = audio.getChannelData(0);
      const levels: number[] = [];
      const notes: number[] = [];
      for (let from = 0; from + 22_050 <= samples.length; from += 44_100) {
        const block = samples.subarray(from, from + 22_050);
        levels.push(Math.hypot(...Array.from({ length: 50 }, (_, i) => Math.hypot(...block.subarray(i * 441, (i + 1) * 441)))) / Math.sqrt(block.length));
        const energies = frequencies.map((frequency) => {
          let real = 0;
          let imaginary = 0;
          for (const [i, sample] of block.entries()) {
            real += sample * Math.cos((2 * Math.PI * frequency * i) / 44_100);
            imaginary += sample * Math.sin((2 * Math.PI * frequency * i) / 44_100);
          }
          return Math.hypot(real, imaginary);
        });
        notes.push(frequencies[energies.indexOf(Math.max(...energies))]!);
      }
      return { seconds: audio.duration, levels, notes };
    },
    { data: await readAll(download), frequencies: [...candidates] },
  );
}
