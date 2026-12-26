import { describe, expect, it } from 'vitest';
import { CUT_FADE, planProject } from '@/core/render/plan';
import { fadeLevel } from '@/core/render/envelope';
import { duplicateClip, moveClip, removeClip, splitAt, trimEdge, updateClip } from '@/domain/operations';
import type { Clip, Project } from '@/domain/project';
import { clipFades, clipLength, layoutProject } from '@/domain/timeline';
import { clipEnvelope } from '@/features/editor/waveform/draw';
import { firstDifference, noise, renderProject, toPcm } from '../helpers/audioSignals';
import { clipOf, projectOf } from '../helpers/projects';
import { randomizer } from '../helpers/random';

const FRAMES = 30_000;
const songs = { x: toPcm(noise(FRAMES, 0.3, 3)), y: toPcm(noise(FRAMES, 0.25, 9)) };
/** Constante, salvo el comienzo: una canción que arranca de golpe no es un chasquido del editor. */
const flat = { x: toPcm(Float32Array.from({ length: FRAMES }, (_, i) => Math.min(0.5, i / 1000))) };
const total = (project: Project) => layoutProject(project).total;

/** Los fades de cada fragmento a lo largo de la pieza, sin cortes ni transiciones. */
function fadesOf(project: Project): Float64Array {
  const { items, total: length } = layoutProject(project);
  const levels = new Float64Array(length);
  for (const { clip, start, length: frames } of items) {
    const fades = clipFades(clip, frames);
    for (let frame = 0; frame < frames; frame += 1) levels[start + frame] = fadeLevel(fades, frames, frame);
  }
  return levels;
}

const largestStep = (samples: Float32Array | Float64Array, from = 1, to = samples.length) => {
  let step = 0;
  for (let i = from; i < to; i += 1) step = Math.max(step, Math.abs(samples[i]! - samples[i - 1]!));
  return step;
};

/** Volumen con el que un fragmento empieza y termina. */
function edges(clip: Clip): number[] {
  const length = clipLength(clip);
  const fades = clipFades(clip, length);
  return [fadeLevel(fades, length, 0), fadeLevel(fades, length, length)];
}

const curveOf = ({ fadeOut, fadeOutOffset }: Clip) => ({ fadeOut, fadeOutOffset });

async function expectSameSound(actual: Project, expected: Project, message: string) {
  const [a, b] = [await renderProject(actual, songs), await renderProject(expected, songs)];
  expect([firstDifference(a.left, b.left), firstDifference(a.right, b.right)], message).toEqual([-1, -1]);
}

