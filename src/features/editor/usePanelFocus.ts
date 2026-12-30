import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { PanelId } from './model/EditorController';

/** El foco está en algo que se quitó o se ocultó: el teclado y el lector de pantalla volverían al comienzo. */
const isLost = (active: Element | null): boolean => !active || active === document.body || active.getClientRects().length === 0;

/**
 * En el teléfono, el panel toma el lugar de la barra que lo abrió. Lleva el foco a su
 * título, que no abre el teclado, y al cerrarlo lo devuelve al botón. Si el foco sigue en
 * algo a la vista, no lo mueve. Devuelve dónde va el panel.
 */
export function usePanelFocus(panel: PanelId | null): RefObject<HTMLDivElement | null> {
  const slot = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (panel === null) {
      if (isLost(active)) opener.current?.focus({ preventScroll: true });
      opener.current = null;
      return;
    }
    if (active instanceof HTMLElement && active !== document.body && !slot.current?.contains(active)) opener.current = active;
    if (isLost(active)) slot.current?.querySelector('h2')?.focus({ preventScroll: true });
  }, [panel]);

  return slot;
}
