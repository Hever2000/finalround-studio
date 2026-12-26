import { describe, expect, it } from 'vitest';
import {
  addSources,
  createClip,
  createProject,
  duplicateClip,
  moveClip,
  removeClip,
  renameProject,
  setCrossfade,
  speedForDuration,
  splitAt,
  trimClip,
  updateClip,
  updateMaster,
} from '@/domain/operations';
import type { Clip, Project } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { clipOf, projectOf } from '../helpers/projects';

const S = 44_100;
const total = (project: Project) => layoutProject(project).total;
const lengths = (project: Project) => layoutProject(project).items.map((item) => item.length);
const ranges = (project: Project) => project.clips.map(({ start, end }) => [start, end]);
const ids = (project: Project) => project.clips.map((clip) => clip.id);

/** Cada frame de la canción que se pide, en orden: lo que no puede cambiar al cortar. */
const heard = (clips: readonly Clip[]) => {
  const spans: [string, number, number][] = [];
  for (const clip of clips) {
    for (let i = 0; i < clip.repeat; i += 1) {
      const last = spans.at(-1);
      if (last && last[0] === clip.sourceId && last[2] === clip.start) last[2] = clip.end;
      else spans.push([clip.sourceId, clip.start, clip.end]);
    }
  }
  return spans;
};

describe('crear y agregar', () => {
  it('un clip nuevo es la canción entera sin cambios', () => {
    expect(createClip({ id: 's', frames: 900 })).toMatchObject({
      sourceId: 's', start: 0, end: 900, gainDb: 0, muted: false, speed: 1, semitones: 0, repeat: 1, fadeIn: 0, fadeOut: 0, crossfade: 0,
    });
  });

  it('un proyecto nuevo empieza en blanco', () => {
    const project = createProject('Final', 5);
    expect(project).toEqual({ id: project.id, name: 'Final', clips: [], fadeIn: 0, fadeOut: 0, gainDb: 0, normalize: false, createdAt: 5, updatedAt: 5 });
  });

  it('agrega al final o en una posición', () => {
    const base = projectOf(clipOf('a', 1000), clipOf('b', 1000));
    const songs = [{ id: 's1', frames: 500 }, { id: 's2', frames: 600 }];
    expect(addSources(base, songs).clips.map((clip) => clip.sourceId)).toEqual(['src-a', 'src-b', 's1', 's2']);
    expect(addSources(base, songs, 1).clips.map((clip) => clip.sourceId)).toEqual(['src-a', 's1', 's2', 'src-b']);
    expect(addSources(base, [])).toBe(base);
  });

  it('las canciones se agregan una detrás de la otra', () => {
    const songs = [{ id: 's1', frames: 60 * S }, { id: 's2', frames: 60 * S }];
    expect(total(addSources(createProject('C'), songs))).toBe(120 * S);
  });
});

describe('splitAt', () => {
  it('deja dos partes contiguas y reparte los fades', () => {
    const project = projectOf(clipOf('a', 10_000, { start: 100, fadeIn: 50, fadeOut: 60, gainDb: 3, semitones: 2 }));
    const { clips } = splitAt(project, 4000);
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ start: 100, end: 4100, fadeIn: 50, fadeOut: 0, gainDb: 3, semitones: 2 });
    expect(clips[1]).toMatchObject({ start: 4100, end: 10_000, fadeIn: 0, fadeOut: 60, crossfade: 0, gainDb: 3, semitones: 2 });
    expect(clips[0]!.id).not.toBe(clips[1]!.id);
  });

  it('con velocidad corta en el frame que está sonando', () => {
    const project = projectOf(clipOf('a', 30_000, { speed: 1.5 }));
    const cut = splitAt(project, 7000);
    expect(ranges(cut)).toEqual([[0, 10_500], [10_500, 30_000]]);
    expect(lengths(cut)).toEqual([7000, 13_000]);
  });

  it('separa las repeticiones enteras de la que se corta', () => {
    const project = projectOf(clipOf('a', 1000, { repeat: 5, fadeIn: 10, fadeOut: 20 }));
    const cut = splitAt(project, 2500);
    expect(cut.clips.map(({ start, end, repeat, fadeIn, fadeOut }) => [start, end, repeat, fadeIn, fadeOut])).toEqual([
      [0, 1000, 2, 10, 0],
      [0, 500, 1, 0, 0],
      [500, 1000, 1, 0, 0],
      [0, 1000, 2, 0, 20],
    ]);
    expect(total(cut)).toBe(5000);
  });

  it('entre dos repeticiones no hace falta partir ninguna', () => {
    const cut = splitAt(projectOf(clipOf('a', 1000, { repeat: 5 })), 2000);
    expect(cut.clips.map(({ repeat }) => repeat)).toEqual([2, 3]);
  });

  it('muy cerca de un borde, o fuera del proyecto, no hace nada', () => {
    const project = projectOf(clipOf('a', 10_000), clipOf('b', 10_000));
    for (const t of [-5, 0, 440, 9560, 10_000, 10_440, 19_560, 20_000, 50_000]) expect(splitAt(project, t)).toBe(project);
    expect(splitAt(project, 441).clips).toHaveLength(3);
    expect(splitAt(project, 9559).clips).toHaveLength(3);
  });

  it('dentro de una transición corta en el borde más cercano y no la altera', () => {
    const project = projectOf(clipOf('a', 20_000), clipOf('b', 20_000, { crossfade: 4000 }));
    const early = splitAt(project, 17_000);
    expect(lengths(early)).toEqual([16_000, 4000, 20_000]);
    const late = splitAt(project, 19_000);
    expect(lengths(late)).toEqual([20_000, 4000, 16_000]);
    for (const cut of [early, late]) {
      expect(total(cut)).toBe(36_000);
      expect(layoutProject(cut).items.some((item) => item.crossfadeIn === 4000)).toBe(true);
    }
  });

  it('una repetición más corta que la transición no la acorta', () => {
    const project = projectOf(clipOf('a', 20_000), clipOf('b', 2000, { repeat: 8, crossfade: 3000 }));
    const cut = splitAt(project, 17_000 + 3500);
    expect(cut).not.toBe(project);
    expect(total(cut)).toBe(total(project));
  });

  it('nunca cambia la duración ni lo que suena', () => {
    // Generador fijo: los casos son siempre los mismos.
    let seed = 7;
    const random = (min: number, max: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return min + Math.floor((seed / 2_147_483_647) * (max - min + 1));
    };
    for (let round = 0; round < 400; round += 1) {
      const clips = Array.from({ length: random(1, 4) }, (_, i) =>
        clipOf(`c${i}`, random(2000, 60_000), {
          speed: random(50, 200) / 100,
          repeat: random(1, 5),
          crossfade: random(0, 1) * random(0, 30_000),
        }),
      );
      const project = projectOf(...clips);
      const cut = splitAt(project, random(0, total(project)));
      const added = cut.clips.length - project.clips.length;
      expect(Math.abs(total(cut) - total(project)), `ronda ${round}`).toBeLessThanOrEqual(added);
      expect(heard(cut.clips), `ronda ${round}`).toEqual(heard(project.clips));
    }
  });
});

