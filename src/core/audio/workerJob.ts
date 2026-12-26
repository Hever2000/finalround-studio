/** Un trabajo por worker: al terminarlo se libera toda la memoria que usó. */

type JobRequest<Request> = { type: 'start'; request: Request } | { type: 'abort' };

type JobResponse<Result> = { type: 'progress'; progress: number } | { type: 'done'; result: Result } | { type: 'error'; code: string; detail: string };

export interface JobControls {
  /** De 0 a 1. */
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

/** Cuánto se espera a que un trabajo cancelado limpie lo suyo antes de cortarlo. */
const ABORT_GRACE_MS = 2000;

/** Error de un worker, con el código que mandó. Un worker que se cae da `crashed`. */
export class JobError extends Error {
  readonly code: string;

  constructor(code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'JobError';
    this.code = code;
  }
}

/** Lado del worker. `codeOf` clasifica los errores, que no cruzan enteros entre hilos. */
export function serveJob<Request, Result>(run: (request: Request, controls: Required<JobControls>) => Promise<Result>, codeOf: (error: unknown) => string): void {
  const controller = new AbortController();
  const send = (response: JobResponse<Result>) => self.postMessage(response);
  self.onmessage = ({ data }: MessageEvent<JobRequest<Request>>) => {
    if (data.type === 'abort') {
      controller.abort();
      return;
    }
    run(data.request, { signal: controller.signal, onProgress: (progress) => send({ type: 'progress', progress }) }).then(
      (result) => send({ type: 'done', result }),
      (error: unknown) => {
        const cause = error instanceof Error ? error.cause : undefined;
        send({ type: 'error', code: codeOf(error), detail: String(cause ?? error) });
      },
    );
  };
}

/** Lado de la página. Falla con `JobError`; si se canceló, con el código `aborted`. */
export function runJob<Request, Result>(worker: Worker, request: Request, { onProgress, signal }: JobControls): Promise<Result> {
  const send = (message: JobRequest<Request>) => worker.postMessage(message);
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  return new Promise<Result>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<JobResponse<Result>>) => {
      if (data.type === 'progress') onProgress?.(data.progress);
      else if (data.type === 'done') resolve(data.result);
      else reject(new JobError(data.code, data.detail));
    };
    worker.onerror = (event) => reject(new JobError('crashed', event.message));
    abort = () => {
      send({ type: 'abort' });
      graceTimer = setTimeout(() => reject(new JobError('aborted', 'sin respuesta')), ABORT_GRACE_MS);
    };
    if (signal?.aborted) {
      reject(new JobError('aborted', 'antes de empezar'));
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    send({ type: 'start', request });
  }).finally(() => {
    clearTimeout(graceTimer);
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  });
}
