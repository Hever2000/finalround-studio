import type { Source, SourceAnalysis } from '@/domain/project';
import { db } from './database';

/** Lo mismo decodificado: el análisis sale de cada muestra del audio. */
const isSameAudio = (a: Omit<SourceAnalysis, 'sourceId'>, b: Omit<SourceAnalysis, 'sourceId'>): boolean =>
  a.peak === b.peak && isSameList(a.peaks, b.peaks) && isSameList(a.loudnessBlocks, b.loudnessBlocks);
const isSameList = (a: Int8Array | Float32Array, b: Int8Array | Float32Array): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

const isFound = <T>(row: T | undefined): row is T => row !== undefined;

export const sourcesRepo = {
  /** La biblioteca: las últimas importadas primero. */
  list: async (): Promise<Source[]> => (await db.sources.toArray()).toSorted((a, b) => b.createdAt - a.createdAt),

  count: (): Promise<number> => db.sources.count(),

  /** Recorre todas: son pocas filas chicas, y así no hace falta un índice ni otra versión de la base. */
  findByFingerprint: (fingerprint: string): Promise<Source | undefined> => db.sources.filter((source) => source.fingerprint === fingerprint).first(),

  /** Una canción importada antes de que hubiera huellas, con el mismo audio. */
  async findUnmarkedTwin(frames: number, analysis: Omit<SourceAnalysis, 'sourceId'>): Promise<Source | undefined> {
    const candidates = await db.sources.filter((source) => source.fingerprint === undefined && source.frames === frames).toArray();
    const analyses = await sourcesRepo.getAnalyses(candidates.map(({ id }) => id));
    return candidates.find(({ id }) => analyses[id] && isSameAudio(analyses[id], analysis));
  },

  async setFingerprint(source: Source, fingerprint: string): Promise<Source> {
    await db.sources.update(source.id, { fingerprint });
    return { ...source, fingerprint };
  },

  /** El audio se volvió a escribir. Guardarla de nuevo avisa a las listas que la muestran. */
  async restore(source: Source, analysis: SourceAnalysis): Promise<void> {
    await db.transaction('rw', db.sources, db.analyses, async () => {
      await db.sources.put(source);
      await db.analyses.put(analysis);
    });
  },

  /** Todo o nada. El PCM ya tiene que estar escrito: una canción guardada siempre tiene audio. */
  async add(source: Source, analysis: SourceAnalysis): Promise<void> {
    await db.transaction('rw', db.sources, db.analyses, async () => {
      await db.sources.add(source);
      await db.analyses.add(analysis);
    });
  },

  /** En el orden pedido, sin las que falten. */
  getMany: async (ids: readonly string[]): Promise<Source[]> => (await db.sources.bulkGet([...ids])).filter(isFound),

  /** Por id de canción, como los pide `normalizationGainDb`. */
  async getAnalyses(ids: readonly string[]): Promise<Record<string, SourceAnalysis>> {
    const analyses = (await db.analyses.bulkGet([...ids])).filter(isFound);
    return Object.fromEntries(analyses.map((analysis) => [analysis.sourceId, analysis]));
  },

  /** Solo los datos: el archivo PCM se borra con `deletePcm`. */
  async remove(ids: readonly string[]): Promise<void> {
    await db.transaction('rw', db.sources, db.analyses, async () => {
      await db.sources.bulkDelete([...ids]);
      await db.analyses.bulkDelete([...ids]);
    });
  },
};
