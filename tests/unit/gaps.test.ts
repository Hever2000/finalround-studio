import { describe, expect, it } from 'vitest';
import {
  duplicateClip,
  keepClip,
  moveClip,
  removeClip,
  setCrossfade,
  setGap,
  shiftClip,
  soloProject,
  splitAt,
  trimClip,
  trimEdge,
  updateClip,
} from '@/domain/operations';
import { LIMITS, type Clip, type Project } from '@/domain/project';
import { clipAt, clipFades, clipGap, clipLength, layoutProject } from '@/domain/timeline';
import { clipOf, projectOf } from '../helpers/projects';
import { randomizer } from '../helpers/random';

const total = (project: Project) => layoutProject(project).total;
const starts = (project: Project) => layoutProject(project).items.map(({ start }) => start);
const gaps = (project: Project) => project.clips.map(clipGap);
const ids = (project: Project) => project.clips.map(({ id }) => id);

/** 1000 de silencio, a, 2000 de silencio, b, c pegado. */
const project = projectOf(clipOf('a', 10_000, { gap: 1000 }), clipOf('b', 10_000, { gap: 2000 }), clipOf('c', 10_000));

describe('línea de tiempo con silencios', () => {
  it('cada silencio corre a su fragmento y a los que siguen, y cuenta en el total', () => {
    expect(starts(project)).toEqual([1000, 13_000, 23_000]);
    expect(total(project)).toBe(33_000);
    expect(layoutProject(project).items.map(({ gap }) => gap)).toEqual([1000, 2000, 0]);
  });

  it('un silencio inválido cuenta como ninguno', () => {
    expect(total(projectOf(clipOf('a', 1000, { gap: -500 })))).toBe(1000);
    expect(total(projectOf(clipOf('a', 1000, { gap: 10.4 })))).toBe(1010);
  });

  it('con silencio no hay transición', () => {
    const { items } = layoutProject(projectOf(clipOf('a', 10_000), clipOf('b', 10_000, { gap: 500, crossfade: 3000 })));
    expect(items[0]!.crossfadeOut).toBe(0);
    expect(items[1]).toMatchObject({ start: 10_500, crossfadeIn: 0, gap: 500 });
  });

  it('en un silencio no hay fragmento, y cortar ahí no hace nada', () => {
    const layout = layoutProject(project);
    const idAt = (t: number) => clipAt(layout, t)?.clip.id ?? null;
    expect([0, 999, 1000, 10_999, 11_000, 12_999, 13_000, 23_000, 32_999, 33_000].map(idAt)).toEqual([null, null, 'a', 'a', null, null, 'b', 'c', 'c', null]);
    for (const t of [0, 500, 11_000, 12_000, 12_999]) expect(splitAt(project, t)).toBe(project);
  });
});

