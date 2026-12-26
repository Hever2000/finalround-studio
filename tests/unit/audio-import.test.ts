import { describe, expect, it, vi } from 'vitest';
import { dbToGain } from '@/core/audio/pcm';
import { Analyzer } from '@/core/import/analyzer';
import { decodeFile, type DecodedFile } from '@/core/import/decodeFile';
import { importToStorage } from '@/core/import/importToStorage';
import { Resampler } from '@/core/import/resampler';
import { openPcmReader } from '@/core/storage';
import { integratedLoudness } from '@/domain/loudness';
import { concat, id3Tag, mp3File, wavFile, type WavEncoding } from '../helpers/audioFiles';
import { dominantFrequency, maxDifference, noise, RATE, rms, sine, toneAmplitude, toPcm } from '../helpers/audioSignals';
import { stubOpfs } from '../helpers/fakeOpfs';

interface Imported extends DecodedFile {
  left: Float32Array;
  right: Float32Array;
  pcm: Int16Array;
}

async function importBytes(...parts: Uint8Array<ArrayBuffer>[]): Promise<Imported> {
  const written: Int16Array[] = [];
  const decoded = await decodeFile(new Blob(parts), { write: (samples) => written.push(samples) });
  const pcm = Int16Array.from(written.flatMap((samples) => [...samples]));
  const channel = (index: number) => Float32Array.from({ length: pcm.length / 2 }, (_, i) => pcm[i * 2 + index]! / 32768);
  expect(pcm.length).toBe(decoded.frames * 2);
  return { ...decoded, pcm, left: channel(0), right: channel(1) };
}

const left = noise(20_000, 0.5, 1);
const right = noise(20_000, 0.5, 2);

describe('WAV', () => {
  it.each<[WavEncoding, number]>([['u8', 0.009], ['s16', 0], ['s24', 2e-5], ['s32', 2e-5], ['f32', 2e-5], ['f64', 2e-5]])('lee %s', async (encoding, tolerance) => {
    const audio = await importBytes(wavFile([left, right], { encoding }));
    expect(audio).toMatchObject({ format: 'wav', frames: 20_000, originalSampleRate: RATE, originalChannels: 2 });
    const reference = encoding === 's16' ? toPcm(left, right) : null;
    if (reference) expect(audio.pcm).toEqual(reference);
    expect(maxDifference(audio.left, left)).toBeLessThanOrEqual(tolerance || 2e-5);
    expect(maxDifference(audio.right, right)).toBeLessThanOrEqual(tolerance || 2e-5);
  });

  it('mono suena en los dos canales y con más de dos usa los frontales', async () => {
    const mono = await importBytes(wavFile([left]));
    expect(mono).toMatchObject({ frames: 20_000, originalChannels: 1 });
    expect(mono.pcm).toEqual(toPcm(left));
    const surround = await importBytes(wavFile([left, right, noise(20_000), noise(20_000), noise(20_000), noise(20_000)], { extensible: true, encoding: 's24' }));
    expect(surround).toMatchObject({ frames: 20_000, originalChannels: 6 });
    expect(maxDifference(surround.right, right)).toBeLessThan(2e-5);
  });

  it('saltea bloques desconocidos, también los de tamaño impar', async () => {
    const audio = await importBytes(wavFile([left, right], { extraChunks: [{ tag: 'LIST', bytes: 33 }, { tag: 'bext', bytes: 602 }], trailing: 50 }));
    expect(audio.pcm).toEqual(toPcm(left, right));
  });

  it.each([0, 0xffffffff, 900_000])('con un tamaño declarado de %s lee hasta el final', async (declaredBytes) => {
    expect((await importBytes(wavFile([left, right], { declaredBytes }))).pcm).toEqual(toPcm(left, right));
  });

  it('descarta un último frame incompleto', async () => {
    expect((await importBytes(wavFile([left, right]).slice(0, -3))).frames).toBe(19_999);
  });

  it('un valor flotante inválido queda en silencio y uno excedido se recorta', async () => {
    const samples = Float32Array.from([0.5, NaN, 3, -3, 0.25]);
    expect([...(await importBytes(wavFile([samples], { encoding: 'f32' }))).left]).toEqual([0.5, 0, 32767 / 32768, -1, 0.25]);
  });
});

