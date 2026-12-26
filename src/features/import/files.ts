/** Con extensiones además de tipos: iOS y algunos Android no reconocen todos los tipos. */
export const AUDIO_ACCEPT = 'audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,.mp3,.wav';

/** Archivos elegidos en el inicio, a la espera de que se abra el editor de su proyecto. */
const handoffs = new Map<string, readonly File[]>();

export function handOffFiles(projectId: string, files: readonly File[]): void {
  handoffs.set(projectId, files);
}

export function takeFiles(projectId: string): readonly File[] {
  const files = handoffs.get(projectId) ?? [];
  handoffs.delete(projectId);
  return files;
}
