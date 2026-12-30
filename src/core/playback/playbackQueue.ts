import { fadeGain } from '../render/curves';
import type { Anchor, AudioBlock, FromWorklet, ToWorklet } from './messages';

/** 5 ms: arrancar, frenar o cambiar de época sin chasquidos. */
export const SWITCH_FADE = 220;

interface Stream {
  epoch: number;
  blocks: AudioBlock[];
  /** Frames ya usados del primer bloque. */
  offset: number;
  since: number | null;
  skipped: number;
  /** Ya se usó su último bloque. */
  isFinished: boolean;
}

export interface PlaybackQueueEvents {
  reply: (message: FromWorklet) => void;
  onAnchor: (anchor: Anchor) => void;
  onEnded: (epoch: number) => void;
}

/**
 * La cola que vacía el hilo de audio. Si se queda sin datos hace silencio y retoma
 * donde iba, y dice en qué instante exacto suena cada posición.
 */
export class PlaybackQueue {
  readonly #events: PlaybackQueueEvents;
  #current: Stream | null = null;
  /** Época nueva que todavía no empezó a sonar. */
  #next: Stream | null = null;
  #outgoing: Stream | null = null;
  #latestEpoch = -1;
  #isRunning = false;
  /** Frames que faltan para terminar de frenar. */
  #stopping = 0;
  /** Avance del fundido de entrada, y de salida del anterior si lo hay. */
  #fade = SWITCH_FADE;
  /** Frames reproducidos en total, sin contar los silencios por falta de datos. */
  #played = 0;
  #expected: { frame: number; isRunning: boolean } | null = null;
  #scratch = [new Float32Array(0), new Float32Array(0)] as const;

  constructor(events: PlaybackQueueEvents) {
    this.#events = events;
  }

  receive(message: ToWorklet): void {
    if (message.type === 'block') this.#push(message);
    else if (message.type === 'sync') this.#events.reply({ type: 'synced', frame: this.#positionOf(this.#upcoming ?? this.#current), played: this.#played });
  }

