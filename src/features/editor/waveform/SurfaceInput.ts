import { clipAt } from '@/domain/timeline';
import type { EditorController } from '../model/EditorController';
import { layoutOf } from '../model/layout';
import { canZoomOut, edgeScroll, isOnPlayhead, timeToX, xToTime } from './geometry';
import { GestureRecognizer, type Grab } from './gestures';

/** Repite por cuadro mientras `step` devuelva `true`. */
export class FrameLoop {
  #frame = 0;

  start(step: (elapsed: number) => boolean): void {
    this.stop();
    let last = performance.now();
    const run = (now: number) => {
      const elapsed = Math.min(50, now - last);
      last = now;
      if (step(elapsed)) this.#frame = requestAnimationFrame(run);
    };
    this.#frame = requestAnimationFrame(run);
  }

  stop(): void {
    cancelAnimationFrame(this.#frame);
  }
}

/** A esta distancia, en píxeles, un fragmento se pega al anterior. */
const SNAP_PX = 8;
/** Agarrar algo cerca del borde de la pantalla no tiene que desplazarla: solo ir hacia él. */
const SCROLL_AFTER_PX = 8;

const partOf = (target: EventTarget | null): Grab | null => (target instanceof Element ? (target.closest<HTMLElement>('[data-part]')?.dataset.part as Grab | undefined) : undefined) ?? null;

/**
 * Conecta los dedos, el mouse y la rueda con el editor. Los controles del fragmento
 * elegido están adentro: así dos dedos siguen pellizcando aunque uno caiga en ellos.
 * Devuelve cómo desconectarlos.
 */
export function attachSurfaceInput(surface: HTMLElement, controller: EditorController): () => void {
  const loop = new FrameLoop();
  let pointerX = 0;
  let grabbed: { x: number; time: number } | null = null;
  /** Dónde está la línea respecto del dedo que la agarró: así no salta. */
  let playheadOffset = 0;
  let isScrubbing = false;

  const xOf = (event: MouseEvent) => event.clientX - surface.getBoundingClientRect().left;
  const playheadX = () => timeToX(controller.view.getState().view, controller.position.getState().frame);
  /** Un control del fragmento le gana a la línea. */
  const grabAt = (target: EventTarget | null, x: number, isMouse: boolean): Grab | null =>
    partOf(target) ?? (isOnPlayhead(x, playheadX(), controller.view.getState().width, isMouse) ? 'playhead' : null);
  /** Mientras se arrastra, el puntero es de la superficie, y muestra su cursor. */
  const setCursor = (cursor: '' | 'ew-resize' | 'grabbing') => {
    surface.style.cursor = cursor;
  };

  const moveBlock = () => {
    const { view } = controller.view.getState();
    if (grabbed) controller.dragBy(xToTime(view, pointerX) - grabbed.time, SNAP_PX * view.framesPerPx);
  };
  const movePlayhead = () => controller.scrubTo(xToTime(controller.view.getState().view, pointerX + playheadOffset));

  /** Cerca de un costado, desplaza la vista y repite `move` aunque el dedo esté quieto. */
  const scrollAtEdges = (fromX: number, move: () => void, isActive: () => boolean) => {
    loop.start(() => {
      const delta = edgeScroll(pointerX, controller.view.getState().width);
      if (delta !== 0 && (pointerX - fromX) * Math.sign(delta) > SCROLL_AFTER_PX) {
        controller.pan(-delta);
        move();
      }
      return isActive();
    });
  };

  const recognizer = new GestureRecognizer({
    getView: () => controller.view.getState().view,
    getBounds: () => ({ width: controller.view.getState().width, total: controller.total }),
    setView: (view) => controller.setView(view),
    pan: (deltaPx) => {
      if (canZoomOut(controller.view.getState().view, { width: controller.view.getState().width, total: controller.total })) setCursor('grabbing');
      controller.pan(deltaPx);
    },
    tap: (x) => tapAt(controller, x),
    dragBlock: (part, fromX, toX) => {
      pointerX = toX;
      if (!grabbed) {
        if (!controller.startDrag(part)) return;
        grabbed = { x: fromX, time: xToTime(controller.view.getState().view, fromX) };
        setCursor(part === 'move' ? 'grabbing' : 'ew-resize');
        scrollAtEdges(fromX, moveBlock, () => grabbed !== null && controller.store.getState().drag !== null);
      }
      moveBlock();
    },
    dragPlayhead: (fromX, toX) => {
      pointerX = toX;
      if (!isScrubbing) {
        isScrubbing = true;
        controller.startScrub();
        setCursor('ew-resize');
        scrollAtEdges(fromX, movePlayhead, () => isScrubbing);
      }
      movePlayhead();
    },
    dropPlayhead: () => {
      isScrubbing = false;
      loop.stop();
      controller.endScrub();
    },
    dropBlock: () => {
      grabbed = null;
      controller.commit();
    },
    cancelBlock: () => {
      grabbed = null;
      controller.cancelDrag();
    },
    release: (velocity) => {
      if (Math.abs(velocity) < 0.2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      let speed = velocity;
      loop.start((elapsed) => {
        controller.pan(speed * elapsed);
        speed *= 0.995 ** elapsed;
        return Math.abs(speed) > 0.03;
      });
    },
  });

  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    if (!grabbed && !isScrubbing) loop.stop();
    surface.setPointerCapture(event.pointerId);
    const x = xOf(event);
    const isMouse = event.pointerType === 'mouse';
    if (!isScrubbing) playheadOffset = playheadX() - x;
    recognizer.down(event.pointerId, x, isMouse, grabAt(event.target, x, isMouse));
  };
  const move = (event: PointerEvent) => {
    if (event.buttons === 0 && event.pointerType === 'mouse') setCursor(grabAt(event.target, xOf(event), true) === 'playhead' ? 'ew-resize' : '');
    recognizer.move(event.pointerId, xOf(event), event.timeStamp);
  };
  const up = (event: PointerEvent) => {
    setCursor('');
    recognizer.up(event.pointerId, event.timeStamp);
  };
  const cancel = (event: PointerEvent) => {
    setCursor('');
    recognizer.cancel(event.pointerId);
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    if (grabbed || isScrubbing) return;
    loop.stop();
    // El pellizco del trackpad llega como rueda con Ctrl.
    if (event.ctrlKey || event.metaKey) controller.zoom(Math.exp(-event.deltaY * 0.005), xOf(event));
    else controller.pan(-(Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY));
  };

  surface.addEventListener('pointerdown', down);
  surface.addEventListener('pointermove', move);
  surface.addEventListener('pointerup', up);
  surface.addEventListener('pointercancel', cancel);
  surface.addEventListener('wheel', wheel, { passive: false });
  return () => {
    loop.stop();
    surface.removeEventListener('pointerdown', down);
    surface.removeEventListener('pointermove', move);
    surface.removeEventListener('pointerup', up);
    surface.removeEventListener('pointercancel', cancel);
    surface.removeEventListener('wheel', wheel);
  };
}

/** Un toque mueve el cursor y elige el fragmento. */
function tapAt(controller: EditorController, x: number): void {
  const { view } = controller.view.getState();
  const time = view.start + x * view.framesPerPx;
  controller.seek(time);
  controller.selectClip(clipAt(layoutOf(controller.project), time)?.clip.id ?? null);
}
