import { normalizationGainDb } from '@/domain/loudness';
import { soloProject } from '@/domain/operations';
import type { Project, Source, SourceAnalysis } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { JobError, runJob, type JobControls } from '../audio/workerJob';
import { estimateStorage } from '../storage/storage';
import type { ExportRequest, ExportSummary } from './export.worker';
import { ExportError, isExportErrorCode } from './exportError';
import { claimExportName, cleanupExports, readExport } from './exportStore';
import { estimateExportSize, MAX_WAV_BYTES, type ExportFormat } from './format';

export type ExportOptions = ExportFormat &
  JobControls & {
    project: Project;
    sources: readonly Source[];
    analyses: readonly SourceAnalysis[];
    /** Exporta ese clip solo. Sin valor, el proyecto entero. */
    onlyClipId?: string;
    /** Sin extensión. */
    fileName: string;
  };

export interface ExportResult extends ExportSummary {
  /** Vive en el almacenamiento de la app hasta la próxima exportación de esta pestaña: no ocupa memoria. */
  file: File;
}

const MIME = { mp3: 'audio/mpeg', wav: 'audio/wav' } as const;

/** Caracteres que algún sistema no acepta en un nombre de archivo, y espacios de más. */
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\s]+/g;

/** Lo que admiten los sistemas para el nombre completo. */
const MAX_NAME_BYTES = 255;

function safeName(name: string, extension: string): string {
  const encoder = new TextEncoder();
  let left = MAX_NAME_BYTES - encoder.encode(extension).length;
  let short = '';
  // De a caracteres enteros: una letra o un emoji pueden ocupar varios bytes.
  for (const character of name.replace(FORBIDDEN, ' ').trim()) {
    left -= encoder.encode(character).length;
    if (left < 0) break;
    short += character;
  }
  return `${short.trim() || 'FinalRound Studio'}${extension}`;
}

async function prepare(frames: number, { format, quality }: ExportFormat): Promise<void> {
  if (!(frames > 0)) throw new ExportError('empty');
  const bytes = estimateExportSize(frames, format, quality);
  if (format === 'wav' && bytes > MAX_WAV_BYTES) throw new ExportError('too-long');
  try {
    await cleanupExports();
  } catch (cause) {
    throw new ExportError('storage-unavailable', { cause });
  }
  const estimate = await estimateStorage();
  if (estimate && estimate.quotaBytes - estimate.usedBytes < bytes) throw new ExportError('quota');
}

/** Crea el archivo de audio con todos los cambios aplicados. Se puede usar mientras suena. */
export async function exportProject(options: ExportOptions): Promise<ExportResult> {
  const { project, sources, analyses, onlyClipId, format, quality, fileName, onProgress, signal } = options;
  if (signal?.aborted) throw new ExportError('aborted');
  const content = onlyClipId ? soloProject(project, onlyClipId) : project;
  await prepare(layoutProject(content).total, options);
  const name = await claimExportName(format);
  const request: ExportRequest = {
    name,
    project: content,
    sources: [...sources],
    // Se mide en el proyecto entero: un clip solo tiene que sonar como en la pieza.
    normalizationDb: normalizationGainDb(project, Object.fromEntries(analyses.map((analysis) => [analysis.sourceId, analysis]))),
    target: { format, quality } as ExportFormat,
  };
  try {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    const summary = await runJob<ExportRequest, ExportSummary>(worker, request, { onProgress, signal });
    const file = new File([await readExport(name)], safeName(fileName, `.${format}`), { type: MIME[format] });
    return { ...summary, file };
  } catch (cause) {
    await cleanupExports().catch(() => {});
    const code = cause instanceof JobError && isExportErrorCode(cause.code) ? cause.code : 'failed';
    throw new ExportError(code, { cause });
  }
}
