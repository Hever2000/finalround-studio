import { useLiveQuery } from 'dexie-react-hooks';
import { projectsRepo, sourcesRepo } from '@/core/db';
import { listPcm, pcmBytes } from '@/core/storage';
import type { Project, Source } from '@/domain/project';
import type { Analyses } from '@/features/waveform';

export interface Song {
  source: Source;
  /** Lo que ocupa su audio. */
  bytes: number;
  /** El navegador puede borrar el audio para liberar espacio. Importarla otra vez lo recupera. */
  isMissing: boolean;
  /** Los proyectos que la usan. */
  projects: readonly Project[];
}

export interface SongLibrary {
  songs: readonly Song[];
  analyses: Analyses;
  bytes: number;
}

/** Las últimas importadas primero. `undefined` mientras se leen. */
export function useSongs(): SongLibrary | undefined {
  return useLiveQuery(async () => {
    // La base primero: después de esperar otra cosa, Dexie ya no sabe qué se leyó y no avisa los cambios.
    const sources = await sourcesRepo.list();
    const usage = await projectsRepo.usage();
    const analyses = await sourcesRepo.getAnalyses(sources.map(({ id }) => id));
    const files = new Map((await listPcm()).map(({ sourceId, bytes }) => [sourceId, bytes]));
    const songs = sources.map((source): Song => {
      const bytes = files.get(source.id) ?? 0;
      return { source, bytes, isMissing: bytes < pcmBytes(source.frames), projects: usage.get(source.id) ?? [] };
    });
    return { songs, analyses, bytes: songs.reduce((sum, song) => sum + song.bytes, 0) };
  });
}

/** Cuántas hay, sin leerlas. `undefined` mientras se cuenta. */
export const useSongCount = (): number | undefined => useLiveQuery(() => sourcesRepo.count());

const simplify = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Sin mirar acentos ni mayúsculas. */
export function filterSongs(songs: readonly Song[], query: string): readonly Song[] {
  const wanted = simplify(query.trim());
  return wanted ? songs.filter(({ source }) => simplify(source.name).includes(wanted)) : songs;
}

/** Suma o quita una canción de las elegidas, que quedan en el orden en que se tocaron. */
export const toggleSong = (chosen: readonly string[], id: string): string[] => (chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id]);

/** Las elegidas que siguen en la lista, en su orden. */
export function chosenSources(songs: readonly Song[], chosen: readonly string[]): Source[] {
  const byId = new Map(songs.map(({ source }) => [source.id, source]));
  return chosen.flatMap((id) => byId.get(id) ?? []);
}
