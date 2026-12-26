import { describe, expect, it } from 'vitest';
import { dbToGain, type StereoBlock } from '@/core/audio/pcm';
import { Analyzer } from '@/core/import/analyzer';
import { CEILING } from '@/core/render/limiter';
import { CUT_FADE, GAIN_RAMP } from '@/core/render/plan';
import { integratedLoudness, normalizationGainDb, TARGET_LUFS } from '@/domain/loudness';
import { setGap, splitAt, updateClip } from '@/domain/operations';
import type { Clip, Project } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { dominantFrequency, firstDifference, maxDifference, noise, peakOf, RATE, renderAll, rendererOf, renderProject, rms, sine, toneAmplitude, toPcm } from '../helpers/audioSignals';
import { clipOf, projectOf } from '../helpers/projects';

/** `toEqual` tarda segundos con audios enteros. */
function expectSame(actual: Float32Array | StereoBlock, expected: Float32Array | StereoBlock): void {
  if (actual instanceof Float32Array && expected instanceof Float32Array) {
    expect(actual.length).toBe(expected.length);
    expect(firstDifference(actual, expected)).toBe(-1);
  } else if (!(actual instanceof Float32Array) && !(expected instanceof Float32Array)) {
    expectSame(actual.left, expected.left);
    expectSame(actual.right, expected.right);
  }
}

const SECONDS = 6;
const FRAMES = SECONDS * RATE;
const left = noise(FRAMES, 0.3, 1);
const right = noise(FRAMES, 0.3, 2);
const song = toPcm(left, right);
const songs = { song };
const clip = (patch: Partial<Clip> = {}): Clip => clipOf(patch.id ?? 'a', FRAMES, { sourceId: 'song', ...patch });
const steady = (value: number, frames = FRAMES) => toPcm(new Float32Array(frames).fill(value));
/** Lo guardado es Int16: se compara contra lo que de verdad se leyó. */
const original = (pcm: Int16Array, from = 0, to = pcm.length / 2) => Float32Array.from({ length: to - from }, (_, i) => pcm[(from + i) * 2]! / 32768);

describe('copia', () => {
  it('sin cambios, la salida es la canción bit a bit', async () => {
    const out = await renderProject(projectOf(clip()), songs);
    expectSame(out.left, original(song));
    expect(out.right[1000]).toBe(song[2001]! / 32768);
  });

  it('no depende del tamaño de los pedidos', async () => {
    const project = projectOf(clip({ speed: 0.8, semitones: 2, fadeIn: 9000 }), clip({ id: 'b', start: 5000, crossfade: 20_000 }));
    const reference = await renderAll(rendererOf(project, songs));
    for (const size of [777, 50_000]) expectSame(await renderAll(rendererOf(project, songs), size), reference);
  });
});

const cutProject = (project: Project) => [60_000, 100_001, 170_333].reduce((cut, t) => splitAt(cut, t), project);

describe('cortes', () => {
  it('cortar no cambia ni un bit', async () => {
    const whole = projectOf(clip({ fadeIn: 5000, fadeOut: 8000, gainDb: -3 }));
    const cut = cutProject(whole);
    expect(cut.clips).toHaveLength(4);
    expectSame(await renderProject(cut, songs), await renderProject(whole, songs));
  });

  it.each([{ speed: 0.75 }, { speed: 1.25 }, { semitones: 3 }])('tampoco con %o', async (patch) => {
    const whole = projectOf(clip(patch));
    const a = await renderProject(whole, songs);
    const b = await renderProject(cutProject(whole), songs);
    // Cada parte redondea su duración: el total puede variar en algún frame.
    const common = Math.min(a.left.length, b.left.length);
    expect(Math.abs(a.left.length - b.left.length)).toBeLessThanOrEqual(3);
    expectSame(b.left.slice(0, common), a.left.slice(0, common));
  });

  it('cortar un loop tampoco cambia nada', async () => {
    const whole = projectOf(clip({ start: 20_000, end: 60_000, repeat: 4 }));
    const cut = splitAt(splitAt(whole, 55_000), 130_000);
    expect(cut.clips.length).toBeGreaterThan(4);
    expectSame(await renderProject(cut, songs), await renderProject(whole, songs));
  });

  it('un corte directo entre partes distintas baja a cero sin mover nada', async () => {
    const songsOf = { song: steady(0.5) };
    const project = projectOf(clip({ start: 1000, end: 50_000 }), clip({ id: 'b', start: 70_000, end: 100_000 }));
    const { left: out } = await renderProject(project, songsOf);
    expect(out.length).toBe(79_000);
    expect(out[48_999]).toBe(0);
    expect(out[49_000]).toBe(0);
    expect(out[49_000 - CUT_FADE - 1]).toBe(0.5);
    expect(out[49_000 + CUT_FADE]).toBe(0.5);
  });
});

