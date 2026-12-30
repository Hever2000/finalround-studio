import { serveJob } from '../audio/workerJob';
import { ImportError } from './importError';
import { importToStorage } from './importToStorage';

export interface ImportRequest {
  sourceId: string;
  file: File;
}

serveJob(
  ({ file, sourceId }: ImportRequest, controls) => importToStorage(file, sourceId, controls),
  (error) => (error instanceof ImportError ? error.code : 'unknown'),
);
