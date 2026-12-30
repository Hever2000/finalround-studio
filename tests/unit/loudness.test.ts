import { describe, expect, it, vi } from 'vitest';
import { integratedLoudness, normalizationGainDb } from '@/domain/loudness';
import type { SourceAnalysis } from '@/domain/project';
import { splitAt } from '@/domain/operations';
import { randomizer } from '../helpers/random';
import { clipOf, projectOf } from '../helpers/projects';

type Biquad = { b: [number, number, number]; a: [number, number, number] };

/** Los dos filtros K de BS.1770-4 a 48 kHz (tablas 1 y 2 de la norma). */
const K_WEIGHTING: Biquad[] = [
  { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [1, -1.69065929318241, 0.73248077421585] },
  { b: [1, -2, 1], a: [1, -1.99004745483398, 0.99007225036621] },
];

/** Ganancia de potencia |H(f)|² de los filtros K. */
function kWeightingPower(frequency: number): number {
  const omega = (2 * Math.PI * frequency) / 48_000;
  const power = ([c0, c1, c2]: [number, number, number]) =>
    (c0 + c1 * Math.cos(omega) + c2 * Math.cos(2 * omega)) ** 2 + (c1 * Math.sin(omega) + c2 * Math.sin(2 * omega)) ** 2;
  return K_WEIGHTING.reduce((total, { b, a }) => total * (power(b) / power(a)), 1);
}

/** Bloques de un seno: media cuadrática amplitud²/2 por canal, con la ponderación K. */
const sine = (seconds: number, { amplitude = 1, channels = 2 } = {}) =>
  new Float32Array(seconds * 10).fill(((amplitude ** 2 / 2) * kWeightingPower(997)) * channels);

/** Bloques de una señal que mide `lufs`. */
const level = (lufs: number, seconds: number) => new Float32Array(seconds * 10).fill(10 ** ((lufs + 0.691) / 10));

const join = (...parts: Float32Array[]) => new Float32Array(parts.flatMap((part) => [...part]));

describe('integratedLoudness', () => {
  it('un seno de 997 Hz a 0 dBFS mide -3,01 LUFS en un canal y 0 en dos', () => {
    // El valor de un canal es el que da la propia norma para calibrar.
    expect(integratedLoudness(sine(5, { channels: 1 }))).toBeCloseTo(-3.01, 1);
    expect(integratedLoudness(sine(5))).toBeCloseTo(0, 1);
    expect(integratedLoudness(sine(5, { amplitude: 0.1 }))).toBeCloseTo(-20, 1);
  });

  it('las partes 10 LU más bajas no cuentan (EBU Tech 3341, caso 3)', () => {
    expect(integratedLoudness(join(level(-36, 10), level(-23, 60), level(-36, 10)))).toBeCloseTo(-23, 1);
  });

  it('el silencio tampoco (EBU Tech 3341, caso 4)', () => {
    const blocks = join(level(-72, 10), level(-36, 10), level(-23, 60), level(-36, 10), level(-72, 10));
    expect(integratedLoudness(blocks)).toBeCloseTo(-23, 1);
  });

  it('mide solo los bloques pedidos', () => {
    const blocks = join(level(-10, 5), level(-20, 5));
    expect(integratedLoudness(blocks, 0, 50)).toBeCloseTo(-10, 3);
    expect(integratedLoudness(blocks, 50, 100)).toBeCloseTo(-20, 3);
    expect(integratedLoudness(blocks, 50, 9999)).toBeCloseTo(-20, 3);
  });

  it('sin una ventana entera, o en silencio, es -Infinity', () => {
    expect(integratedLoudness(level(-10, 0.3))).toBe(-Infinity);
    expect(integratedLoudness(new Float32Array(100))).toBe(-Infinity);
  });
});

const toLufs = (energy: number) => -0.691 + 10 * Math.log10(energy);
const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** La norma escrita al pie de la letra, sin cuidar la velocidad: contra esto se compara. */
function reference(spans: readonly Float32Array[]): number {
  const windows = spans.flatMap((blocks) => Array.from({ length: Math.max(0, blocks.length - 3) }, (_, i) => average([...blocks.subarray(i, i + 4)])));
  const audible = windows.filter((energy) => toLufs(energy) > -70);
  if (audible.length === 0) return -Infinity;
  const threshold = toLufs(average(audible)) - 10;
  return toLufs(average(audible.filter((energy) => toLufs(energy) > threshold)));
}

/** Pasajes de volumen muy distinto, con silencios. */
function randomSong(seed: number, blocks: number): Float32Array {
  const { between } = randomizer(seed);
  let lufs = -20;
  return Float32Array.from({ length: blocks }, (_, i) => {
    if (i % 25 === 0) lufs = between(-85, -5);
    return between(0, 9) === 0 ? 0 : 10 ** ((lufs + between(-30, 30) / 10) / 10);
  });
}

