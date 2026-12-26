const CODES = ['unsupported', 'corrupt', 'empty', 'quota', 'storage-unavailable', 'aborted'] as const;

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
