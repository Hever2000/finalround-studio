import { SAMPLE_RATE, secondsToFrames } from './project';

const pad = (value: number): string => String(value).padStart(2, '0');

/** Frames como "m:ss", sin redondear hacia arriba. */
export function formatTime(frames: number): string {
  const seconds = Math.max(0, Math.floor(frames / SAMPLE_RATE));
  return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
}

/** Frames como "m:ss.d". */
export function formatTimePrecise(frames: number): string {
  const tenths = Math.max(0, Math.floor((frames * 10) / SAMPLE_RATE));
  return `${formatTime(frames)}.${tenths % 10}`;
}

/**
 * Lee "m:ss" o "m:ss.d", o solo segundos, y devuelve frames. Acepta coma, y lo que se
 * escribe apurado: "1:5" son 65 segundos y ",5", medio. `null` si no se entiende.
 */
export function parseTime(text: string): number | null {
  const match = /^(?:(\d+):(?=[0-5]?\d(?:\D|$)))?(\d+(?:[.,]\d+)?|[.,]\d+)$/.exec(text.trim());
  if (!match) return null;
  return secondsToFrames(Number(match[1] ?? 0) * 60 + Number(match[2]!.replace(',', '.')));
}