const measure = (pcm: Int16Array) => {
  const analyzer = new Analyzer();
  analyzer.add(pcm);
  return { sourceId: 'song', ...analyzer.finish() };
};

describe('volumen', () => {
  it('suma normalización, clip y general', async () => {
    const project = { ...projectOf(clip({ gainDb: -4 })), gainDb: -3 };
    const { left: out } = await renderProject(project, songs, { song: 2 });
    expect(maxDifference(out, original(song).map((v) => v * dbToGain(-5)))).toBeLessThan(1e-6);
  });

  it('una canción normalizada mide lo que se busca', async () => {
    const quiet = toPcm(noise(FRAMES, 0.05));
    const project = { ...projectOf(clip()), normalize: true };
    const { left: out, right: outRight } = await renderProject(project, { song: quiet }, normalizationGainDb(project, { song: measure(quiet) }));
    expect(integratedLoudness(measure(toPcm(out, outRight)).loudnessBlocks)).toBeCloseTo(TARGET_LUFS, 1);
  });

  it('silenciar una parte deja cero exacto y no toca el resto', async () => {
    const cut = splitAt(splitAt(projectOf(clip()), 50_000), 90_000);
    const project = updateClip(cut, cut.clips[1]!.id, { muted: true });
    const { left: out } = await renderProject(project, songs);
    const reference = original(song);
    expectSame(out.slice(0, 50_000), reference.slice(0, 50_000));
    expect(peakOf(out.slice(50_000 + GAIN_RAMP, 90_000))).toBe(0);
    expectSame(out.slice(90_000 + GAIN_RAMP), reference.slice(90_000 + GAIN_RAMP));
  });

  it('entre partes contiguas el volumen cambia en una rampa', async () => {
    const cut = splitAt(projectOf(clip()), 50_000);
    const project = updateClip(cut, cut.clips[1]!.id, { gainDb: -12 });
    const { left: out } = await renderProject(project, { song: steady(0.5) });
    let step = 0;
    for (let i = 49_000; i < 51_000; i += 1) step = Math.max(step, Math.abs(out[i]! - out[i - 1]!));
    expect(step).toBeLessThan(0.004);
    expect(out[50_000 + GAIN_RAMP]).toBeCloseTo(0.5 * dbToGain(-12), 6);
  });

  it('los fades llegan a cero exacto y pasan por la mitad', async () => {
    const { left: out } = await renderProject(projectOf(clip({ fadeIn: 10_000, fadeOut: 20_000 })), { song: steady(0.5) });
    expect(out[0]).toBe(0);
    expect(out[5000]).toBeCloseTo(0.25, 5);
    expect(out[10_000]).toBe(0.5);
    expect(out[FRAMES - 1 - 10_000]).toBeCloseTo(0.25, 5);
    expect(out.at(-1)).toBe(0);
  });

  it('un fade pegado a una parte contigua no chasquea', async () => {
    const [a, b] = splitAt(projectOf(clip()), 100_000).clips;
    for (const clips of [[a!, { ...b!, fadeIn: 5000 }], [{ ...a!, fadeOut: 5000 }, b!]]) {
      const { left: out } = await renderProject(projectOf(...clips), { song: steady(0.5) });
      let step = 0;
      for (let i = 1; i < out.length; i += 1) step = Math.max(step, Math.abs(out[i]! - out[i - 1]!));
      expect(step).toBeLessThan(0.02);
    }
  });

  it('los fades generales cubren todo el proyecto', async () => {
    const project = { ...projectOf(clip({ end: 60_000 }), clip({ id: 'b', start: 60_000 })), fadeIn: 1000, fadeOut: 100_000 };
    const { left: out } = await renderProject(project, { song: steady(0.5) });
    expect(out[500]).toBeCloseTo(0.25, 5);
    expect(out[FRAMES - 1 - 50_000]).toBeCloseTo(0.25, 5);
  });
});

