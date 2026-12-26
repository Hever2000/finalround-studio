import type { Anchor } from './messages';

/** Traduce el reloj de audio a la posición del proyecto que se está escuchando. */
export class PositionTracker {
  #start = 0;
  #firstEpoch = 0;
  /** En orden. El primero es el vigente, si ya se escuchó. */
  #anchors: Anchor[] = [];
  #last = 0;

  /** Hasta que suene la época `epoch`, la posición es `frame`. */
  reset(frame: number, epoch: number): void {
    this.#start = frame;
    this.#last = frame;
    this.#firstEpoch = epoch;
    this.#anchors = [];
  }

  /** `false` si es de antes del último salto. */
  covers(epoch: number): boolean {
    return epoch >= this.#firstEpoch;
  }

  add(anchor: Anchor): boolean {
    if (!this.covers(anchor.epoch)) return false;
    this.#anchors.push(anchor);
    return true;
  }

  /** `heardFrame`: reloj de audio de lo que sale ahora por el parlante. */
  at(heardFrame: number): number {
    while (this.#anchors.length > 1 && this.#anchors[1]!.contextFrame <= heardFrame) {
      this.#anchors.shift();
      this.#last = this.#anchors[0]!.frame;
    }
    const anchor = this.#anchors[0];
    if (!anchor || anchor.contextFrame > heardFrame) return this.#start;
    const position = anchor.frame + (anchor.isRunning ? heardFrame - anchor.contextFrame : 0);
    // La demora que informa el sistema varía: la posición no puede ir para atrás.
    this.#last = Math.max(this.#last, Math.floor(position));
    return this.#last;
  }
}