describe('cortar dentro de un fade', () => {
  it.each([
    ['en el que baja', { fadeOut: 20_000 }, [15_000]],
    ['en el que sube', { fadeIn: 20_000 }, [5000]],
    ['en los dos', { fadeIn: 12_000, fadeOut: 12_000 }, [5000, 25_000]],
    ['justo donde empieza a bajar', { fadeOut: 1000 }, [FRAMES - 1000]],
    ['justo donde termina de subir y empieza a bajar', { fadeIn: 90_000, fadeOut: 90_000 }, [FRAMES / 2]],
    ['varias veces en el mismo', { fadeOut: 25_000 }, [8000, 13_000, 21_000, 27_000]],
    ['con fades más largos que el fragmento', { fadeIn: 90_000, fadeOut: 30_000 }, [10_000, 20_000, 26_000]],
    ['con un fade que cubre un fragmento recortado', { start: 3000, fadeOut: 90_000 }, [9000, 18_000]],
    ['con repeticiones', { end: 8000, repeat: 5, fadeIn: 11_000, fadeOut: 23_000 }, [4000, 18_000, 33_000]],
  ] satisfies [string, Partial<Clip>, number[]][])('%s no cambia ni un bit', async (_, patch, cuts) => {
    const whole = projectOf(clipOf('a', FRAMES, { sourceId: 'x', ...patch }));
    const cut = cuts.reduce(splitAt, whole);
    expect(cut.clips.length).toBeGreaterThan(cuts.length);
    await expectSameSound(cut, whole, JSON.stringify(cut.clips));
  });

  it('cualquier proyecto cortado en cualquier parte suena idéntico', async () => {
    const { between, pick } = randomizer(11);
    let withPartialCurves = 0;
    for (let round = 0; round < 120; round += 1) {
      const clips = Array.from({ length: between(1, 4) }, (_, index) => {
        const start = pick([0, 0, between(0, FRAMES - 2000)]);
        return clipOf(`c${index}`, FRAMES, {
          sourceId: pick(['x', 'x', 'y']),
          start,
          end: pick([FRAMES, between(start + 1000, FRAMES)]),
          gainDb: pick([0, 0, -6, 3]),
          muted: between(0, 9) === 0,
          repeat: pick([1, 1, 1, 2, 5]),
          fadeIn: pick([0, 40, 500, 9000, 99_999]),
          fadeOut: pick([0, 40, 500, 9000, 99_999]),
          crossfade: pick([0, 0, 900, 12_000]),
        });
      });
      const whole = projectOf(...clips);
      let cut = whole;
      for (let count = between(1, 6); count > 0; count -= 1) cut = splitAt(cut, between(0, total(whole)));
      if (cut.clips.some((clip) => clip.fadeInOffset !== undefined || clip.fadeOutOffset !== undefined)) withPartialCurves += 1;
      await expectSameSound(cut, whole, `ronda ${round}: ${JSON.stringify(cut.clips)}`);
    }
    expect(withPartialCurves).toBeGreaterThan(40);
  });

  it('con otra velocidad, la curva es la misma salvo el redondeo', () => {
    const { between, pick } = randomizer(5);
    for (let round = 0; round < 200; round += 1) {
      const fades = { fadeIn: pick([0, 3000, 50_000]), fadeOut: pick([2000, 9000, 50_000]) };
      const whole = projectOf(clipOf('a', FRAMES, { ...fades, speed: between(50, 200) / 100, repeat: between(1, 3) }));
      let cut = whole;
      for (let count = between(1, 5); count > 0; count -= 1) cut = splitAt(cut, between(0, total(whole)));
      const [before, after] = [fadesOf(whole), fadesOf(cut)];
      const drift = Math.abs(before.length - after.length);
      expect(drift).toBeLessThan(cut.clips.length);
      // Un frame de corrimiento cambia la curva, como mucho, en su pendiente.
      const tolerance = (drift + cut.clips.length) * largestStep(before) + 1e-9;
      for (let i = 0; i < Math.min(before.length, after.length); i += 97) expect(Math.abs(before[i]! - after[i]!), `ronda ${round}`).toBeLessThanOrEqual(tolerance);
    }
  });

  it('silenciar o borrar en medio de un fade no cambia lo que queda', async () => {
    const whole = projectOf(clipOf('a', FRAMES, { sourceId: 'x', fadeOut: 25_000 }));
    const reference = await renderProject(whole, songs);
    const cut = splitAt(splitAt(whole, 12_000), 18_000);
    const middle = cut.clips[1]!.id;
    const muted = await renderProject(updateClip(cut, middle, { muted: true }), songs);
    const deleted = await renderProject(removeClip(cut, middle), songs);
    expect(firstDifference(muted.left.slice(0, 12_000), reference.left.slice(0, 12_000))).toBe(-1);
    expect(firstDifference(muted.left.slice(19_000), reference.left.slice(19_000))).toBe(-1);
    expect(firstDifference(deleted.left.slice(12_000 + CUT_FADE), reference.left.slice(18_000 + CUT_FADE))).toBe(-1);
    // Sin fades nuevos, el corte llega a cero y no chasquea.
    expect(deleted.left[11_999]).toBe(0);
  });
});

