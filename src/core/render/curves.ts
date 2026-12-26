const HALF_PI = Math.PI / 2;

/** Fade de 0 a 1 (coseno elevado): sin quiebres en las puntas y con 0 y 1 exactos. */
export function fadeGain(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return Math.sin(progress * HALF_PI) ** 2;
}

/**
 * Transición de potencia constante entre dos sonidos distintos: el volumen
 * percibido no baja en el medio. `progress` va de 0 a 1.
 */
export const crossfadeIn = (progress: number): number => Math.sin(progress * HALF_PI);
export const crossfadeOut = (progress: number): number => Math.cos(progress * HALF_PI);
