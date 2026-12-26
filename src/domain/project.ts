/** Todo el tiempo del proyecto se cuenta en frames enteros a esta frecuencia. */
export const SAMPLE_RATE = 44100;

export interface Clip {
  id: string;
  sourceId: string;
  /** Frames de la canción original. `end` no se incluye. */
  start: number;
  end: number;
  gainDb: number;
  muted: boolean;
  /** 1.25 = más rápido. La tonalidad no cambia. */
  speed: number;
  semitones: number;
  /** Veces seguidas que suena `[start, end)`. */
  repeat: number;
  /** Frames de salida. */
  fadeIn: number;
  fadeOut: number;
  /**
   * Solo si el clip tiene un pedazo de un fade que se cortó: `fadeIn` y `fadeOut` son
   * entonces la curva entera, y esto, cuántos de sus frames quedaron afuera, del lado
   * del silencio. Sin valor, el fade empieza y termina en el clip.
   */
  fadeInOffset?: number;
  fadeOutOffset?: number;
  /** Frames de salida superpuestos con el clip anterior. 0 = corte directo. El primer clip lo ignora. */
  crossfade: number;
  /**
   * Frames de salida en silencio antes del clip. Sin valor, 0. Es relativo: correr un
   * clip corre a todos los que siguen. Con silencio no hay transición.
   */
  gap?: number;
}

export interface Project {
  id: string;
  name: string;
  clips: Clip[];
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
  normalize: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Source {
  id: string;
  name: string;
  fileName: string;
  frames: number;
  format: 'mp3' | 'wav';
  originalSampleRate: number;
  originalChannels: number;
  createdAt: number;
  /** Huella del archivo original: importarlo de nuevo reusa la canción. Las importadas antes de que existiera no la tienen. */
  fingerprint?: string;
}

export interface SourceAnalysis {
  sourceId: string;
  peaksPerSecond: number;
  /** Pares mínimo, máximo del canal más fuerte. */
  peaks: Int8Array;
  /** Media cuadrática con ponderación K, sumada entre canales, cada 100 ms. */
  loudnessBlocks: Float32Array;
  /** Máximo absoluto lineal. */
  peak: number;
}

/** Frames de salida sobre la línea de tiempo. `end` no se incluye. */
export interface TimeRange {
  start: number;
  end: number;
}

export const LIMITS = {
  gainDb: { min: -24, max: 12 },
  speed: { min: 0.5, max: 2 },
  semitones: { min: -12, max: 12 },
  repeat: { min: 1, max: 64 },
  /** Cinco minutos: más que cualquier pausa de un show. */
  gap: { min: 0, max: 300 * SAMPLE_RATE },
} as const;

/** 10 ms: por debajo de esto un fragmento no se distingue de un chasquido. */
export const MIN_CLIP_FRAMES = 441;

export const secondsToFrames = (seconds: number): number => Math.round(seconds * SAMPLE_RATE);

export const framesToSeconds = (frames: number): number => frames / SAMPLE_RATE;

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
