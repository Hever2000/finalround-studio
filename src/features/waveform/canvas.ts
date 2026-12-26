import type { Theme } from '@/core/theme';

/** Más densidad no se distingue en una onda y cuesta memoria y batería. */
const MAX_DENSITY = 2.5;

/** Ajusta el lienzo a su tamaño en pantalla y lo deja listo para dibujar en píxeles CSS. */
export function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const context = canvas.getContext('2d');
  if (!context || width <= 0 || height <= 0) return null;
  const density = Math.min(MAX_DENSITY, window.devicePixelRatio || 1);
  const pixelWidth = Math.round(width * density);
  const pixelHeight = Math.round(height * density);
  // Cambiar el tamaño borra el lienzo y es caro: solo si de verdad cambió.
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  context.setTransform(density, 0, 0, density, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}

export interface WavePalette {
  bg: string;
  surface: string;
  raised: string;
  line: string;
  text: string;
  muted: string;
  cue: string;
  wave: string;
  waveDim: string;
  danger: string;
}

const palettes = new Map<Theme, WavePalette>();

/** Los colores del tema que está puesto. Leerlos obliga al navegador a calcular estilos: se hace una vez. */
export function paletteOf(theme: Theme): WavePalette {
  const known = palettes.get(theme);
  if (known) return known;
  const palette = readPalette();
  palettes.set(theme, palette);
  return palette;
}

function readPalette(): WavePalette {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    bg: read('bg'),
    surface: read('surface'),
    raised: read('raised'),
    line: read('line'),
    text: read('text'),
    muted: read('muted'),
    cue: read('cue'),
    wave: read('wave'),
    waveDim: read('wave-dim'),
    danger: read('danger'),
  };
}