  setRunning(isRunning: boolean): void {
    if (isRunning === this.#isRunning) return;
    this.#isRunning = isRunning;
    this.#stopping = !isRunning && this.#current ? SWITCH_FADE : 0;
    this.#expected = null;
  }

  /** Llena la salida. `contextFrame` es el reloj de audio en su primer frame. */
  process(left: Float32Array, right: Float32Array, contextFrame: number): void {
    left.fill(0);
    right.fill(0);
    if (this.#isRunning) this.#takeOver();
    else if (this.#stopping === 0) return;

    const stream = this.#current;
    if (!stream) return;
    this.#announce(stream, contextFrame);
    const frames = this.#read(stream, left, right);
    this.#played += frames;
    if (this.#fade < SWITCH_FADE) this.#crossfade(left, right, frames);
    if (this.#stopping > 0) this.#fadeOut(left, right);
    else if (stream.isFinished) {
      this.#current = null;
      this.#events.onEnded(stream.epoch);
    }
  }

  /** Un salto que ya tiene audio y entra en el próximo instante: es de ahí de donde hay que seguir. */
  get #upcoming(): Stream | null {
    return this.#next?.since === null && this.#next.blocks.length > 0 ? this.#next : null;
  }

  #push(block: AudioBlock): void {
    if (block.epoch < this.#latestEpoch) {
      this.#release(block);
      return;
    }
    if (block.epoch > this.#latestEpoch) {
      this.#latestEpoch = block.epoch;
      this.#discard(this.#next);
      this.#next = { epoch: block.epoch, blocks: [], offset: 0, since: block.since, skipped: 0, isFinished: false };
    }
    const stream = this.#next ?? this.#current;
    if (stream?.epoch === block.epoch) stream.blocks.push(block);
    else this.#release(block);
  }

  /** Pasa a la época nueva cuando ya tiene audio para el instante actual. */
  #takeOver(): void {
    const next = this.#next;
    if (!next) return;
    const target = next.since === null ? 0 : this.#played - next.since;
    while (next.skipped < target && next.blocks.length > 0) {
      const block = next.blocks[0]!;
      const step = Math.min(target - next.skipped, block.left.length - next.offset);
      next.skipped += step;
      this.#advance(next, step);
    }
    if (next.blocks.length === 0 && !next.isFinished) return;
    this.#discard(this.#outgoing);
    this.#outgoing = this.#current;
    // Desde el principio no hace falta: el fundido se comería el primer golpe.
    this.#fade = this.#outgoing || this.#positionOf(next) !== 0 ? 0 : SWITCH_FADE;
    this.#current = next;
    this.#next = null;
  }

  #positionOf(stream: Stream | null): number | null {
    const block = stream?.blocks[0];
    if (stream && block) return block.frame + stream.offset;
    // Sin datos, la posición es la que se esperaba.
    return stream ? (this.#expected?.frame ?? null) : null;
  }

  #announce(stream: Stream, contextFrame: number): void {
    const frame = this.#positionOf(stream);
    const isRunning = stream.blocks.length > 0;
    if (frame === null) return;
    if (this.#expected?.frame !== frame || this.#expected.isRunning !== isRunning) {
      this.#events.onAnchor({ epoch: stream.epoch, contextFrame, frame, isRunning });
    }
    this.#expected = { frame, isRunning };
  }

  #read(stream: Stream, left: Float32Array, right: Float32Array): number {
    let done = 0;
    while (done < left.length && stream.blocks.length > 0) {
      const block = stream.blocks[0]!;
      const frames = Math.min(left.length - done, block.left.length - stream.offset);
      left.set(block.left.subarray(stream.offset, stream.offset + frames), done);
      right.set(block.right.subarray(stream.offset, stream.offset + frames), done);
      done += frames;
      this.#advance(stream, frames);
    }
    if (stream === this.#current && this.#expected) this.#expected.frame += done;
    return done;
  }

  #advance(stream: Stream, frames: number): void {
    const block = stream.blocks[0]!;
    stream.offset += frames;
    if (stream.offset < block.left.length) return;
    stream.blocks.shift();
    stream.offset = 0;
    stream.isFinished ||= block.isLast;
    this.#release(block);
  }

  #crossfade(left: Float32Array, right: Float32Array, frames: number): void {
    if (this.#scratch[0].length !== left.length) this.#scratch = [new Float32Array(left.length), new Float32Array(left.length)];
    const [oldLeft, oldRight] = this.#scratch;
    oldLeft.fill(0);
    oldRight.fill(0);
    if (this.#outgoing) this.#read(this.#outgoing, oldLeft, oldRight);
    const count = Math.min(left.length, SWITCH_FADE - this.#fade);
    for (let i = 0; i < count; i += 1) {
      const gain = fadeGain((this.#fade + i) / SWITCH_FADE);
      left[i] = left[i]! * gain + oldLeft[i]! * (1 - gain);
      right[i] = right[i]! * gain + oldRight[i]! * (1 - gain);
    }
    // Sin datos nuevos el fundido espera.
    this.#fade += Math.min(count, frames);
    if (this.#fade < SWITCH_FADE) return;
    this.#discard(this.#outgoing);
    this.#outgoing = null;
  }

  #fadeOut(left: Float32Array, right: Float32Array): void {
    for (let i = 0; i < left.length; i += 1) {
      const gain = fadeGain((this.#stopping - i) / SWITCH_FADE);
      left[i]! *= gain;
      right[i]! *= gain;
    }
    this.#stopping = Math.max(0, this.#stopping - left.length);
    if (this.#stopping > 0) return;
    this.#discard(this.#outgoing);
    this.#discard(this.#current);
    this.#outgoing = null;
    this.#current = null;
    this.#fade = SWITCH_FADE;
  }

  #discard(stream: Stream | null): void {
    if (!stream) return;
    for (const block of stream.blocks) this.#release(block);
    stream.blocks = [];
  }

  #release({ epoch, left, right }: AudioBlock): void {
    this.#events.reply({ type: 'released', epoch, left, right });
  }
}
