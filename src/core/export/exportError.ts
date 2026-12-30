const CODES = ['empty', 'too-long', 'missing-source', 'quota', 'storage-unavailable', 'aborted', 'failed'] as const;

export type ExportErrorCode = (typeof CODES)[number];

export const isExportErrorCode = (code: string): code is ExportErrorCode => (CODES as readonly string[]).includes(code);

export class ExportError extends Error {
  readonly code: ExportErrorCode;

  constructor(code: ExportErrorCode, options?: ErrorOptions) {
    super(`No se pudo exportar: ${code}`, options);
    this.name = 'ExportError';
    this.code = code;
  }
}
