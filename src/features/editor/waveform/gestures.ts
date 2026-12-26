import type { BlockPart } from '../model/blockDrag';
import { pinchView, type Bounds, type View } from './geometry';

/** Menos que esto es un toque con el pulso normal de un dedo. */
const SLOP = { touch: 10, mouse: 4 } as const;
/** En un control chico, mover un poco ya es arrastrarlo. */
const GRAB_SLOP = 6;

/** Lo que se puede agarrar: una parte del fragmento elegido, o el cursor de reproducción. */
export type Grab = BlockPart | 'playhead';

interface Pointer {
  startX: number;
  x: number;
}

type Mode = 'idle' | 'pending' | 'pan' | 'pinch' | 'block' | 'playhead' | 'done';

export interface GestureTarget {
  getView: () => View;
  getBounds: () => Bounds;
  setView: (view: View) => void;
  pan: (deltaPx: number) => void;
  tap: (x: number) => void;
  /** Terminó un paneo; velocidad en px/ms, para la inercia. */
  release: (velocity: number) => void;
  /** Arrastra el fragmento elegido desde una de sus partes. */
  dragBlock: (part: BlockPart, fromX: number, toX: number) => void;
  dropBlock: () => void;
  cancelBlock: () => void;
  dragPlayhead: (fromX: number, toX: number) => void;
  dropPlayhead: () => void;
}

/**
 * Interpreta los dedos o el mouse sobre la onda. No conoce el DOM: recibe
 * posiciones y avisa qué quiso hacer la persona.
 */
export class GestureRecognizer {
  readonly #target: GestureTarget;
  readonly #pointers = new Map<number, Pointer>();
  #mode: Mode = 'idle';
  #isMouse = false;
  #grab: Grab | null = null;
  #pinch: { view: View; from: [number, number] } | null = null;
  #lastMove = { time: 0, velocity: 0 };

  constructor(target: GestureTarget) {
    this.#target = target;
  }

  /** `grab`: sobre qué se apoyó. */
  down(id: number, x: number, isMouse: boolean, grab: Grab | null = null): void {
    // Con un fragmento en la mano, otro dedo movería la vista por debajo.
    if (this.#mode === 'block') return;
    // El cursor queda donde está, y los dos dedos pasan a pellizcar.
    if (this.#mode === 'playhead') this.#target.dropPlayhead();
    this.#pointers.set(id, { startX: x, x });
    this.#isMouse = isMouse;
    if (this.#pointers.size === 1) {
      this.#mode = 'pending';
      this.#grab = grab;
      this.#lastMove = { time: 0, velocity: 0 };
    } else if (this.#pointers.size === 2) {
      this.#mode = 'pinch';
      this.#pinch = { view: this.#target.getView(), from: this.#positions() };
    }
  }

  move(id: number, x: number, time: number): void {
    const pointer = this.#pointers.get(id);
    if (!pointer) return;
    const previousX = pointer.x;
    pointer.x = x;

    if (this.#mode === 'pinch' && this.#pinch) {
      this.#target.setView(pinchView(this.#pinch.view, this.#pinch.from, this.#positions(), this.#target.getBounds()));
      return;
    }
    if (this.#mode === 'pending') {
      const slop = this.#isMouse ? SLOP.mouse : this.#grab ? GRAB_SLOP : SLOP.touch;
      if (Math.abs(x - pointer.startX) < slop) return;
      this.#mode = this.#grab === null ? 'pan' : this.#grab === 'playhead' ? 'playhead' : 'block';
    }
    if (this.#mode === 'playhead') this.#target.dragPlayhead(pointer.startX, x);
    if (this.#mode === 'block' && this.#grab && this.#grab !== 'playhead') this.#target.dragBlock(this.#grab, pointer.startX, x);
    if (this.#mode === 'pan') {
      const delta = x - previousX;
      const elapsed = Math.max(1, time - this.#lastMove.time);
      const velocity = this.#lastMove.time === 0 ? 0 : delta / elapsed;
      this.#lastMove = { time, velocity: this.#lastMove.velocity * 0.4 + velocity * 0.6 };
      this.#target.pan(delta);
    }
  }

  up(id: number, time: number): void {
    const pointer = this.#pointers.get(id);
    if (!pointer) return;
    this.#pointers.delete(id);
    if (this.#pointers.size > 0) {
      // Al soltar uno de los dos dedos, el otro no debe mover ni tocar nada.
      this.#mode = 'done';
      return;
    }
    if (this.#mode === 'pending') this.#target.tap(pointer.startX);
    if (this.#mode === 'block') this.#target.dropBlock();
    if (this.#mode === 'playhead') this.#target.dropPlayhead();
    // Si el dedo se quedó quieto antes de soltar, no hay envión.
    if (this.#mode === 'pan' && time - this.#lastMove.time < 60) this.#target.release(this.#lastMove.velocity);
    this.#mode = 'idle';
    this.#pinch = null;
  }

  cancel(id: number): void {
    if (!this.#pointers.delete(id)) return;
    if (this.#mode === 'block') this.#target.cancelBlock();
    // Lo que se ve es donde lo dejó: no hay nada que deshacer.
    if (this.#mode === 'playhead') this.#target.dropPlayhead();
    this.#mode = this.#pointers.size > 0 ? 'done' : 'idle';
    this.#pinch = null;
  }

  #positions(): [number, number] {
    const [first, second] = [...this.#pointers.values()];
    return [first?.x ?? 0, second?.x ?? 0];
  }
}
