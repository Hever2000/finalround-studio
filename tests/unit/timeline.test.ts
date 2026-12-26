import { describe, expect, it } from 'vitest';
import type { Clip } from '@/domain/project';
import { clipAt, clipLength, effectiveFades, layoutProject, timelineToSource } from '@/domain/timeline';
import { clipOf, projectOf } from '../helpers/projects';

describe('clipLength', () => {
  it('aplica repeticiones y velocidad', () => {
    expect(clipLength(clipOf('a', 1000))).toBe(1000);
    expect(clipLength(clipOf('a', 1000, { repeat: 3 }))).toBe(3000);
    expect(clipLength(clipOf('a', 1000, { speed: 2 }))).toBe(500);
    expect(clipLength(clipOf('a', 1000, { speed: 1.5, repeat: 2 }))).toBe(1333);
  });

  it('nunca es cero', () => {
    expect(clipLength(clipOf('a', 0))).toBe(1);
  });
});

describe('layoutProject', () => {
  it('un proyecto sin clips dura cero', () => {
    expect(layoutProject(projectOf())).toEqual({ items: [], total: 0 });
  });

  it('ubica los clips uno detrás del otro', () => {
    const { items, total } = layoutProject(projectOf(clipOf('a', 1000), clipOf('b', 500)));
    expect(items.map(({ start, end, index }) => [start, end, index])).toEqual([[0, 1000, 0], [1000, 1500, 1]]);
    expect(total).toBe(1500);
  });

  it('superpone lo que dura la transición', () => {
    const { items, total } = layoutProject(projectOf(clipOf('a', 1000), clipOf('b', 500, { crossfade: 200 })));
    expect(items[0]).toMatchObject({ crossfadeIn: 0, crossfadeOut: 200 });
    expect(items[1]).toMatchObject({ start: 800, end: 1300, crossfadeIn: 200, crossfadeOut: 0 });
    expect(total).toBe(1300);
  });

  it('ignora la transición del primer clip', () => {
    const { items, total } = layoutProject(projectOf(clipOf('a', 1000, { crossfade: 300 })));
    expect(items[0]).toMatchObject({ start: 0, crossfadeIn: 0 });
    expect(total).toBe(1000);
  });

  it('una transición no supera a ninguno de los dos clips', () => {
    const { items } = layoutProject(projectOf(clipOf('a', 300), clipOf('b', 1000, { crossfade: 5000 })));
    expect(items[1]).toMatchObject({ start: 0, crossfadeIn: 300 });
  });

  it('las dos transiciones de un clip entran en su duración', () => {
    const { items } = layoutProject(
      projectOf(clipOf('a', 5000), clipOf('b', 1000, { crossfade: 700 }), clipOf('c', 5000, { crossfade: 700 })),
    );
    expect(items[1]).toMatchObject({ crossfadeIn: 700, crossfadeOut: 300 });
    // Nunca suenan más de dos clips a la vez.
    expect(items[2]!.start).toBeGreaterThanOrEqual(items[0]!.end);
  });
});

describe('clipAt', () => {
  const layout = layoutProject(projectOf(clipOf('a', 1000), clipOf('b', 1000, { crossfade: 200 })));
  const idAt = (t: number) => clipAt(layout, t)?.clip.id ?? null;

  it('en la transición cambia de clip pasada la mitad', () => {
    expect([0, 799, 899].map(idAt)).toEqual(['a', 'a', 'a']);
    expect([900, 1000, 1799].map(idAt)).toEqual(['b', 'b', 'b']);
  });

  it('fuera del proyecto no hay clip', () => {
    expect([-1, 1800].map(idAt)).toEqual([null, null]);
  });
});

/** Un clip que empieza en el frame 500 de la línea de tiempo. */
const itemOf = (patch: Partial<Clip>) => layoutProject(projectOf(clipOf('x', 500), clipOf('a', 5000, patch))).items[1]!;

describe('timelineToSource', () => {
  it('suma el inicio del recorte', () => {
    expect(timelineToSource(itemOf({ start: 1000 }), 600)).toBe(1100);
  });

  it('avanza según la velocidad', () => {
    expect(timelineToSource(itemOf({ start: 1000, speed: 2 }), 600)).toBe(1200);
  });

  it('vuelve al inicio en cada repetición', () => {
    const item = itemOf({ start: 1000, end: 2000, repeat: 3, speed: 0.5 });
    expect(item.length).toBe(6000);
    expect(timelineToSource(item, 500 + 1999)).toBe(1999);
    expect(timelineToSource(item, 500 + 2000)).toBe(1000);
    expect(timelineToSource(item, 500 + 5000)).toBe(1500);
  });

  it('no sale del recorte', () => {
    const item = itemOf({ start: 1000, end: 2000 });
    expect(timelineToSource(item, 0)).toBe(1000);
    expect(timelineToSource(item, 99_999)).toBe(2000);
  });
});

describe('effectiveFades', () => {
  it('respeta los fades que entran', () => {
    expect(effectiveFades({ fadeIn: 100, fadeOut: 200 }, 1000)).toEqual({ fadeIn: 100, fadeOut: 200 });
  });

  it('achica los dos en proporción si no entran', () => {
    expect(effectiveFades({ fadeIn: 3000, fadeOut: 1000 }, 1000)).toEqual({ fadeIn: 750, fadeOut: 250 });
    expect(effectiveFades({ fadeIn: 5000, fadeOut: 0 }, 1000)).toEqual({ fadeIn: 1000, fadeOut: 0 });
  });
});