describe('velocidad y tono', () => {
  const tone = { song: toPcm(sine(FRAMES, 440)) };

  it.each([0.5, 0.75, 1.25, 2])('a velocidad %s dura lo justo y conserva la nota', async (speed) => {
    const { left: out } = await renderProject(projectOf(clip({ speed })), tone);
    expect(out.length).toBe(Math.round(FRAMES / speed));
    expect(dominantFrequency(out, 40_000)).toBeCloseTo(440, 0);
    // Los bordes también suenan.
    expect(rms(out, out.length - 441)).toBeGreaterThan(0.1);
  });

  it.each([-5, 3, 12])('con %s semitonos dura lo mismo y cambia la nota', async (semitones) => {
    const { left: out } = await renderProject(projectOf(clip({ semitones })), tone);
    expect(out.length).toBe(FRAMES);
    const cents = 1200 * Math.log2(dominantFrequency(out, 40_000) / (440 * 2 ** (semitones / 12)));
    expect(Math.abs(cents)).toBeLessThan(10);
  });

  it('los golpes caen donde corresponde', async () => {
    const clicks = new Float32Array(FRAMES);
    const at = [44_100, 100_000, 180_000];
    for (const position of at) for (let i = 0; i < 32; i += 1) clicks[position + i] = (i % 2 ? -0.5 : 0.5) * (1 - i / 32);
    const speed = 0.75;
    const { left: out } = await renderProject(projectOf(clip({ speed })), { song: toPcm(clicks) });
    for (const position of at) {
      const expected = Math.round(position / speed);
      const window = out.slice(expected - 4000, expected + 4000).map(Math.abs);
      const found = expected - 4000 + window.indexOf(peakOf(window));
      expect(Math.abs(found - expected)).toBeLessThan(0.003 * RATE);
    }
  });
});

describe('loops', () => {
  it('repite el tramo exacto y mezcla solo la costura', async () => {
    const { left: out } = await renderProject(projectOf(clip({ start: 20_000, end: 60_000, repeat: 3 })), songs);
    expect(out.length).toBe(120_000);
    const loop = original(song, 20_000, 60_000);
    expectSame(out.slice(100, 40_000), loop.slice(100));
    expectSame(out.slice(40_441, 80_000), loop.slice(441));
    // Ruido sin relación: la costura mantiene la potencia.
    expect(rms(out, 40_000, 40_441)).toBeCloseTo(rms(loop), 1);
  });

  it('un loop de ciclos enteros no se nota en la unión', async () => {
    const tone = sine(FRAMES, 441, 0.5);
    const { left: out } = await renderProject(projectOf(clip({ start: 10_000, end: 40_000, repeat: 4 })), { song: toPcm(tone) });
    const expected = Float32Array.from({ length: out.length }, (_, i) => tone[10_000 + (i % 30_000)]!);
    expect(maxDifference(out, expected, 100, out.length - 100)).toBeLessThan(1e-3);
  });

  it('se combina con la velocidad sin perder duración ni cortar el sonido', async () => {
    const tone = { song: toPcm(sine(FRAMES, 441)) };
    const { left: out } = await renderProject(projectOf(clip({ start: 10_000, end: 40_000, repeat: 5, speed: 0.8 })), tone);
    expect(out.length).toBe(187_500);
    for (let i = 5000; i < out.length - 5000; i += 1000) expect(rms(out, i, i + 1000)).toBeGreaterThan(0.18);
  });

  it('repetir varias partes juntas suena igual que repetirlas como una sola', async () => {
    const [before, looped, after] = splitAt(splitAt(projectOf(clip()), 60_000), 120_000).clips as [Clip, Clip, Clip];
    const single = projectOf(before, { ...looped, repeat: 3 }, after);
    const parts = splitAt(projectOf(looped), 30_000).clips;
    const group = projectOf(before, ...[0, 1, 2].flatMap((round) => parts.map((part) => ({ ...part, id: `${part.id}-${round}` }))), after);
    expectSame(await renderProject(group, songs), await renderProject(single, songs));
  });
});

