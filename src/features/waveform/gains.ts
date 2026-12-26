import { normalizationGainDb } from '@/domain/loudness';
import type { Project, SourceAnalysis } from '@/domain/project';

export type Analyses = Readonly<Record<string, SourceAnalysis | undefined>>;

export const dbToAmplitude = (db: number): number => 10 ** (db / 20);

/**
 * El ajuste de volumen parejo solo depende de qué partes se usan. Mientras se
 * arrastra un control ese dato no cambia, y medir varias canciones es lento.
 */
export function createNormalizer(): (project: Project, analyses: Analyses) => Record<string, number> {
  let lastKey = '';
  let lastAnalyses: Analyses | null = null;
  let last: Record<string, number> = {};
  return (project, analyses) => {
    const key = `${project.normalize}|${project.clips.map(({ sourceId, start, end }) => `${sourceId}:${start}:${end}`).join('|')}`;
    if (key !== lastKey || analyses !== lastAnalyses) {
      lastKey = key;
      lastAnalyses = analyses;
      last = normalizationGainDb(project, analyses);
    }
    return last;
  };
}
