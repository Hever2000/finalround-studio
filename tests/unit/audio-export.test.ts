import { describe, expect, it, vi } from 'vitest';
import { decodeFile } from '@/core/import/decodeFile';
import { canShareFile, estimateExportSize, shareFile, type ExportFormat } from '@/core/export';
import { createMp3Encoder } from '@/core/export/mp3Encoder';
import { createWavEncoder } from '@/core/export/wavEncoder';
import { writeExport } from '@/core/export/writeExport';
import { soloProject } from '@/domain/operations';
import type { Project } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { dominantFrequency, maxDifference, mp3Module, noise, peakOf, RATE, rendererOf, renderProject, rms, sine, toPcm } from '../helpers/audioSignals';
import { clipOf, projectOf } from '../helpers/projects';

const FRAMES = 4 * RATE;
const tone = sine(FRAMES, 440, 0.5).map((v, i) => v + 0.02 * Math.sin(i * i));
const songs = { song: toPcm(tone), other: toPcm(noise(FRAMES, 0.3)) };
const clip = clipOf('a', FRAMES, { sourceId: 'song' });

/** Exporta y vuelve a leer el archivo con el importador. */
async function roundTrip(project: Project, target: ExportFormat) {
  let file = new Uint8Array();
  const write = (bytes: Uint8Array, at: number) => {
    const grown = new Uint8Array(Math.max(file.length, at + bytes.length));
    grown.set(file);
    grown.set(bytes, at);
    file = grown;
  };
  const encoder = target.format === 'wav' ? createWavEncoder(target.quality) : await createMp3Encoder(mp3Module, target.quality);
  const result = await writeExport({ renderer: rendererOf(project, songs), encoder, write });
  expect(result.bytes).toBe(file.length);
  const chunks: Int16Array[] = [];
  const decoded = await decodeFile(new Blob([file]), { write: (samples) => chunks.push(samples.slice()) });
  const left = new Float32Array(decoded.frames);
  let done = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 2) left[done++] = chunk[i]! / 32768;
  }
  return { ...result, file, decoded, left };
}

describe('WAV', () => {
  it.each([16, 24] as const)('de %s bits contiene lo mismo que se escucha', async (quality) => {
    const project = projectOf({ ...clip, speed: 1.25, fadeOut: 20_000 });
    const { left, frames, bytes, decoded } = await roundTrip(project, { format: 'wav', quality });
    expect(frames).toBe(Math.round(FRAMES / 1.25));
    expect(decoded).toMatchObject({ frames, format: 'wav', originalSampleRate: RATE, originalChannels: 2 });
    expect(bytes).toBe(estimateExportSize(frames, 'wav', quality));
    const expected = (await renderProject(project, songs)).left;
    expect(maxDifference(left, expected)).toBeLessThan(quality === 16 ? 2 / 32768 : 1 / 32768);
  });

  it('el silencio queda en cero exacto', async () => {
    const { left } = await roundTrip(projectOf({ ...clip, muted: true }), { format: 'wav', quality: 16 });
    expect(peakOf(left)).toBe(0);
  });
});

describe('MP3', () => {
  it.each([128, 192, 320] as const)('a %s kbps conserva duración, posición, nota y volumen', async (quality) => {
    const project = projectOf({ ...clip, semitones: 3 }, { ...clip, id: 'b', sourceId: 'other', crossfade: 10_000 });
    const { left, frames, bytes, decoded } = await roundTrip(project, { format: 'mp3', quality });
    expect(frames).toBe(layoutProject(project).total);
    expect(decoded).toMatchObject({ frames, format: 'mp3', originalSampleRate: RATE, originalChannels: 2 });
    expect(Math.abs(bytes - estimateExportSize(frames, 'mp3', quality))).toBeLessThan(3000);
    const expected = (await renderProject(project, songs)).left;
    expect(dominantFrequency(left, 40_000)).toBeCloseTo(dominantFrequency(expected, 40_000), 0);
    expect(rms(left, 20_000, 150_000) / rms(expected, 20_000, 150_000)).toBeCloseTo(1, 2);
    // Una muestra de corrimiento ya daría un error de 0,06 en este tono.
    expect(rms(left.map((v, i) => v - expected[i]!), 20_000, 150_000)).toBeLessThan(0.02);
  });

  it.each([1, 575, 1152, 1153, 100_000, 100_577])('la duración es exacta con %s frames', async (frames) => {
    const { decoded } = await roundTrip(projectOf({ ...clip, end: frames }), { format: 'mp3', quality: 192 });
    expect(decoded.frames).toBe(frames);
  });

  it('el mismo proyecto da siempre el mismo archivo', async () => {
    const project = projectOf({ ...clip, end: 60_000, speed: 0.9 });
    const [a, b] = [await roundTrip(project, { format: 'mp3', quality: 128 }), await roundTrip(project, { format: 'mp3', quality: 128 })];
    expect(Buffer.compare(Buffer.from(a.file), Buffer.from(b.file))).toBe(0);
  });
});

it('un fragmento solo trae su audio, sin el vecino con el que se funde ni los fades generales', async () => {
  const project = { ...projectOf({ ...clip, end: 60_000, id: 'b', sourceId: 'other' }, { ...clip, start: 20_000, crossfade: 30_000, gainDb: -6, fadeOut: 9000 }, { ...clip, id: 'c', sourceId: 'other', crossfade: 20_000 }), fadeIn: 50_000, fadeOut: 90_000 };
  const { left, frames } = await roundTrip(soloProject(project, 'a'), { format: 'wav', quality: 24 });
  expect(frames).toBe(FRAMES - 20_000);
  const expected = (await renderProject(projectOf({ ...clip, start: 20_000, gainDb: -6, fadeOut: 9000 }), songs)).left;
  expect(maxDifference(left, expected)).toBeLessThan(1 / 32768);
});

it('sin nada que suene no hay archivo', async () => {
  await expect(roundTrip(projectOf(), { format: 'wav', quality: 16 })).rejects.toMatchObject({ code: 'empty' });
});

it('se puede cancelar', async () => {
  const controller = new AbortController();
  const write = vi.fn(() => controller.abort());
  const job = writeExport({ renderer: rendererOf(projectOf(clip), songs), encoder: createWavEncoder(16), write, signal: controller.signal });
  await expect(job).rejects.toMatchObject({ name: 'ExportError', code: 'aborted' });
  expect(write).toHaveBeenCalledTimes(1);
});

it('compartir distingue cancelar de fallar', async () => {
  const file = new File(['x'], 'x.mp3');
  const share = vi.fn();
  vi.stubGlobal('navigator', { share, canShare: () => true });
  expect(canShareFile(file)).toBe(true);
  share.mockResolvedValueOnce(undefined);
  expect(await shareFile(file)).toBe('shared');
  share.mockRejectedValueOnce(new DOMException('', 'AbortError'));
  expect(await shareFile(file)).toBe('cancelled');
  share.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
  await expect(shareFile(file)).rejects.toThrow();
  vi.stubGlobal('navigator', {});
  expect(canShareFile(file)).toBe(false);
});