describe('transiciones', () => {
  it('superpone los clips con potencia constante', async () => {
    const other = { song, other: toPcm(noise(FRAMES, 0.3, 9)) };
    const project = projectOf(clip({ end: 100_000 }), clipOf('b', 100_000, { sourceId: 'other', crossfade: 40_000 }));
    const { left: out } = await renderProject(project, other);
    expect(out.length).toBe(160_000);
    const level = rms(original(song));
    for (let i = 55_000; i < 105_000; i += 5000) expect(rms(out, i, i + 5000)).toBeCloseTo(level, 2);
    // El final corta la canción por la mitad: ahí hay un fade mínimo.
    expectSame(out.slice(100_000, -CUT_FADE), original(other.other, 40_000, 100_000 - CUT_FADE));
  });

  it('puede durar todo el clip', async () => {
    const project = projectOf(clip({ end: 50_000 }), clip({ id: 'b', end: 50_000, crossfade: 90_000 }));
    expect((await renderProject(project, songs)).left.length).toBe(50_000);
  });
});

describe('silencios', () => {
  const GAP = 20_000;
  const cut = splitAt(projectOf(clip({ gap: 5000 })), 105_000);
  const separated = setGap(cut, cut.clips[1]!.id, GAP);

  it('son cero exacto, y los fragmentos suenan como siempre', async () => {
    const reference = original(song);
    const { left: out } = await renderProject(separated, songs);
    expect(out.length).toBe(FRAMES + 5000 + GAP);
    expect(peakOf(out.slice(0, 5000))).toBe(0);
    expect(peakOf(out.slice(105_000, 105_000 + GAP))).toBe(0);
    expectSame(out.slice(5000, 105_000 - CUT_FADE), reference.slice(0, 100_000 - CUT_FADE));
    expectSame(out.slice(105_000 + GAP + CUT_FADE), reference.slice(100_000 + CUT_FADE));
  });

  it('en los bordes baja a cero, sin chasquido', async () => {
    const { left: out } = await renderProject(separated, { song: steady(0.5) });
    expect(out[104_999]).toBe(0);
    expect(out[105_000 + GAP]).toBe(0);
    let step = 0;
    for (let i = 100_000; i < 130_000; i += 1) step = Math.max(step, Math.abs(out[i]! - out[i - 1]!));
    expect(step).toBeLessThan(0.02);
  });

  it('sin silencio, dos partes separadas y vueltas a juntar suenan como la canción', async () => {
    const joined = setGap(separated, cut.clips[1]!.id, 0);
    expectSame(await renderProject(joined, songs), await renderProject(projectOf(clip({ gap: 5000 })), songs));
    expectSame(await renderProject(projectOf(clip({ gap: 0 })), songs), await renderProject(projectOf(clip()), songs));
  });

  it.each([{ speed: 0.8 }, { semitones: 3 }])('también con %o', async (patch) => {
    const project = projectOf(clip({ end: 100_000, ...patch }), clip({ id: 'b', start: 100_000, gap: GAP, ...patch }));
    const { items } = layoutProject(project);
    const { left: out } = await renderProject(project, songs);
    expect(peakOf(out.slice(items[0]!.end, items[1]!.start))).toBe(0);
    expect(rms(out, items[1]!.start + 1000, items[1]!.start + 9000)).toBeGreaterThan(0.1);
  });

  it('un silencio más corto que los fades del corte no los mezcla', async () => {
    const { left: out } = await renderProject(setGap(cut, cut.clips[1]!.id, 1), { song: steady(0.5) });
    expect([out[104_999], out[105_000], out[105_001]]).toEqual([0, 0, 0]);
  });

  it('empezar en un silencio, o justo en su borde, da lo mismo que desde el principio', async () => {
    const reference = await renderProject(separated, songs);
    for (const frame of [2000, 5000, 104_990, 105_000, 112_345, 105_000 + GAP - 1, 105_000 + GAP, 130_000]) {
      const renderer = rendererOf(separated, songs);
      renderer.seek(frame);
      expectSame((await renderAll(renderer)).left, reference.left.slice(frame));
    }
  });

  it('los fades generales cuentan los silencios', async () => {
    const { left: out } = await renderProject({ ...separated, fadeIn: 10_000 }, { song: steady(0.5) });
    expect(out[5000]).toBeCloseTo(0.25, 3);
  });
});

