import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, lockProject, projectsRepo, sourcesRepo } from '@/core/db';
import { claimExportName, cleanupExports } from '@/core/export/exportStore';
import { acquireLock, heldLocks } from '@/core/locks';
import { claimImports, collectGarbage, deletePcm, isQuotaError, isStorageSupported, listPcm, openPcmReader, openPcmWriter } from '@/core/storage';
import type { Project, Source, SourceAnalysis } from '@/domain/project';
import { stubLocalStorage, stubLocks } from '../helpers/fakeBrowser';
import { stubOpfs } from '../helpers/fakeOpfs';
import { memoryPcmReader } from '../helpers/memoryPcm';
import { clipOf, projectOf } from '../helpers/projects';

const HOUR = 3_600_000;

const sourceOf = (id: string, createdAt = Date.now()): Source => ({
  id, name: id, fileName: `${id}.mp3`, frames: 100, format: 'mp3', originalSampleRate: 48_000, originalChannels: 2, createdAt,
});
const analysisOf = (sourceId: string): SourceAnalysis => ({
  sourceId, peaksPerSecond: 100, peaks: new Int8Array([-3, 4]), loudnessBlocks: new Float32Array([0.25]), peak: 0.5,
});

beforeEach(async () => {
  await Promise.all([db.projects.clear(), db.sources.clear(), db.analyses.clear()]);
});

describe('projectsRepo', () => {
  it('lista primero lo último que se editó', async () => {
    const clock = vi.spyOn(Date, 'now');
    const [a, b] = [projectOf(), projectOf()];
    await projectsRepo.create({ ...a, updatedAt: 1000 });
    await projectsRepo.create({ ...b, updatedAt: 2000 });
    expect((await projectsRepo.list()).map(({ id }) => id)).toEqual([b.id, a.id]);
    clock.mockReturnValue(3000);
    await projectsRepo.rename(a.id, ' Nuevo ');
    expect((await projectsRepo.list())[0]).toMatchObject({ id: a.id, name: 'Nuevo', updatedAt: 3000 });
  });

  it('duplica con otro id y las mismas canciones', async () => {
    const project = projectOf(clipOf('a', 1000));
    await projectsRepo.create(project);
    const copy = await projectsRepo.duplicate(project.id, 'Copia');
    expect(copy).toMatchObject({ name: 'Copia', clips: project.clips });
    expect(copy!.id).not.toBe(project.id);
    await projectsRepo.remove(project.id);
    expect(await projectsRepo.get(project.id)).toBeUndefined();
    expect(await projectsRepo.get(copy!.id)).toEqual(copy);
    expect(await projectsRepo.duplicate('nadie', 'X')).toBeUndefined();
  });
});

const unused = () => ({ ...projectOf(), name: 'Proyecto nuevo' });

describe('un proyecto que nadie usó', () => {
  it('se borra si lo guardado sigue vacío y como al crearlo', async () => {
    const project = unused();
    await projectsRepo.create(project);
    await projectsRepo.removeIfUnused(project.id, 'Proyecto nuevo');
    expect(await projectsRepo.get(project.id)).toBeUndefined();
  });

  it.each([{ clips: [clipOf('a', 1000)] }, { name: 'Gala' }, { gainDb: 3 }])('se queda si otra pestaña le guardó cambios', async (changes) => {
    const project = unused();
    await projectsRepo.create(project);
    await projectsRepo.save({ ...project, ...changes });
    await projectsRepo.removeIfUnused(project.id, 'Proyecto nuevo');
    expect(await projectsRepo.get(project.id)).toMatchObject(changes);
  });

  // La página puede cerrarse antes de borrarlo.
  it('no aparece en la lista aunque siga guardado, salvo que un borrador tenga algo', async () => {
    stubLocalStorage();
    const [empty, drafted, gala] = [unused(), unused(), { ...projectOf(), name: 'Gala' }];
    for (const project of [empty, drafted, gala]) await projectsRepo.create(project);
    projectsRepo.saveDraft({ ...drafted, clips: [clipOf('a', 1000)] });
    const listed = (await projectsRepo.listUsed('Proyecto nuevo')).map(({ id }) => id);
    expect(listed.toSorted()).toEqual([drafted.id, gala.id].toSorted());
  });

  it('al abrir la app se borra, salvo que sea reciente, esté abierto o tenga algo', async () => {
    stubLocalStorage();
    stubLocks();
    const now = Date.now();
    const old = (changes: Partial<Project> = {}): Project => ({ ...unused(), updatedAt: now - 2 * HOUR, ...changes });
    const [empty, open, drafted] = [old(), old(), old()];
    const kept = [open, drafted, old({ updatedAt: now }), old({ clips: [clipOf('a', 1000)] }), old({ name: 'Gala' }), old({ gainDb: 3 })];
    for (const project of [empty, ...kept]) await projectsRepo.create(project);
    projectsRepo.saveDraft({ ...drafted, clips: [clipOf('a', 1000)] });
    const release = await lockProject(open.id);

    await projectsRepo.removeUnused('Proyecto nuevo', now);
    expect((await projectsRepo.list()).map(({ id }) => id).toSorted()).toEqual(kept.map(({ id }) => id).toSorted());

    release!();
    await projectsRepo.removeUnused('Proyecto nuevo', now);
    expect(await projectsRepo.get(open.id)).toBeUndefined();
  });

  it('sin candados no se borra al abrir la app: no hay cómo saber si está abierto', async () => {
    vi.stubGlobal('navigator', {});
    const project = { ...unused(), updatedAt: 0 };
    await projectsRepo.create(project);
    await projectsRepo.removeUnused('Proyecto nuevo');
    expect(await projectsRepo.get(project.id)).toEqual(project);
  });
});

