import { useRef, type ReactNode } from 'react';
import { AUDIO_ACCEPT } from './files';

/** Abre el selector del sistema. `input` tiene que estar en la página. */
export function useFilePicker(onFiles: (files: File[]) => void): { input: ReactNode; pick: () => void } {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={ref}
      type="file"
      accept={AUDIO_ACCEPT}
      multiple
      hidden
      data-testid="file-input"
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        // Vacío, permite volver a elegir el mismo archivo.
        event.target.value = '';
        if (files.length > 0) onFiles(files);
      }}
    />
  );
  return { input, pick: () => ref.current?.click() };
}