describe('limitador', () => {
  const loud = { song: toPcm(sine(FRAMES, 220, 0.8)) };

  it('no deja pasar el techo y mantiene duración y posición', async () => {
    const project = { ...projectOf(clip()), gainDb: 9 };
    const { left: out } = await renderProject(project, loud);
    expect(peakOf(out)).toBeLessThanOrEqual(CEILING + 1e-6);
    expect(peakOf(out)).toBeGreaterThan(CEILING * 0.97);
    // Limpio: los armónicos quedan muy por debajo de la nota.
    expect(toneAmplitude(out, 660, 40_000, 44_100) / toneAmplitude(out, 220, 40_000, 44_100)).toBeLessThan(0.02);
    const crossing = out.findIndex((v, i) => i > 40_000 && v >= 0 && out[i - 1]! < 0);
    expect(crossing).toBe(original(loud.song).findIndex((v, i) => i > 40_000 && v >= 0 && original(loud.song, i - 1, i)[0]! < 0));
  });

  it('un pico aislado no cambia lo que está lejos', async () => {
    const samples = sine(FRAMES, 300, 0.4);
    samples[100_000] = 0.99;
    const pcm = toPcm(samples);
    const { left: out } = await renderProject(projectOf(clip()), { song: pcm });
    expect(out[100_000]).toBeLessThanOrEqual(CEILING + 1e-6);
    const reference = original(pcm);
    expectSame(out.slice(0, 99_700), reference.slice(0, 99_700));
    expectSame(out.slice(103_000), reference.slice(103_000));
  });
});

describe('seek', () => {
  const project = { ...projectOf(clip({ end: 100_000, fadeOut: 30_000 }), clip({ id: 'b', start: 30_000, crossfade: 20_000, gainDb: 11 })), fadeOut: 40_000 };

  it.each([1, 99_000, 130_000, 250_000])('desde %s da lo mismo que desde el principio', async (frame) => {
    const reference = await renderProject(project, songs);
    const renderer = rendererOf(project, songs);
    renderer.seek(frame);
    const out = await renderAll(renderer);
    expect(out.left.length).toBe(renderer.total - frame);
    expect(maxDifference(out.left, reference.left.slice(frame))).toBeLessThan(1e-5);
  });

  it('con velocidad queda alineado', async () => {
    const clicks = new Float32Array(FRAMES);
    for (let i = 0; i < 32; i += 1) clicks[150_000 + i] = (i % 2 ? -0.5 : 0.5) * (1 - i / 32);
    const renderer = rendererOf(projectOf(clip({ speed: 1.25 })), { song: toPcm(clicks) });
    renderer.seek(110_123);
    const { left: out } = await renderAll(renderer);
    const found = 110_123 + out.map(Math.abs).indexOf(peakOf(out));
    expect(Math.abs(found - 120_000)).toBeLessThan(0.003 * RATE);
  });

  it('al final no queda nada, y se puede volver atrás', async () => {
    const renderer = rendererOf(projectOf(clip()), songs);
    renderer.seek(FRAMES);
    expect(await renderer.render(100)).toBeNull();
    renderer.seek(FRAMES - 10);
    expect((await renderer.render(100))!.left.length).toBe(10);
  });
});

it('un proyecto vacío no tiene audio', async () => {
  const renderer = rendererOf(projectOf(), {});
  expect(renderer.total).toBe(layoutProject(projectOf()).total);
  expect(await renderer.render(100)).toBeNull();
});