describe('separar y juntar fragmentos', () => {
  it('el silencio nunca es negativo ni pasa del tope, y en cero no queda guardado', () => {
    expect(gaps(setGap(project, 'c', 700.4))).toEqual([1000, 2000, 700]);
    expect(gaps(setGap(project, 'b', -30))).toEqual([1000, 0, 0]);
    expect(setGap(project, 'b', 0).clips[1]).not.toHaveProperty('gap');
    expect(gaps(setGap(project, 'b', 1e12))[1]).toBe(LIMITS.gap.max);
    expect(setGap(project, 'b', 2000)).toBe(project);
    expect(setGap(project, 'c', 0)).toBe(project);
    expect(setGap(project, 'c', Number.NaN)).toBe(project);
  });

  it('silencio y transición se reemplazan entre sí', () => {
    const crossed = setCrossfade(project, 'b', 3000);
    expect(crossed.clips[1]).toMatchObject({ crossfade: 3000 });
    expect(crossed.clips[1]).not.toHaveProperty('gap');
    expect(setGap(crossed, 'b', 800).clips[1]).toMatchObject({ crossfade: 0, gap: 800 });
    // Quitar la transición no toca el silencio, y al revés.
    expect(setCrossfade(project, 'b', 0)).toBe(project);
    expect(setGap(crossed, 'b', 0)).toBe(crossed);
  });

  it('correr un fragmento a la derecha arrastra a todos los que siguen', () => {
    const moved = shiftClip(project, 'b', 1500);
    expect(starts(moved)).toEqual([1000, 14_500, 24_500]);
    expect(starts(shiftClip(project, 'a', 300))).toEqual([1300, 13_300, 23_300]);
  });

  it('a la izquierda frena en el borde del anterior, sin crear una transición', () => {
    expect(starts(shiftClip(project, 'b', -500))).toEqual([1000, 12_500, 22_500]);
    const joined = shiftClip(project, 'b', -99_999);
    expect(starts(joined)).toEqual([1000, 11_000, 21_000]);
    expect(joined.clips[1]).toMatchObject({ crossfade: 0 });
    expect(shiftClip(project, 'c', -5000)).toBe(project);
    expect(starts(shiftClip(project, 'a', -99_999))[0]).toBe(0);
  });

  it('con transición, a la derecha primero la achica de a poco y después abre el silencio', () => {
    const crossed = projectOf(clipOf('a', 10_000), clipOf('b', 10_000, { crossfade: 3000 }));
    for (const [by, crossfade, gap] of [[1, 2999, 0], [2000, 1000, 0], [3000, 0, 0], [3001, 0, 1], [5000, 0, 2000]] as const) {
      const moved = shiftClip(crossed, 'b', by);
      expect([moved.clips[1]!.crossfade, clipGap(moved.clips[1]!)]).toEqual([crossfade, gap]);
      expect(starts(moved)[1]).toBe(7000 + by);
    }
    // A la izquierda la agrandaría.
    expect(shiftClip(crossed, 'b', -500)).toBe(crossed);
  });

  it('una transición recortada se corre desde lo que de verdad dura', () => {
    const crossed = projectOf(clipOf('a', 4000), clipOf('b', 10_000, { crossfade: 90_000 }));
    expect(starts(shiftClip(crossed, 'b', 100))[1]).toBe(100);
  });

  it('ajustar una unión acerca a los que siguen y no cambia sus silencios', () => {
    const shorter = trimClip(project, 'a', { end: 7000 }, 10_000);
    expect(starts(shorter)).toEqual([1000, 10_000, 20_000]);
    expect(starts(trimClip(project, 'b', { start: 4000 }, 10_000))).toEqual([1000, 13_000, 19_000]);
    expect(gaps(shorter)).toEqual(gaps(project));
    expect(trimClip(shorter, 'a', { end: 10_000 }, 10_000)).toEqual(project);
  });
});

const trim = (target: Project, id: string, edge: 'start' | 'end', value: number, sourceFrames = 10_000) => trimEdge(target, id, edge, value, sourceFrames);