it('mide lo mismo que la norma escrita al pie de la letra', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const blocks = randomSong(seed, seed * 3);
    const expected = reference([blocks]);
    const measured = integratedLoudness(blocks);
    if (expected === -Infinity) expect(measured).toBe(-Infinity);
    else expect(Math.abs(measured - expected), `caso ${seed}`).toBeLessThan(1e-9);
  }
});

const S = 44_100;
const analysis = (id: string, loudnessBlocks: Float32Array): Record<string, SourceAnalysis> => ({
  [`src-${id}`]: { sourceId: `src-${id}`, peaksPerSecond: 100, peaks: new Int8Array(), loudnessBlocks, peak: 1 },
});
const normalized = (...clips: Parameters<typeof projectOf>) => ({ ...projectOf(...clips), normalize: true });

describe('normalizationGainDb', () => {
  it('lleva cada canción a -14 LUFS', () => {
    const project = normalized(clipOf('a', 10 * S), clipOf('b', 10 * S));
    const gains = normalizationGainDb(project, { ...analysis('a', level(-8, 10)), ...analysis('b', level(-20, 10)) });
    expect(gains['src-a']).toBeCloseTo(-6, 3);
    expect(gains['src-b']).toBeCloseTo(6, 3);
  });

  it('cortar una canción no cambia su ganancia', () => {
    const analyses = analysis('a', join(level(-20, 10), level(-12, 10)));
    const project = normalized(clipOf('a', 20 * S));
    const cut = splitAt(project, 10 * S);
    expect(cut.clips).toHaveLength(2);
    expect(normalizationGainDb(cut, analyses)['src-a']).toBeCloseTo(normalizationGainDb(project, analyses)['src-a']!, 6);
  });

  it('con varias partes de una canción, las mide juntas', () => {
    const blocks = randomSong(4, 600);
    const project = normalized(...[[400, 500], [30, 90], [80, 200]].map(([from, to], i) => clipOf(String(i), to! * 4410, { sourceId: 'src-a', start: from! * 4410 })));
    const expected = -14 - reference([blocks.subarray(30, 200), blocks.subarray(400, 500)]);
    expect(Math.abs(normalizationGainDb(project, analysis('a', blocks))['src-a']! - expected)).toBeLessThan(1e-9);
  });

  it('no vuelve a medir si se usan las mismas partes, y sí cuando cambian', () => {
    const blocks = join(level(-20, 10), level(-12, 10));
    const analyses = analysis('a', blocks);
    const project = normalized(clipOf('a', 10 * S));
    const read = vi.spyOn(Math, 'log10');
    const first = normalizationGainDb(project, analyses);
    expect(read).toHaveBeenCalled();
    read.mockClear();
    // Otra copia del análisis, como la que arma cada pantalla, con los mismos datos adentro.
    const louder = { ...project, clips: project.clips.map((clip) => ({ ...clip, gainDb: 3, fadeIn: 500 })) };
    expect(normalizationGainDb(louder, { 'src-a': { ...analyses['src-a']! } })).toEqual(first);
    expect(read).not.toHaveBeenCalled();
    const longer = normalized(clipOf('a', 20 * S));
    expect(normalizationGainDb(longer, analyses)).not.toEqual(first);
    expect(normalizationGainDb(project, analyses)).toEqual(first);
    // La misma canción, medida de nuevo.
    expect(normalizationGainDb(project, analysis('a', level(-16, 20)))['src-a']).toBeCloseTo(2, 3);
  });

  it('mide solo lo que el proyecto usa', () => {
    const analyses = analysis('a', join(level(-20, 10), level(-12, 10)));
    expect(normalizationGainDb(normalized(clipOf('a', 10 * S)), analyses)['src-a']).toBeCloseTo(6, 3);
    expect(normalizationGainDb(normalized(clipOf('a', 20 * S, { start: 10 * S })), analyses)['src-a']).toBeCloseTo(-2, 3);
  });

  it('un fragmento más corto que una ventana igual se mide', () => {
    const project = normalized(clipOf('a', 9.9 * S, { start: 9.8 * S }));
    expect(normalizationGainDb(project, analysis('a', level(-20, 10)))['src-a']).toBeCloseTo(6, 3);
  });

  it('se queda en los límites y no toca el silencio', () => {
    const project = normalized(clipOf('a', 10 * S), clipOf('b', 10 * S), clipOf('c', 10 * S));
    const analyses = { ...analysis('a', level(-50, 10)), ...analysis('b', level(15, 10)), ...analysis('c', new Float32Array(100)) };
    expect(normalizationGainDb(project, analyses)).toEqual({ 'src-a': 12, 'src-b': -24, 'src-c': 0 });
  });

  it('sin normalizar, o sin análisis, es 0', () => {
    expect(normalizationGainDb(projectOf(clipOf('a', 10 * S)), analysis('a', level(-8, 10)))).toEqual({ 'src-a': 0 });
    expect(normalizationGainDb(normalized(clipOf('a', 10 * S)), {})).toEqual({ 'src-a': 0 });
  });
});
