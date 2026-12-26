import { es } from '@/core/i18n';
import { updateClip } from '@/domain/operations';
import { clipAt } from '@/domain/timeline';
import { showToast } from '@/ui/toast';
import { useController } from '../model/context';
import type { EditorController } from '../model/EditorController';
import { layoutOf } from '../model/layout';
import type { EditorTool } from './toolList';

export interface ToolHandlers {
  pickSongs: () => void;
  openOrder: () => void;
}

function toggleMute(controller: EditorController): void {
  const id = controller.ensureSelected();
  if (!id) return showToast(es.editor.inSilence);
  controller.edit((project) => updateClip(project, id, { muted: !project.clips.find((clip) => clip.id === id)?.muted }));
}

const HINT_KEY = 'finalround-studio.block-hint';

/** `true` una sola vez por dispositivo. */
function takeHint(): boolean {
  try {
    if (localStorage.getItem(HINT_KEY) !== null) return false;
    localStorage.setItem(HINT_KEY, 'shown');
    return true;
  } catch {
    return false;
  }
}

export function splitHere(controller: EditorController): void {
  if (controller.split()) {
    // El corte se ve en la onda; que las partes se pueden mover, la primera vez se cuenta.
    if (takeHint()) showToast(es.editor.splitHint);
    return;
  }
  const isSilence = clipAt(layoutOf(controller.project), controller.position.getState().frame) === null && controller.position.getState().frame < controller.total;
  showToast(isSilence ? es.editor.cannotSplitSilence : es.editor.cannotSplit);
}

function deleteClip(controller: EditorController): void {
  const id = controller.ensureSelected();
  if (!id) return showToast(es.editor.inSilence);
  controller.removeClip(id);
  showToast(es.editor.fragmentDeleted);
}

function keepClip(controller: EditorController): void {
  const id = controller.ensureSelected();
  if (!id) return showToast(es.editor.inSilence);
  controller.keepClip(id);
  showToast(es.editor.kept);
}

/** Qué hace cada herramienta al tocarla. */
export function useToolActions({ pickSongs, openOrder }: ToolHandlers): (tool: EditorTool) => void {
  const controller = useController();
  return (tool) => {
    if (tool === 'add') return pickSongs();
    if (controller.project.clips.length === 0) return showToast(es.editor.needsSong);
    switch (tool) {
      case 'order':
        return openOrder();
      case 'split':
        return splitHere(controller);
      case 'mute':
        return toggleMute(controller);
      case 'duplicate':
        if (!controller.ensureSelected()) return showToast(es.editor.inSilence);
        controller.duplicateSelected();
        return showToast(es.editor.fragmentDuplicated);
      case 'delete':
        return deleteClip(controller);
      case 'keep':
        return keepClip(controller);
      case 'normalize':
        return void controller.openPanel('master');
      default:
        if (!controller.openPanel(tool)) showToast(es.editor.inSilence);
    }
  };
}
