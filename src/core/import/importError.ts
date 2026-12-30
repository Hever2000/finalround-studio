/** `corrupt` es solo lo que el decodificador rechaza. `unknown`, lo que falló sin que el archivo tenga la culpa. */
const CODES = ['unsupported', 'corrupt', 'empty', 'unreadable', 'quota', 'storage-unavailable', 'aborted', 'unknown'] as const;

export type ImportErrorCode = (typeof CODES)[number];

export const isImportErrorCode = (code: string): code is ImportErrorCode => (CODES as readonly string[]).includes(code);

export class ImportError extends Error {
  readonly code: ImportErrorCode;

  constructor(code: ImportErrorCode, options?: ErrorOptions) {
    super(`No se pudo importar: ${code}`, options);
    this.name = 'ImportError';
    this.code = code;
  }
}

/** El sistema no entrega el archivo: está en la nube sin descargar, o ya no está. */
export const isReadError = (error: unknown): boolean => error instanceof DOMException && ['NotReadableError', 'NotFoundError'].includes(error.name);