describe('MP3', () => {
  const tone = sine(RATE * 3, 440, 0.4).map((v, i) => v + noise(1, 0.02, i)[0]!);

  it('decodifica con la nota y el nivel originales', async () => {
    const audio = await importBytes(await mp3File([tone, tone], { bitrate: 320 }));
    expect(audio).toMatchObject({ format: 'mp3', originalSampleRate: RATE, originalChannels: 2 });
    expect(Math.abs(audio.frames - tone.length)).toBeLessThan(3000);
    expect(dominantFrequency(audio.left, 20_000)).toBeCloseTo(440, 0);
    expect(rms(audio.left, 20_000, 100_000)).toBeCloseTo(rms(tone, 20_000, 100_000), 2);
  });

  it('una etiqueta con imagen, más grande que la búsqueda, no cambia nada', async () => {
    const file = await mp3File([tone]);
    const plain = await importBytes(file);
    const tagged = await importBytes(id3Tag(400_000), file, concat([new TextEncoder().encode('TAG'), new Uint8Array(125)]));
    expect(plain.originalChannels).toBe(1);
    expect(tagged.pcm.length).toBe(plain.pcm.length);
    expect(Buffer.compare(Buffer.from(tagged.pcm.buffer), Buffer.from(plain.pcm.buffer))).toBe(0);
  });

  it('convierte otras frecuencias', async () => {
    const audio = await importBytes(await mp3File([sine(48_000 * 3, 440, 0.4, 48_000)], { rate: 48_000 }));
    expect(audio.originalSampleRate).toBe(48_000);
    expect(Math.abs(audio.frames - RATE * 3)).toBeLessThan(3000);
    expect(dominantFrequency(audio.left, 20_000)).toBeCloseTo(440, 0);
  });
});

const text = (value: string) => new TextEncoder().encode(value);

describe('archivos que no sirven', () => {
  it.each<[string, Uint8Array<ArrayBuffer>, string]>([
    ['vacío', new Uint8Array(), 'empty'],
    ['un WAV sin audio', wavFile([new Float32Array()]), 'empty'],
    ['un M4A', concat([new Uint8Array([0, 0, 0, 32]), text('ftypM4A '), new Uint8Array(5000)]), 'unsupported'],
    ['texto', text('hola '.repeat(2000)), 'unsupported'],
    ['un WAV cortado antes del audio', wavFile([left]).slice(0, 30), 'corrupt'],
    ['un WAV comprimido', wavFile([left]).with(20, 0x55) as Uint8Array<ArrayBuffer>, 'unsupported'],
  ])('%s', async (_name, bytes, code) => {
    await expect(importBytes(bytes)).rejects.toMatchObject({ name: 'ImportError', code });
  });

  it('se puede cancelar', async () => {
    const controller = new AbortController();
    const write = vi.fn(() => controller.abort());
    const file = new Blob([wavFile([noise(400_000), noise(400_000)])]);
    await expect(decodeFile(file, { write, signal: controller.signal })).rejects.toMatchObject({ code: 'aborted' });
    expect(write).toHaveBeenCalledTimes(1);
  });
});

function resample(input: Float32Array, rate: number, chunk = 5000): Float32Array {
  const resampler = new Resampler(rate);
  const output: Float32Array[] = [];
  for (let i = 0; i < input.length; i += chunk) {
    const part = input.slice(i, i + chunk);
    output.push(resampler.process({ left: part, right: part }).left);
  }
  output.push(resampler.finish().left);
  return Float32Array.from(output.flatMap((part) => [...part]));
}

/** En dB, respecto de un tono que pasa entero. */
const passedLevel = (frequency: number, rate: number) => {
  const out = resample(sine(rate, frequency, 0.5, rate), rate);
  return 20 * Math.log10(rms(out, 1000, out.length - 1000) / rms(sine(RATE, 1000, 0.5)));
};

describe('Resampler', () => {
  it.each([8000, 22_050, 32_000, 44_099, 48_000, 96_000, 192_000])('desde %s Hz: largo exacto y sin demora', (rate) => {
    const frames = rate + 123;
    const out = resample(sine(frames, 1000, 0.5, rate), rate);
    expect(out.length).toBe(Math.round((frames * RATE) / rate));
    // En las puntas el filtro mezcla con el silencio de afuera.
    expect(maxDifference(out, sine(out.length, 1000, 0.5), 400, out.length - 400)).toBeLessThan(2e-4);
  });

  it('no depende de cómo llegue la entrada', () => {
    const input = noise(30_000);
    const reference = resample(input, 48_000, 30_000);
    for (const chunk of [1, 777]) expect(Buffer.compare(Buffer.from(resample(input, 48_000, chunk).buffer), Buffer.from(reference.buffer))).toBe(0);
  });

  it('conserva hasta 20 kHz y elimina lo que no entra', () => {
    for (const rate of [48_000, 96_000]) {
      for (const frequency of [50, 5000, 15_000, 19_900]) expect(Math.abs(passedLevel(frequency, rate))).toBeLessThan(0.05);
    }
    expect(passedLevel(24_300, 96_000)).toBeLessThan(-80);
    expect(passedLevel(30_000, 96_000)).toBeLessThan(-90);
  });

  it('un tono sube de frecuencia sin imágenes', () => {
    const out = resample(sine(22_050, 9000, 0.5, 22_050), 22_050);
    expect(toneAmplitude(out, 9000, 1000, 40_000)).toBeCloseTo(0.5, 2);
    expect(toneAmplitude(out, 22_050 - 9000, 1000, 40_000)).toBeLessThan(5e-5);
  });
});

