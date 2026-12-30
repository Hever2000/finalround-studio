import { useEffect, useRef, useState, type RefObject } from 'react';
import { ExportError, exportProject, type ExportErrorCode, type ExportOptions } from '@/core/export';
import { startJob } from '@/core/jobs';

export type ExportState =
  | { step: 'setup' }
  | { step: 'working'; progress: number }
  | { step: 'done'; file: File; url: string; frames: number }
  | { step: 'failed'; code: ExportErrorCode };

type WithoutControls<T> = T extends unknown ? Omit<T, 'onProgress' | 'signal'> : never;
type Request = WithoutControls<ExportOptions>;

const SETUP: ExportState = { step: 'setup' };

function release(url: RefObject<string | null>): void {
  if (url.current) URL.revokeObjectURL(url.current);
  url.current = null;
}

/** Una exportación a la vez. Cerrar el panel la cancela. */
export function useExport(): { state: ExportState; start: (request: Request) => Promise<void>; cancel: () => void; reset: () => void } {
  const [state, setState] = useState<ExportState>(SETUP);
  const abort = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);

  useEffect(
    () => () => {
      abort.current?.abort();
      release(url);
    },
    [],
  );

  const start = async (request: Request) => {
    abort.current?.abort();
    release(url);
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    const finish = startJob('export');
    // Cancelada ya no hay nada que perder, aunque el worker tarde un momento en cortar.
    signal.addEventListener('abort', finish, { once: true });
    setState({ step: 'working', progress: 0 });
    try {
      const { file, frames } = await exportProject({
        ...request,
        signal,
        onProgress: (progress) => {
          if (!signal.aborted) setState({ step: 'working', progress });
        },
      });
      if (signal.aborted) return;
      url.current = URL.createObjectURL(file);
      setState({ step: 'done', file, url: url.current, frames });
    } catch (error) {
      if (signal.aborted) return;
      setState({ step: 'failed', code: error instanceof ExportError ? error.code : 'failed' });
    } finally {
      finish();
    }
  };

  return {
    state,
    start,
    cancel: () => {
      abort.current?.abort();
      setState(SETUP);
    },
    reset: () => {
      release(url);
      setState(SETUP);
    },
  };
}
