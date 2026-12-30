import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobError, type JobControls } from '@/core/audio/workerJob';
import { db, lockProject, projectsRepo, sourcesRepo } from '@/core/db';
import { importAudioFile } from '@/core/import';
import { fingerprintOf } from '@/core/import/fingerprint';
import { importToStorage } from '@/core/import/importToStorage';
import type { ImportRequest } from '@/core/import/import.worker';
import { deletePcm, isPcmComplete, openPcmReader, removeSong } from '@/core/storage';
import type { Source } from '@/domain/project';
import { stubLocalStorage, stubLocks } from '../helpers/fakeBrowser';
import { stubOpfs } from '../helpers/fakeOpfs';
import { wavFile } from '../helpers/audioFiles';
import { noise } from '../helpers/audioSignals';
import { clipOf, projectOf } from '../helpers/projects';

const decodes = vi.fn<(sourceId: string) => void>();
/** Con un valor, el worker falla así. */
let crash: Error | null = null;

// El worker de verdad necesita un navegador: se corre lo mismo en este hilo.
vi.mock('@/core/audio/workerJob', async (original) => ({
  ...(await original<typeof import('@/core/audio/workerJob')>()),
  runJob: (_: Worker, { file, sourceId }: ImportRequest, options: JobControls) => {
    decodes(sourceId);
    if (crash) return Promise.reject(crash);
    return importToStorage(file, sourceId, options);
  },
}));

const audio = (seed: number, frames = 20_000) => wavFile([noise(frames, 0.4, seed)]);
const fileOf = (name: string, bytes = audio(1)) => new File([bytes], name);

let files: ReturnType<typeof stubOpfs>;

beforeEach(async () => {
  await Promise.all([db.projects.clear(), db.sources.clear(), db.analyses.clear()]);
  files = stubOpfs();
  stubLocks();
  stubLocalStorage();
  vi.stubGlobal('Worker', vi.fn());
  decodes.mockClear();
  crash = null;
});

describe('huella de un archivo', () => {
  it('depende de todo el contenido, y no del nombre', async () => {
    const big = new Uint8Array(9 * 1024 * 1024 + 17);
    const same = await fingerprintOf(new File([big], 'a.wav'));
    expect(await fingerprintOf(new File([big], 'b.wav'))).toBe(same);
    for (const position of [0, 4 * 1024 * 1024, 6_000_000, big.length - 1]) {
      const other = big.slice();
      other[position] = 1;
      expect(await fingerprintOf(new Blob([other])), `byte ${position}`).not.toBe(same);
    }
    expect(await fingerprintOf(new Blob([big.subarray(1)]))).not.toBe(same);
  });
});

describe('volver a importar', () => {
  it('el mismo archivo, aunque cambie de nombre, reusa la canción guardada', async () => {
    const first = await importAudioFile(fileOf('Tango.wav'));
    const again = await importAudioFile(fileOf('Tango (1).wav'));
    expect(again).toEqual(first);
    expect(decodes).toHaveBeenCalledOnce();
    expect(await sourcesRepo.list()).toEqual([first]);
    expect(files.size).toBe(1);
  });

  it('otro audio con el mismo nombre es otra canción', async () => {
    const first = await importAudioFile(fileOf('Tango.wav'));
    const other = await importAudioFile(fileOf('Tango.wav', audio(2)));
    expect(other.id).not.toBe(first.id);
    expect(await sourcesRepo.list()).toHaveLength(2);
  });

  it('si el navegador borró el audio, lo recupera con el mismo id', async () => {
    const source = await importAudioFile(fileOf('Tango.wav'));
    await deletePcm(source.id);
    expect(await isPcmComplete(source)).toBe(false);
    expect((await importAudioFile(fileOf('Tango.wav'))).id).toBe(source.id);
    expect(await isPcmComplete(source)).toBe(true);
    expect((await openPcmReader(source.id)).frames).toBe(20_000);
    expect(await sourcesRepo.list()).toHaveLength(1);
  });

  it.each([true, false])('reconoce una canción guardada antes de que hubiera huellas (con su audio: %s)', async (hasAudio) => {
    const { fingerprint: _none, ...old }: Source = await importAudioFile(fileOf('Tango.wav'));
    await db.sources.put(old);
    if (!hasAudio) await deletePcm(old.id);
    const again = await importAudioFile(fileOf('Tango.wav'));
    expect(again.id).toBe(old.id);
    expect(await sourcesRepo.list()).toEqual([again]);
    expect([...files.keys()]).toEqual([`${old.id}.s16`]);
    expect(await isPcmComplete(again)).toBe(true);
    // Desde ahora tiene huella: la próxima ni se decodifica.
    decodes.mockClear();
    await importAudioFile(fileOf('Tango.wav'));
    expect(decodes).not.toHaveBeenCalled();
  });

  it('uno que no se puede leer no deja nada guardado', async () => {
    await expect(importAudioFile(new File(['no es audio'], 'x.mp3'))).rejects.toMatchObject({ code: 'unsupported' });
    expect(await sourcesRepo.list()).toEqual([]);
    expect(files.size).toBe(0);
  });
});

