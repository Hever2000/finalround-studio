import mp3Url from 'wasm-media-encoders/wasm/mp3?url';
import type { Project, Source } from '@/domain/project';
import { createPcmLibrary, loadStretchPool } from '../audio/sources';
import { loadWasmModule } from '../audio/wasm';
import { serveJob } from '../audio/workerJob';
import { ProjectRenderer } from '../render';
import { isQuotaError } from '../storage/storage';
import { ExportError } from './exportError';
import { openExportWriter } from './exportStore';
import type { ExportFormat } from './format';
import { createMp3Encoder } from './mp3Encoder';
import { createWavEncoder } from './wavEncoder';
import { writeExport } from './writeExport';

export interface ExportRequest {
  name: string;
  project: Project;
  sources: Source[];
  normalizationDb: Record<string, number>;
  target: ExportFormat;
}

export interface ExportSummary {
  frames: number;
  bytes: number;
}

const createEncoder = async (target: ExportFormat) =>
  target.format === 'wav' ? createWavEncoder(target.quality) : createMp3Encoder(await loadWasmModule(mp3Url), target.quality);

function codeOf(error: unknown): string {
  if (error instanceof ExportError) return error.code;
  if (isQuotaError(error)) return 'quota';
  return error instanceof DOMException && error.name === 'NotFoundError' ? 'missing-source' : 'failed';
}

serveJob(async ({ name, target, ...content }: ExportRequest, controls): Promise<ExportSummary> => {
  const [stretchPool, encoder] = await Promise.all([loadStretchPool(), createEncoder(target)]);
  const renderer = new ProjectRenderer({ ...content, stretchPool, openPcm: createPcmLibrary() });
  const writer = await openExportWriter(name);
  try {
    return await writeExport({ renderer, encoder, write: writer.write, ...controls });
  } finally {
    writer.close();
  }
}, codeOf);