describe('recortar un borde sin mover a los demás', () => {
  it('lo que se quita del final queda en silencio antes del que sigue', () => {
    const shorter = trim(project, 'a', 'end', 7000);
    expect(starts(shorter)).toEqual(starts(project));
    expect(gaps(shorter)).toEqual([1000, 5000, 0]);
    // De un corte directo también.
    const opened = trim(project, 'b', 'end', 6000);
    expect(starts(opened)).toEqual(starts(project));
    expect(gaps(opened)).toEqual([1000, 2000, 4000]);
    expect(trim(opened, 'b', 'end', 10_000)).toEqual(project);
  });

  it('lo que se quita del comienzo queda en silencio, y la música que queda no se corre', () => {
    const shorter = trim(project, 'b', 'start', 4000);
    expect(starts(shorter)).toEqual([1000, 17_000, 23_000]);
    expect(gaps(shorter)).toEqual([1000, 6000, 0]);
    // En el primero, la pieza pasa a empezar en silencio.
    const first = trim(projectOf(clipOf('a', 10_000), clipOf('b', 10_000)), 'a', 'start', 2500);
    expect(starts(first)).toEqual([2500, 10_000]);
  });

  it('el final del último cambia lo que dura la pieza', () => {
    expect(total(trim(project, 'c', 'end', 4000))).toBe(27_000);
    expect(total(trim(project, 'c', 'end', 99_999, 15_000))).toBe(38_000);
  });

  it('al estirar ocupa el silencio y frena en el de al lado', () => {
    expect(trim(project, 'a', 'end', 99_999, 50_000).clips[0]!.end).toBe(12_000);
    expect(gaps(trim(project, 'a', 'end', 99_999, 50_000))).toEqual([1000, 0, 0]);
    // Pegado al otro no hay lugar.
    expect(trim(project, 'b', 'end', 99_999, 50_000)).toBe(project);
    const late = projectOf(clipOf('a', 10_000), clipOf('b', 10_000, { start: 6000, gap: 2000 }));
    expect(starts(trim(late, 'b', 'start', 0))).toEqual([0, 10_000]);
    expect(trim(late, 'b', 'start', 0).clips[1]!.start).toBe(4000);
  });

  it('el primero no empieza antes que la pieza', () => {
    const first = projectOf(clipOf('a', 10_000, { start: 6000, gap: 1000 }));
    expect(trim(first, 'a', 'start', 0).clips[0]).toMatchObject({ start: 5000 });
    expect(starts(trim(first, 'a', 'start', 0))).toEqual([0]);
  });

  it('en una transición, primero la achica y después abre el silencio', () => {
    const crossed = projectOf(clipOf('a', 10_000), clipOf('b', 10_000, { crossfade: 3000 }), clipOf('c', 10_000));
    for (const [removed, crossfade, gap] of [[1, 2999, 0], [2000, 1000, 0], [3000, 0, 0], [5000, 0, 2000]] as const) {
      const byEnd = trim(crossed, 'a', 'end', 10_000 - removed);
      expect([byEnd.clips[1]!.crossfade, clipGap(byEnd.clips[1]!)]).toEqual([crossfade, gap]);
      expect(starts(byEnd)).toEqual(starts(crossed));
      const byStart = trim(crossed, 'b', 'start', removed);
      expect([byStart.clips[1]!.crossfade, clipGap(byStart.clips[1]!)]).toEqual([crossfade, gap]);
      expect(starts(byStart)).toEqual([0, 7000 + removed, 17_000]);
    }
    expect(trim(crossed, 'a', 'end', 99_999, 50_000)).toBe(crossed);
    // La transición del otro borde no se toca: hasta ahí llega.
    expect(trim(crossed, 'b', 'end', 500).clips[1]!.end).toBe(3000);
    expect(trim(crossed, 'a', 'start', 9500).clips[0]!.start).toBe(7000);
  });

  it('el silencio que deja un recorte puede pasar el tope', () => {
    const long = LIMITS.gap.max + 50_000;
    const opened = trim(projectOf(clipOf('a', long), clipOf('b', 1000)), 'a', 'end', 10_000, long);
    expect(starts(opened)[1]).toBe(long);
  });

  it('con otra velocidad o repetido, nada se corre ni un frame', () => {
    for (const patch of [{ speed: 1.37 }, { speed: 0.61, repeat: 3 }, { repeat: 7 }]) {
      const target = projectOf(clipOf('a', 9000, patch), clipOf('b', 9001, { ...patch, start: 13 }), clipOf('c', 9000, patch));
      const { items } = layoutProject(target);
      const [byEnd, byStart] = [trim(target, 'b', 'end', 7777), trim(target, 'b', 'start', 1111)].map((next) => layoutProject(next).items) as [typeof items, typeof items];
      expect(byEnd.map(({ start }) => start)).toEqual(items.map(({ start }) => start));
      expect([byStart[0]!.start, byStart[1]!.end, byStart[2]!.start]).toEqual([items[0]!.start, items[1]!.end, items[2]!.start]);
    }
  });
});

describe('cortar, quitar, duplicar y ordenar', () => {
  it('al cortar, el silencio queda en la primera parte', () => {
    const cut = splitAt(project, 18_000);
    expect(gaps(cut)).toEqual([1000, 2000, 0, 0]);
    expect(cut.clips[2]).not.toHaveProperty('gap');
    expect(total(cut)).toBe(total(project));
    expect(gaps(splitAt(projectOf(clipOf('a', 1000, { repeat: 5, gap: 300 })), 2800))).toEqual([300, 0, 0, 0]);
  });

  it('quitar un fragmento se lleva su silencio', () => {
    expect(starts(removeClip(project, 'b'))).toEqual([1000, 11_000]);
    expect(starts(removeClip(project, 'a'))).toEqual([2000, 12_000]);
  });

  it('una copia queda pegada', () => {
    expect(gaps(duplicateClip(project, 'b'))).toEqual([1000, 2000, 0, 0]);
  });

  it('al cambiar el orden, el silencio viaja con su fragmento', () => {
    const moved = moveClip(project, 'b', 0);
    expect(ids(moved)).toEqual(['b', 'a', 'c']);
    expect(gaps(moved)).toEqual([2000, 1000, 0]);
    expect(total(moved)).toBe(total(project));
  });

  it('cambiar la velocidad no cambia el silencio', () => {
    expect(starts(updateClip(project, 'b', { speed: 2 }))).toEqual([1000, 13_000, 18_000]);
  });
});