function analyze(a: Float32Array, b = a, chunk = 10_000) {
  const analyzer = new Analyzer();
  const pcm = toPcm(a, b);
  for (let i = 0; i < pcm.length; i += chunk) analyzer.add(pcm.subarray(i, i + chunk));
  return analyzer.finish();
}

describe('Analyzer', () => {
  it('mide las señales de referencia de BS.1770', () => {
    const silence = new Float32Array(RATE * 5);
    // 997 Hz a 0 dBFS en un solo canal: -3,01 LUFS. En los dos: el nivel de pico.
    expect(integratedLoudness(analyze(sine(RATE * 5, 997, 0.99999), silence).loudnessBlocks)).toBeCloseTo(-3.01, 1);
    expect(integratedLoudness(analyze(sine(RATE * 5, 997, dbToGain(-23))).loudnessBlocks)).toBeCloseTo(-23, 1);
    // Valor de la curva K publicada para 48 kHz: el filtro de graves atenúa ~1,1 dB más a 100 Hz.
    const low = integratedLoudness(analyze(sine(RATE * 5, 100, dbToGain(-20))).loudnessBlocks);
    expect(low).toBeGreaterThan(-22.5);
    expect(low).toBeLessThan(-21);
  });

  it('guarda un par de picos cada 10 ms, del canal más fuerte', () => {
    const a = new Float32Array(1000);
    const b = new Float32Array(1000);
    a[10] = 0.5;
    b[20] = -0.25;
    b[500] = -1;
    a[999] = 0.1;
    const { peaks, peaksPerSecond, peak } = analyze(a, b, 14);
    expect(peaksPerSecond).toBe(100);
    expect([...peaks]).toEqual([0, 64, -127, 0, 0, 13].map((v) => v + 0));
    expect(peak).toBe(1);
  });

  it('descarta el último bloque de volumen si está incompleto', () => {
    expect(analyze(new Float32Array(4410 * 3 + 100)).loudnessBlocks.length).toBe(3);
  });
});

describe('importToStorage', () => {
  it('guarda el PCM y avisa el progreso', async () => {
    stubOpfs();
    const onProgress = vi.fn();
    const long = noise(200_000);
    const decoded = await importToStorage(new Blob([wavFile([long, long])]), 'song', { onProgress });
    expect(decoded.frames).toBe(200_000);
    const reader = await openPcmReader('song');
    expect(Buffer.compare(Buffer.from((await reader.read(0, 200_000)).buffer), Buffer.from(toPcm(long).buffer))).toBe(0);
    expect(onProgress.mock.calls.length).toBeGreaterThan(2);
    expect(onProgress.mock.lastCall).toEqual([1]);
  });

  it('si se llena el disco o se cancela, no deja nada', async () => {
    const full = stubOpfs({ capacity: 5000 });
    const file = new Blob([wavFile([left, right])]);
    await expect(importToStorage(file, 'song', {})).rejects.toMatchObject({ code: 'quota' });
    expect(full.size).toBe(0);
    const files = stubOpfs();
    await expect(importToStorage(file, 'song', { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'aborted' });
    expect(files.size).toBe(0);
  });

  it('avisa antes de escribir si no hay lugar, y si no hay almacenamiento', async () => {
    const files = stubOpfs();
    Object.assign(navigator.storage, { estimate: async () => ({ usage: 900, quota: 1000 }) });
    const file = new Blob([wavFile([left, right])]);
    await expect(importToStorage(file, 'song', {})).rejects.toMatchObject({ code: 'quota' });
    expect(files.size).toBe(0);
    vi.stubGlobal('navigator', {});
    await expect(importToStorage(file, 'song', {})).rejects.toMatchObject({ code: 'storage-unavailable' });
  });
});
