const format = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });

/** En unidades decimales, como las muestran los teléfonos. */
export function formatBytes(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e7) return `${format.format(bytes / 1e6)} MB`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`;
  return `${format.format(bytes / 1e9)} GB`;
}
