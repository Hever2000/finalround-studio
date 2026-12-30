import { useEffect } from 'react';
import { es } from '@/core/i18n';
import { secondsToFrames } from '@/domain/project';
import { showToast } from '@/ui/toast';
import type { EditorController } from './model/EditorController';
import { splitHere } from './tools/useToolActions';

const isTyping = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.matches('input:not([type="range"]), textarea, select');

/** Un control con foco usa esa tecla para sí. Un botón recién clickeado no: ahí Espacio sigue siendo reproducir. */
const ownsKey = (target: EventTarget | null, key: string): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (key === ' ') return target.matches('button:focus-visible, a:focus-visible');
  return key.startsWith('Arrow') && target.matches('input[type="range"]');
};

function deleteSelected(controller: EditorController): void {
  const { selectedClipId } = controller.store.getState();
  if (!selectedClipId) return;
  controller.removeClip(selectedClipId);
  showToast(es.editor.fragmentDeleted);
}

/** `true` si la tecla hacía algo. */
export function runShortcut(controller: EditorController, event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): boolean {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.altKey) return false;
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z' && !event.shiftKey) {
      if (controller.undo()) showToast(es.editor.undone);
    } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
      if (controller.redo()) showToast(es.editor.redone);
    } else return false;
    return true;
  }
  const step = secondsToFrames(event.shiftKey ? 5 : 1);
  const move = (frames: number) => controller.seekVisible(controller.position.getState().frame + frames);
  switch (key) {
    case ' ':
      controller.togglePlay();
      return true;
    case 'ArrowLeft':
      move(-step);
      return true;
    case 'ArrowRight':
      move(step);
      return true;
    case 'Home':
      controller.seekVisible(0);
      return true;
    case 's':
      if (controller.total > 0) splitHere(controller);
      return true;
    case 'Delete':
    case 'Backspace':
      deleteSelected(controller);
      return true;
    case '+':
    case '=':
      controller.zoom(1.5);
      return true;
    case '-':
      controller.zoom(1 / 1.5);
      return true;
    case 'Escape':
      if (controller.store.getState().drag) controller.cancelDrag();
      else if (controller.store.getState().panel) controller.closePanel();
      else controller.selectClip(null);
      return true;
    default:
      return false;
  }
}

export function useShortcuts(controller: EditorController): void {
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      // Con un panel modal abierto, el teclado es del panel.
      if (event.defaultPrevented || isTyping(event.target) || ownsKey(event.target, event.key) || document.querySelector('dialog[open]')) return;
      if (runShortcut(controller, event)) event.preventDefault();
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [controller]);
}