it('quedarse con un fragmento quita los demás, su silencio y su transición', () => {
  expect(keepClip(project, 'b')).toMatchObject({ clips: [project.clips[1]!].map(({ gap: _gap, ...clip }) => clip) });
  expect(starts(keepClip(setCrossfade(project, 'b', 3000), 'b'))).toEqual([0]);
  expect(keepClip(setCrossfade(project, 'b', 3000), 'b').clips[0]).toMatchObject({ crossfade: 0 });
  expect(keepClip(project, 'nadie')).toBe(project);
  const alone = projectOf(clipOf('a', 1000));
  expect(keepClip(alone, 'a')).toBe(alone);
  expect(soloProject({ ...project, fadeIn: 500, fadeOut: 900, gainDb: -3 }, 'c')).toMatchObject({ clips: [{ id: 'c' }], fadeIn: 0, fadeOut: 0, gainDb: -3 });
});

it('los fades de cada parte siguen en su lugar después de cortar y separar', () => {
  const whole = projectOf(clipOf('a', 30_000, { gap: 5000, fadeIn: 8000, fadeOut: 20_000 }));
  const cut = splitAt(whole, 25_000);
  const [left, right] = shiftClip(cut, cut.clips[1]!.id, 7000).clips as [Clip, Clip];
  expect(clipFades(left, clipLength(left))).toMatchObject({ fadeIn: 8000, fadeInOffset: 0, fadeOut: 20_000, fadeOutOffset: 10_000 });
  expect(clipFades(right, clipLength(right))).toMatchObject({ fadeOut: 20_000, fadeOutOffset: 0 });
});

/** Un punto donde cortar es exacto: un borde, un silencio, o lejos de los bordes y de otro corte. */
const pointIn = (target: Project, { between, pick }: ReturnType<typeof randomizer>) => {
  const { items, total: length } = layoutProject(target);
  const item = pick(items);
  return pick([0, length, item.start, item.end, item.start - between(0, item.gap), item.start + 500 * between(1, Math.floor(item.length / 500) - 1)]);
};

