// Dibuja el icono de la app: una onda de audio cuyas dos barras centrales son una
// pareja de baile. Deja el SVG y los PNG que piden el manifiesto e iOS.
import { writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const OUT = new URL('../public/icons/', import.meta.url);

const MIDNIGHT = '#0e1633';
const WHITE = '#f3f5ff';
const CHAMPAGNE = '#ebd09a';

const WIDTH = 46;
const bar = (x, top, bottom, fill) => `<rect x="${x}" y="${top}" width="${WIDTH}" height="${bottom - top}" rx="${WIDTH / 2}" fill="${fill}"/>`;
const head = (x, y, fill) => `<circle cx="${x + WIDTH / 2}" cy="${y}" r="33" fill="${fill}"/>`;

const MARK = [
  bar(56, 236, 316, WHITE),
  bar(126, 186, 366, WHITE),
  head(198, 117, WHITE),
  bar(198, 166, 426, WHITE),
  head(268, 153, CHAMPAGNE),
  bar(268, 202, 426, CHAMPAGNE),
  bar(340, 186, 366, WHITE),
  bar(410, 236, 316, WHITE),
].join('');

/** `scale` achica el dibujo para que entre en la zona segura de los iconos recortables. */
const svg = (scale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${MIDNIGHT}"/><g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${MARK}</g></svg>`;

const PNGS = [
  { name: 'studio-192.png', size: 192, scale: 1 },
  { name: 'studio-512.png', size: 512, scale: 1 },
  { name: 'studio-maskable-512.png', size: 512, scale: 0.78 },
  { name: 'studio-apple-180.png', size: 180, scale: 0.92 },
];

await writeFile(new URL('studio.svg', OUT), `${svg(1)}\n`);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
for (const { name, size, scale } of PNGS) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg(scale)}`);
  await writeFile(new URL(name, OUT), await page.screenshot());
}
await browser.close();