describe('operaciones sobre un clip', () => {
  const project = projectOf(clipOf('a', 10_000), clipOf('b', 10_000, { crossfade: 500 }), clipOf('c', 10_000));

  it('updateClip lleva cada valor a su rango', () => {
    const patch = { gainDb: 50, speed: 9, semitones: 2.6, repeat: 100, fadeIn: -3, fadeOut: 10.4, crossfade: -1 };
    expect(updateClip(project, 'a', patch).clips[0]).toMatchObject({
      gainDb: 12, speed: 2, semitones: 3, repeat: 64, fadeIn: 0, fadeOut: 10, crossfade: 0,
    });
    expect(updateClip(project, 'a', { speed: Number.NaN })).toBe(project);
    expect(updateClip(project, 'a', { speed: 1 })).toBe(project);
    expect(updateClip(project, 'nadie', { speed: 2 })).toBe(project);
  });

  it('trimClip no sale de la canción ni deja menos de 10 ms', () => {
    expect(ranges(trimClip(project, 'a', { start: 2000 }, 10_000))[0]).toEqual([2000, 10_000]);
    expect(ranges(trimClip(project, 'a', { start: -50, end: 99_999 }, 12_000))[0]).toEqual([0, 12_000]);
    expect(ranges(trimClip(project, 'a', { start: 9900 }, 10_000))[0]).toEqual([9559, 10_000]);
    expect(ranges(trimClip(project, 'a', { end: 10 }, 10_000))[0]).toEqual([0, 441]);
    expect(trimClip(project, 'a', { start: 0 }, 10_000)).toBe(project);
  });

  it('quita, duplica y mueve', () => {
    expect(ids(removeClip(project, 'b'))).toEqual(['a', 'c']);
    expect(removeClip(project, 'nadie')).toBe(project);
    const doubled = duplicateClip(project, 'b');
    expect(doubled.clips.map((clip) => clip.sourceId)).toEqual(['src-a', 'src-b', 'src-b', 'src-c']);
    expect(new Set(ids(doubled)).size).toBe(4);
    expect(ids(moveClip(project, 'a', 2))).toEqual(['b', 'c', 'a']);
    expect(ids(moveClip(project, 'c', -4))).toEqual(['c', 'a', 'b']);
    expect(moveClip(project, 'b', 1)).toBe(project);
  });

  it('mover un clip al principio conserva su transición', () => {
    const moved = moveClip(project, 'b', 0);
    expect(moved.clips[0]!.crossfade).toBe(500);
    expect(total(moved)).toBe(30_000);
    expect(total(moveClip(moved, 'b', 1))).toBe(29_500);
  });

  it('setCrossfade superpone los clips', () => {
    expect(total(setCrossfade(project, 'c', 1000))).toBe(28_500);
    expect(setCrossfade(project, 'b', 500)).toBe(project);
  });
});

describe('proyecto', () => {
  const project = projectOf(clipOf('a', 1000));

  it('updateMaster lleva los valores a su rango', () => {
    expect(updateMaster(project, { gainDb: -80, fadeIn: 10.2, normalize: true })).toMatchObject({ gainDb: -24, fadeIn: 10, normalize: true });
    expect(updateMaster(project, { gainDb: 0 })).toBe(project);
  });

  it('renameProject no acepta un nombre vacío', () => {
    expect(renameProject(project, '  Final  ').name).toBe('Final');
    expect(renameProject(project, '   ')).toBe(project);
    expect(renameProject(project, project.name)).toBe(project);
  });
});

describe('speedForDuration', () => {
  it('da la velocidad para llegar a la duración pedida', () => {
    const clip = clipOf('a', 90 * S, { repeat: 2, speed: 1.3 });
    const speed = speedForDuration(clip, 120 * S);
    expect(speed).toBe(1.5);
    expect(total(updateClip(projectOf(clip), 'a', { speed }))).toBe(120 * S);
  });

  it('se queda en los límites', () => {
    expect(speedForDuration(clipOf('a', 1000), 1)).toBe(2);
    expect(speedForDuration(clipOf('a', 1000), 1_000_000)).toBe(0.5);
    expect(speedForDuration(clipOf('a', 1000), 0)).toBe(2);
  });
});