describe('proyectos al azar', () => {
  it('cada operación deja la duración exacta', () => {
    const random = randomizer(21);
    const { between, pick } = random;
    for (let round = 0; round < 1500; round += 1) {
      const target = projectOf(...Array.from({ length: between(1, 5) }, (_, i) => clipOf(`c${i}`, between(3000, 40_000), { gap: pick([0, 0, 1, 300, between(1, 30_000)]), fadeIn: pick([0, 5000]), fadeOut: pick([0, 9000]) })));
      const { items, total: before } = layoutProject(target);
      const message = `ronda ${round}: ${JSON.stringify(items.map(({ start, end }) => [start, end]))}`;
      expect(total(splitAt(target, pointIn(target, random))), message).toBe(before);

      const id = pick(target.clips).id;
      const by = between(-20_000, 20_000);
      const { gap } = items.find(({ clip }) => clip.id === id)!;
      expect(total(shiftClip(target, id, by)), message).toBe(before + Math.max(-gap, by));
      expect(total(moveClip(target, id, between(0, 4))), message).toBe(before);
      expect(total(removeClip(target, id)), message).toBe(before - gap - items.find(({ clip }) => clip.id === id)!.length);
    }
  });

  it('con velocidades, repeticiones y transiciones nada falla ni se superponen más de dos', () => {
    const { between, pick } = randomizer(8);
    for (let round = 0; round < 600; round += 1) {
      let current = projectOf(
        ...Array.from({ length: between(1, 4) }, (_, i) =>
          clipOf(`c${i}`, between(2000, 30_000), { speed: between(50, 200) / 100, repeat: between(1, 4), ...(between(0, 1) ? { gap: between(0, 9000) } : { crossfade: between(0, 9000) }) }),
        ),
      );
      for (let step = 0; step < 6 && current.clips.length > 0; step += 1) {
        const length = total(current);
        const { id } = pick(current.clips);
        current = pick([
          () => splitAt(current, between(-100, length)),
          () => trimEdge(current, id, 'start', between(0, 30_000), 30_000),
          () => trimEdge(current, id, 'end', between(0, 30_000), 30_000),
          () => trimClip(current, id, { end: between(0, 30_000) }, 30_000),
          () => removeClip(current, id),
          () => updateClip(current, id, { speed: 1.3 }),
          () => shiftClip(current, id, between(-9000, 9000)),
          () => setCrossfade(current, id, between(0, 5000)),
          () => moveClip(current, id, between(0, 5)),
          () => duplicateClip(current, id),
        ])();
        const { items, total: after } = layoutProject(current);
        expect(after).toBe(Math.max(0, ...items.map(({ end }) => end)));
        for (const [index, item] of items.entries()) {
          const previous = items[index - 1];
          expect(item.start).toBe((previous?.end ?? 0) + item.gap - item.crossfadeIn);
          expect(item.gap === 0 || item.crossfadeIn === 0).toBe(true);
          if (index > 1) expect(item.start).toBeGreaterThanOrEqual(items[index - 2]!.end);
        }
      }
    }
  });

  it('recortar o estirar un borde no mueve a ningún otro ni se le encima', () => {
    const { between, pick } = randomizer(33);
    const SOURCE = 40_000;
    let [stretched, opened] = [0, 0];
    for (let round = 0; round < 3000; round += 1) {
      const target = projectOf(
        ...Array.from({ length: between(1, 5) }, (_, i) => {
          const start = between(0, SOURCE - 1000);
          return clipOf(`c${i}`, SOURCE, {
            start,
            end: between(start + 500, SOURCE),
            speed: pick([1, 1, between(50, 200) / 100]),
            repeat: pick([1, 1, between(2, 9)]),
            ...pick([{}, { gap: between(1, 20_000) }, { crossfade: between(1, 30_000) }]),
            ...pick([{}, { fadeOut: 9000, fadeOutOffset: 3000 }]),
          });
        }),
      );
      const { items } = layoutProject(target);
      const item = pick(items);
      const { clip, index } = item;
      const edge = pick(['start', 'end'] as const);
      const value = pick([between(-500, SOURCE + 500), clip[edge] + between(-300, 300), -9e9, 9e9]);
      const result = trimEdge(target, clip.id, edge, value, SOURCE);
      const after = layoutProject(result).items;
      const [trimmed, next] = [after[index]!, after[index + 1]];
      const message = `ronda ${round}: ${JSON.stringify({ edge, value, clips: target.clips })}`;

      for (const other of items) if (other !== item) expect([after[other.index]!.start, after[other.index]!.end], message).toEqual([other.start, other.end]);
      expect(edge === 'start' ? trimmed.end : trimmed.start, message).toBe(edge === 'start' ? item.end : item.start);
      expect(trimmed.clip.start, message).toBeGreaterThanOrEqual(0);
      expect(trimmed.clip.end, message).toBeLessThanOrEqual(SOURCE);
      expect(trimmed.clip.end - trimmed.clip.start, message).toBeGreaterThanOrEqual(Math.min(441, clip.end - clip.start));
      // Una transición solo se achica, y nunca aparece una nueva.
      expect(trimmed.crossfadeIn, message).toBeLessThanOrEqual(item.crossfadeIn);
      expect(trimmed.crossfadeOut, message).toBeLessThanOrEqual(item.crossfadeOut);
      expect(edge === 'start' ? trimmed.crossfadeOut : trimmed.crossfadeIn, message).toBe(edge === 'start' ? item.crossfadeOut : item.crossfadeIn);
      // El borde llega adonde se pidió, o hasta donde hay lugar: sobra menos de un frame de la canción.
      if (trimmed.length > item.length) {
        stretched += 1;
        const room = edge === 'start' ? trimmed.gap : (next?.gap ?? Infinity);
        const isAtSourceEnd = edge === 'start' ? trimmed.clip.start === 0 : trimmed.clip.end === SOURCE;
        if (trimmed.clip[edge] !== value && !isAtSourceEnd) expect(room, message).toBeLessThanOrEqual(clip.repeat / clip.speed + 1);
      } else if (trimmed.length < item.length) opened += 1;
      if (trimmed.length === item.length && trimmed.clip === clip) expect(result, message).toBe(target);
    }
    expect(Math.min(stretched, opened)).toBeGreaterThan(300);
  });
});
