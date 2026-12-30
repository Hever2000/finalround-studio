import { SAMPLE_RATE } from '@/domain/project';
import { PCM_CHANNELS } from '../audio/types';

/** kbps constantes. */
export const MP3_QUALITIES = [128, 192, 320] as const;
/** Bits por muestra. */
export const WAV_QUALITIES = [16, 24] as const;

export type Mp3Quality = (typeof MP3_QUALITIES)[number];
export type WavQuality = (typeof WAV_QUALITIES)[number];

export type ExportFormat = { format: 'mp3'; quality: Mp3Quality } | { format: 'wav'; quality: WavQuality };

export const WAV_HEADER_BYTES = 44;
/** El encabezado guarda los tamaños en 32 bits. */
export const MAX_WAV_BYTES = 0xffffffff;

/** Un cuadro de MP3 sin relleno: 1152 frames de audio. */
export const mp3FrameBytes = (kbps: Mp3Quality): number => Math.floor((144_000 * kbps) / SAMPLE_RATE);

/** Bytes del archivo final. En WAV es exacto. */
export function estimateExportSize(frames: number, format: ExportFormat['format'], quality: ExportFormat['quality']): number {
  if (format === 'wav') return WAV_HEADER_BYTES + frames * PCM_CHANNELS * (quality / 8);
  return Math.ceil((frames / SAMPLE_RATE) * quality * 125) + mp3FrameBytes(quality as Mp3Quality);
}