const saved = () => ({ ...projectOf(clipOf('a', 1000)), updatedAt: Date.now() - 1000 });
const edited = (project: Project): Project => ({ ...project, gainDb: 5 });

it('un proyecto guardado con plantilla se abre igual y conserva sus valores', async () => {
  const old = { ...projectOf(clipOf('a', 1000, { crossfade: 88_200 })), template: 'class', name: 'Música para clase', fadeOut: 132_300, normalize: true };
  await projectsRepo.create(old);
  expect(await projectsRepo.open(old.id)).toEqual(old);
  await projectsRepo.save({ ...old, gainDb: 2 });
  expect(await projectsRepo.get(old.id)).toMatchObject({ gainDb: 2, fadeOut: 132_300, normalize: true, clips: old.clips });
});

describe('borradores', () => {
  it('al abrir la app, uno más nuevo que lo guardado lo reemplaza y desaparece', async () => {
    const stored = stubLocalStorage();
    const project = saved();
    await projectsRepo.create(project);
    projectsRepo.saveDraft(edited(project));
    expect([...stored.keys()]).toEqual([`finalround-studio.draft.${project.id}`]);
    await projectsRepo.recoverDrafts();
    expect((await projectsRepo.list())[0]).toMatchObject({ id: project.id, gainDb: 5 });
    expect(stored.size).toBe(0);
  });

  it('abrir el proyecto también lo recupera', async () => {
    stubLocalStorage();
    const project = saved();
    await projectsRepo.create(project);
    projectsRepo.saveDraft(edited(project));
    expect(await projectsRepo.open(project.id)).toMatchObject({ gainDb: 5 });
    expect(await projectsRepo.get(project.id)).toMatchObject({ gainDb: 5 });
  });

  it('uno más viejo que lo guardado se descarta', async () => {
    const stored = stubLocalStorage();
    const project = saved();
    projectsRepo.saveDraft(edited(project));
    await projectsRepo.create({ ...project, gainDb: -2, updatedAt: Date.now() + 1000 });
    await projectsRepo.recoverDrafts();
    expect(await projectsRepo.get(project.id)).toMatchObject({ gainDb: -2 });
    expect(stored.size).toBe(0);
  });

  it('guardar el proyecto lo borra', async () => {
    const stored = stubLocalStorage();
    const project = saved();
    await projectsRepo.create(project);
    projectsRepo.saveDraft(edited(project));
    await projectsRepo.save(edited(project));
    expect(stored.size).toBe(0);
  });

  it('un proyecto eliminado no vuelve, ni por su borrador ni por un guardado que llega tarde', async () => {
    const stored = stubLocalStorage();
    const project = saved();
    await projectsRepo.create(project);
    projectsRepo.saveDraft(edited(project));
    await projectsRepo.remove(project.id);
    expect(stored.size).toBe(0);
    await expect(projectsRepo.save(edited(project))).rejects.toThrow();
    projectsRepo.saveDraft(edited(project));
    await projectsRepo.recoverDrafts();
    expect(await projectsRepo.open(project.id)).toBeUndefined();
    expect(await projectsRepo.list()).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it('uno ilegible no rompe nada', async () => {
    stubLocalStorage([['finalround-studio.draft.x', '{roto'], ['finalround-studio.draft.y', '{"id":"y"}'], ['finalround-studio.theme', 'light']]);
    await expect(projectsRepo.recoverDrafts()).resolves.toBeUndefined();
    expect(await projectsRepo.open('x')).toBeUndefined();
  });

  it('sin localStorage se guarda igual', async () => {
    vi.stubGlobal('localStorage', new Proxy({}, { get: () => () => { throw new DOMException('Bloqueado', 'SecurityError'); }, ownKeys: () => { throw new DOMException('Bloqueado', 'SecurityError'); } }));
    const project = saved();
    await projectsRepo.create(project);
    projectsRepo.saveDraft(edited(project));
    await projectsRepo.recoverDrafts();
    await projectsRepo.save(edited(project));
    expect(await projectsRepo.open(project.id)).toMatchObject({ gainDb: 5 });
  });

  it('el uso de una canción cuenta lo que solo está en un borrador, salvo el de un proyecto eliminado', async () => {
    stubLocalStorage();
    const project = saved();
    await projectsRepo.create(project);
    projectsRepo.saveDraft({ ...project, clips: [clipOf('b', 1000)] });
    projectsRepo.saveDraft(projectOf(clipOf('b', 1000)));
    expect((await projectsRepo.using('src-a')).map(({ id }) => id)).toEqual([project.id]);
    expect((await projectsRepo.using('src-b')).map(({ id }) => id)).toEqual([project.id]);
    expect(await projectsRepo.using('src-c')).toEqual([]);
  });
});

describe('candados', () => {
  it('un proyecto se abre en un solo lugar, y se puede volver a abrir al soltarlo', async () => {
    stubLocks();
    const release = await lockProject('p');
    expect(release).not.toBeNull();
    expect(await acquireLock('finalround-studio.project.p', { waitMs: 10 })).toBeNull();
    // Recargar: la página nueva pide el candado antes de que la vieja lo suelte.
    const next = lockProject('p');
    release!();
    expect(await next).not.toBeNull();
  });

  it('cancelar la espera no deja el candado tomado', async () => {
    stubLocks();
    const release = await lockProject('p');
    const closing = new AbortController();
    const waiting = lockProject('p', closing.signal);
    closing.abort();
    expect(await waiting).toBeNull();
    release!();
    expect(await lockProject('p')).not.toBeNull();
  });

  it('un navegador sin candados no bloquea a nadie', async () => {
    vi.stubGlobal('navigator', {});
    expect(await lockProject('p')).not.toBeNull();
    expect(await lockProject('p')).not.toBeNull();
    expect((await heldLocks()).size).toBe(0);
  });
});

describe('archivos exportados', () => {
  it('los de otra pestaña abierta quedan; los propios y los de pestañas cerradas se borran', async () => {
    const files = stubOpfs();
    stubLocks();
    const store = (name: string) => files.set(name, { bytes: new Uint8Array(4), lastModified: 0 });
    const own = await claimExportName('mp3');
    expect((await heldLocks()).size).toBe(1);
    await acquireLock('finalround-studio.exports.viva', { waitMs: 10 });
    for (const name of [own, 'viva.1.mp3', 'cerrada.1.wav', 'b0b5c1de-formato-anterior.mp3']) store(name);
    await cleanupExports();
    expect([...files.keys()]).toEqual(['viva.1.mp3']);
  });
});

describe('sourcesRepo', () => {
  it('guarda y devuelve la canción con su análisis', async () => {
    await sourcesRepo.add(sourceOf('a'), analysisOf('a'));
    await sourcesRepo.add(sourceOf('b'), analysisOf('b'));
    expect((await sourcesRepo.getMany(['b', 'nadie', 'a'])).map(({ id }) => id)).toEqual(['b', 'a']);
    const analyses = await sourcesRepo.getAnalyses(['a', 'nadie']);
    expect(Object.keys(analyses)).toEqual(['a']);
    expect(analyses.a!.peaks).toEqual(new Int8Array([-3, 4]));
    await sourcesRepo.remove(['a']);
    expect(await sourcesRepo.getMany(['a'])).toEqual([]);
    expect(await sourcesRepo.getAnalyses(['a'])).toEqual({});
  });

  it('si el análisis no se puede guardar, tampoco queda la canción', async () => {
    await db.analyses.add(analysisOf('a'));
    await expect(sourcesRepo.add(sourceOf('a'), analysisOf('a'))).rejects.toThrow();
    expect(await sourcesRepo.getMany(['a'])).toEqual([]);
  });
});

describe('pcmStore', () => {
  const samples = Int16Array.from({ length: 20 }, (_, i) => i + 1);

  it('escribe por partes y lee cualquier tramo', async () => {
    stubOpfs();
    const writer = await openPcmWriter('a');
    writer.write(samples.subarray(0, 8));
    writer.write(samples.subarray(8));
    writer.close();
    const reader = await openPcmReader('a');
    expect(reader.frames).toBe(10);
    expect(await reader.read(0, 10)).toEqual(samples);
    expect(await reader.read(3, 2)).toEqual(new Int16Array([7, 8, 9, 10]));
  });

  it('fuera de la canción devuelve silencio, igual que el lector de las pruebas', async () => {
    stubOpfs();
    const writer = await openPcmWriter('a');
    writer.write(samples);
    writer.close();
    for (const reader of [await openPcmReader('a'), memoryPcmReader(samples)]) {
      expect(await reader.read(-1, 2)).toEqual(new Int16Array([0, 0, 1, 2]));
      expect(await reader.read(9, 3)).toEqual(new Int16Array([19, 20, 0, 0, 0, 0]));
      expect(await reader.read(50, 1)).toEqual(new Int16Array(2));
      expect(await reader.read(-9, 2)).toEqual(new Int16Array(4));
    }
  });

  it('abrir de nuevo empieza de cero y abort borra', async () => {
    const files = stubOpfs();
    (await openPcmWriter('a')).write(samples);
    const writer = await openPcmWriter('a');
    writer.write(samples.subarray(0, 2));
    writer.close();
    expect((await openPcmReader('a')).frames).toBe(1);
    await writer.abort();
    expect(files.size).toBe(0);
    await expect(deletePcm('a')).resolves.toBeUndefined();
    await expect(openPcmReader('a')).rejects.toThrow();
  });

  it('sin espacio avisa con un error de cuota', async () => {
    stubOpfs({ capacity: 10 });
    const writer = await openPcmWriter('a');
    let error: unknown;
    try {
      writer.write(samples);
    } catch (caught) {
      error = caught;
    }
    expect(isQuotaError(error)).toBe(true);
    expect(isQuotaError({ name: 'AbortError', inner: error })).toBe(true);
    expect(isQuotaError(new Error('otro'))).toBe(false);
  });

  it('sin OPFS dice que no hay almacenamiento', async () => {
    stubOpfs();
    expect(await isStorageSupported()).toBe(true);
    vi.stubGlobal('navigator', {});
    expect(await isStorageSupported()).toBe(false);
  });
});

describe('collectGarbage', () => {
  it('borra solo los archivos viejos sin canción: una canción se queda aunque nadie la use', async () => {
    const files = stubOpfs();
    const now = Date.now();
    const old = now - 2 * HOUR;
    await projectsRepo.create(projectOf(clipOf('used', 1000)));
    await sourcesRepo.add(sourceOf('src-used', old), analysisOf('src-used'));
    await sourcesRepo.add(sourceOf('unused', old), analysisOf('unused'));
    await sourcesRepo.add(sourceOf('recent', now), analysisOf('recent'));
    const store = (id: string, lastModified: number) => files.set(`${id}.s16`, { bytes: new Uint8Array(4), lastModified });
    store('src-used', old);
    store('unused', old);
    store('recent', now);
    store('orphan', old);
    // Una importación en curso: el archivo existe antes que la canción.
    store('importing', now);

    await collectGarbage(now);

    expect((await db.sources.toCollection().primaryKeys()).toSorted()).toEqual(['recent', 'src-used', 'unused']);
    expect((await db.analyses.toCollection().primaryKeys()).toSorted()).toEqual(['recent', 'src-used', 'unused']);
    expect((await listPcm()).map(({ sourceId }) => sourceId).toSorted()).toEqual(['importing', 'recent', 'src-used', 'unused']);
  });

  it('lo que dejó una importación cortada recién se borra enseguida, salvo que alguna pestaña esté importando', async () => {
    const files = stubOpfs();
    stubLocks();
    const now = Date.now();
    files.set('orphan.s16', { bytes: new Uint8Array(4), lastModified: now });
    const [first, second] = [await claimImports(), await claimImports()];
    await collectGarbage(now);
    first();
    await collectGarbage(now);
    expect(files.size).toBe(1);
    second();
    await vi.waitFor(async () => expect((await heldLocks()).size).toBe(0));
    await collectGarbage(now);
    expect(files.size).toBe(0);
  });

  it('una canción que otra pestaña termina de importar durante la limpieza conserva su audio', async () => {
    const files = stubOpfs();
    stubLocks();
    const now = Date.now();
    files.set('song.s16', { bytes: new Uint8Array(4), lastModified: now });
    const { query } = navigator.locks;
    vi.spyOn(navigator.locks, 'query').mockImplementation(async () => {
      await sourcesRepo.add(sourceOf('song', now), analysisOf('song'));
      return query();
    });
    await collectGarbage(now);
    expect(files.size).toBe(1);
  });
});
