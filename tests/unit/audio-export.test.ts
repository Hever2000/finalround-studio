import { describe, expect, it, vi } from 'vitest';
import { decodeFile } from '@/core/import/decodeFile';
import { canShareFile, estimateExportSize, exportProject, shareFile, type ExportFormat } from '@/core/export';
import { createMp3Encoder } from '@/core/export/mp3Encoder';
import { createWavEncoder } from '@/core/export/wavEncoder';
import { writeExport } from '@/core/export/writeExport';
import { soloProject } from '@/domain/operations';
import type { Project } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { dominantFrequency, maxDifference, mp3Module, noise, peakOf, RATE, rendererOf, renderProject, rms, sine, toPcm } from '../helpers/audioSignals';
import { stubLocks } from '../helpers/fakeBrowser';
import { stubOpfs } from '../helpers/fakeOpfs';
import { clipOf, projectOf } from '../helpers/projects';

const FRAMES = 4 * RATE;
const tone = sine(FRAMES, 440, 0.5).map((v, i) => v + 0.02 * Math.sin(i * i));
const songs = { song: toPcm(tone), other: toPcm(noise(FRAMES, 0.3)) };
const clip = clipOf('a', FRAMES, { sourceId: 'song' });

/** Las muestras de un WAV de 16 bits propio, intercaladas. */
const samplesOf = (file: Uint8Array) => new Int16Array(file.slice(44).buffer);
const isSame = (a: Int16Array, b: Int16Array) => Buffer.compare(Buffer.from(a.buffer), Buffer.from(b.buffer)) === 0;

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

/** Lo que queda en un canal del WAV de 16 bits. */
function encode(samples: Float32Array<ArrayBuffer>): Int16Array {
  const bytes = createWavEncoder(16).encode({ left: samples, right: samples });
  return new Int16Array(bytes.buffer).filter((_, i) => i % 2 === 0);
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

  it('una canción sin cambios sale de 16 bits idéntica, muestra por muestra', async () => {
    const { file } = await roundTrip(projectOf(clip), { format: 'wav', quality: 16 });
    expect(isSame(samplesOf(file), songs.song)).toBe(true);
    // Cortada y con un volumen que no la toca, también.
    const cut = await roundTrip(projectOf({ ...clip, end: 70_001 }, { ...clip, id: 'b', start: 70_001 }), { format: 'wav', quality: 16 });
    expect(isSame(samplesOf(cut.file), songs.song)).toBe(true);
  });

  it('los valores de 16 bits, hasta los extremos, no llevan ruido, y lo demás sí', () => {
    const exact = Int16Array.from({ length: 65_536 }, (_, i) => i - 32_768);
    expect(isSame(encode(Float32Array.from(exact, (value) => value / 32_768)), exact)).toBe(true);
    expect([...encode(new Float32Array([1, -1, 1.5, -1.5]))]).toEqual([32_767, -32_768, 32_767, -32_768]);
    // Entre dos valores: sin ruido daría siempre lo mismo.
    const between = encode(new Float32Array(10_000).fill(100.25 / 32_768));
    expect(new Set(between).size).toBeGreaterThan(2);
    expect(between.reduce((sum, value) => sum + value, 0) / between.length).toBeCloseTo(100.25, 1);
    expect(isSame(between, encode(new Float32Array(10_000).fill(100.25 / 32_768)))).toBe(true);
  });

  it('lo que baja el limitador lleva ruido, y al soltar vuelve a ser idéntico', async () => {
    const loud = songs.song.slice();
    loud.fill(-32_768, 2 * 20_000, 2 * 20_100);
    const file = new Uint8Array(44 + FRAMES * 4);
    await writeExport({ renderer: rendererOf(projectOf(clip), { song: loud }), encoder: createWavEncoder(16), write: (part, at) => void file.set(part, at) });
    const out = samplesOf(file);
    // El techo más el ruido.
    expect(Math.min(...out.subarray(2 * 20_000, 2 * 20_100))).toBeGreaterThanOrEqual(-Math.ceil(32_768 * 10 ** (-1 / 20)) - 1);
    expect(isSame(out.slice(0, 2 * 19_000), loud.slice(0, 2 * 19_000))).toBe(true);
    expect(isSame(out.slice(2 * 40_000), loud.slice(2 * 40_000))).toBe(true);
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

/** Contesta que terminó, sin escribir nada más que un archivo vacío. */
function stubWorker() {
  const files = stubOpfs();
  stubLocks();
  const created = vi.fn();
  vi.stubGlobal('Worker', class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor() {
      created();
    }
    postMessage({ request }: { request: { name: string } }) {
      files.set(request.name, { bytes: new Uint8Array(), lastModified: 0 });
      this.onmessage!({ data: { type: 'done', result: { frames: 1, bytes: 1 } } });
    }
    terminate() {}
  });
  return created;
}

describe('exportProject', () => {
  const options = { sources: [], analyses: [], fileName: 'Final' };

  it('un WAV de más de 4 GB no entra en el formato: lo dice antes de empezar', async () => {
    const created = stubWorker();
    // Seis horas: 5,7 GB en 24 bits y 3,8 GB en 16.
    const long = projectOf(clipOf('a', 15 * 60 * RATE, { repeat: 24 }));
    const frames = layoutProject(long).total;
    expect(estimateExportSize(frames, 'wav', 24)).toBeGreaterThan(2 ** 32);
    await expect(exportProject({ ...options, project: long, format: 'wav', quality: 24 })).rejects.toMatchObject({ name: 'ExportError', code: 'too-long' });
    expect(created).not.toHaveBeenCalled();
    for (const target of [{ format: 'wav', quality: 16 }, { format: 'mp3', quality: 320 }] as const) await exportProject({ ...options, ...target, project: long });
    expect(created).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['corto', 'Final: 2/3', 'Final 2 3.mp3'],
    ['de letras de tres bytes', '音'.repeat(100), `${'音'.repeat(83)}.mp3`],
    ['de emojis', `a${'🎵'.repeat(80)}`, `a${'🎵'.repeat(62)}.mp3`],
    ['que se corta en un espacio', `${'a'.repeat(250)} b`, `${'a'.repeat(250)}.mp3`],
  ])('un nombre %s entra en lo que acepta el sistema', async (_name, fileName, expected) => {
    stubWorker();
    const { file } = await exportProject({ ...options, fileName, project: projectOf(clip), format: 'mp3', quality: 320 });
    expect(file.name).toBe(expected);
    expect(new TextEncoder().encode(file.name).length).toBeLessThanOrEqual(255);
  });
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