describe('la causa de una importación que falla', () => {
  it.each(['NotReadableError', 'NotFoundError'])('un archivo que el sistema no entrega (%s) no está dañado', async (name) => {
    const file = fileOf('Tango.wav');
    file.slice = () => Object.assign(new Blob(), { arrayBuffer: () => Promise.reject(new DOMException('', name)) });
    await expect(importAudioFile(file)).rejects.toMatchObject({ code: 'unreadable' });
  });

  it.each(['', 'Out of memory'])('un worker que no carga o se cae (%s) no culpa al archivo', async (detail) => {
    crash = new JobError('crashed', detail);
    await expect(importAudioFile(fileOf('Tango.wav'))).rejects.toMatchObject({ code: 'unknown' });
    expect(files.size).toBe(0);
  });

  it('la base de datos que falla tampoco es un archivo dañado, y no queda nada escrito', async () => {
    vi.spyOn(sourcesRepo, 'add').mockRejectedValue(new DOMException('', 'InvalidStateError'));
    await expect(importAudioFile(fileOf('Tango.wav'))).rejects.toMatchObject({ code: 'unknown' });
    expect(files.size).toBe(0);
  });
});

describe('biblioteca', () => {
  it('lista primero las últimas importadas, las use alguien o no', async () => {
    const clock = vi.spyOn(Date, 'now');
    for (const [index, name] of ['a', 'b', 'c'].entries()) {
      clock.mockReturnValue(1000 * (index + 1));
      await importAudioFile(fileOf(`${name}.wav`, audio(index + 1)));
    }
    expect((await sourcesRepo.list()).map(({ name }) => name)).toEqual(['c', 'b', 'a']);
  });

  it('eliminar una canción borra su fila, su análisis y su archivo, y deja las demás', async () => {
    const [song, other] = [await importAudioFile(fileOf('a.wav')), await importAudioFile(fileOf('b.wav', audio(2)))];
    const project = projectOf(clipOf('x', 1000, { sourceId: song.id }));
    await projectsRepo.create(project);
    expect(await removeSong(song.id)).toEqual({ busy: [] });
    expect(await sourcesRepo.list()).toEqual([other]);
    expect(Object.keys(await sourcesRepo.getAnalyses([song.id, other.id]))).toEqual([other.id]);
    expect([...files.keys()]).toEqual([`${other.id}.s16`]);
    // El proyecto sigue, y se puede volver a abrir.
    expect(await projectsRepo.get(project.id)).toEqual(project);
    expect(await lockProject(project.id)).not.toBeNull();
  });

  it('no la elimina si un proyecto que la usa está abierto en otra pestaña', async () => {
    const song = await importAudioFile(fileOf('a.wav'));
    const [open, closed] = [projectOf(clipOf('x', 1000, { sourceId: song.id })), projectOf(clipOf('y', 1000, { sourceId: song.id }))];
    await projectsRepo.create({ ...open, name: 'Gala' });
    await projectsRepo.create(closed);
    const release = await lockProject(open.id);
    expect(await removeSong(song.id)).toEqual({ busy: ['Gala'] });
    expect(await sourcesRepo.list()).toEqual([song]);
    expect(await isPcmComplete(song)).toBe(true);
    // Soltó el del otro proyecto.
    expect(await lockProject(closed.id)).not.toBeNull();
    release!();
  });
});