describe('después de cortar un fade', () => {
  const whole = projectOf(clipOf('a', FRAMES, { sourceId: 'x', fadeOut: 20_000 }));
  const cut = splitAt(splitAt(whole, 16_000), 22_000);
  const [first, middle, last] = cut.clips as [Clip, Clip, Clip];
  it('cada parte guarda qué pedazo de la curva le toca', () => {
    expect(first).toMatchObject({ fadeOut: 20_000, fadeOutOffset: 14_000 });
    expect(middle).toMatchObject({ fadeOut: 20_000, fadeOutOffset: 8000 });
    expect(last).toMatchObject({ fadeOut: 20_000, fadeOutOffset: 0 });
  });

  it('un fade que no se corta queda como estaba', () => {
    const { clips } = splitAt(projectOf(clipOf('a', FRAMES, { fadeIn: 3000, fadeOut: 3000 })), 15_000);
    for (const clip of clips) {
      expect(clip).not.toHaveProperty('fadeInOffset');
      expect(clip).not.toHaveProperty('fadeOutOffset');
    }
  });

  it('un fade nuevo reemplaza al pedazo, aunque dure lo mismo que la curva entera', () => {
    for (const fadeOut of [5000, 20_000, 0]) {
      const clip = updateClip(cut, middle.id, { fadeOut }).clips[1]!;
      expect(clip.fadeOut).toBe(fadeOut);
      expect(clip).not.toHaveProperty('fadeOutOffset');
    }
    // El del otro lado no se toca.
    expect(updateClip(cut, middle.id, { fadeIn: 1000 }).clips[1]).toMatchObject({ fadeIn: 1000, fadeOut: 20_000, fadeOutOffset: 8000 });
  });

  it.each([{ speed: 2 }, { speed: 0.5 }, { repeat: 3 }])('con %o la curva se estira con la música y los bordes no saltan', (patch) => {
    const changed = updateClip(cut, middle.id, patch).clips[1]!;
    for (const [index, level] of edges(changed).entries()) expect(level).toBeCloseTo(edges(middle)[index]!, 3);
    const restored = updateClip(projectOf(changed), changed.id, { speed: 1, repeat: 1 }).clips[0]!;
    expect(Math.abs(restored.fadeOut - middle.fadeOut)).toBeLessThanOrEqual(2);
  });

  it('recortar un borde cortado sigue la curva, y devolverlo la recupera', () => {
    const shorter = trimEdge(cut, first.id, 'end', 15_000, FRAMES);
    expect(shorter.clips[0]).toMatchObject({ fadeOut: 20_000, fadeOutOffset: 15_000 });
    expect(trimEdge(shorter, first.id, 'end', 16_000, FRAMES)).toEqual(cut);
    const extended = trimEdge(projectOf(first), first.id, 'end', FRAMES, FRAMES).clips[0]!;
    expect(clipFades(extended, FRAMES)).toEqual(clipFades(whole.clips[0]!, FRAMES));
  });

  it('duplicar y mover conservan el pedazo de cada parte, sin chasquidos', async () => {
    const doubled = duplicateClip(cut, middle.id);
    expect(curveOf(doubled.clips[2]!)).toEqual(curveOf(middle));
    const moved = moveClip(cut, last.id, 0);
    expect(moved.clips[0]).toBe(last);
    for (const project of [doubled, moved, updateClip(cut, middle.id, { gainDb: -6 })]) {
      const { left } = await renderProject(project, flat);
      expect(largestStep(left)).toBeLessThan(0.02);
    }
  });

  it('la onda dibuja la misma curva', () => {
    const [drawnWhole, drawnCut] = [whole, cut].map((project) => layoutProject(project).items) as [ReturnType<typeof layoutProject>['items'], ReturnType<typeof layoutProject>['items']];
    for (const item of drawnCut) {
      for (let local = 0; local <= item.length; local += 500) expect(clipEnvelope(item, local)).toBeCloseTo(clipEnvelope(drawnWhole[0]!, item.start + local), 10);
    }
  });

  it('un proyecto guardado antes se calcula igual', () => {
    const [voice] = planProject(projectOf(clipOf('a', 1000, { fadeIn: 3000, fadeOut: 1000 })), {}, { 'src-a': 1000 }).voices;
    expect(voice!.clips[0]!.envelope).toMatchObject({ fadeIn: 750, fadeInOffset: 0, fadeOut: 250, fadeOutOffset: 0, cutIn: 0, cutOut: 0 });
  });
});
