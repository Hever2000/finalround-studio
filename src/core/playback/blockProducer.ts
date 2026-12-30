import { clamp, LIMITS, MIN_CLIP_FRAMES, type TimeRange } from '@/domain/project';
import { createStereo, type StereoBlock } from '../audio/pcm';
import type { ProjectRenderer } from '../render';
import { fadeGain } from '../render/curves';
import type { FromWorklet, PlaybackContent, ProducerCommand, ToWorklet } from './messages';

/** Los primeros son chicos, para que empiece a sonar cuanto antes. */
const BLOCK_SIZES = [2048, 2048, 4096, 8192] as const;
/** 1,75 s de adelanto mientras suena: aguanta que el teléfono se distraiga. */
const RUNNING_FRAMES = 77_175;
/** En pausa alcanza con lo justo para arrancar al instante. */
const PAUSED_FRAMES = 8192;
/** Audio que una época tiene que haber entregado antes de cambiarla en vivo: si no, muchos cambios seguidos la vacían. */
const SETTLED_FRAMES = 16_384;
/** 5 ms: une el final del loop con su comienzo. */
const LOOP_FADE = 220;
/** Lo que dura el bloque más corto a la velocidad máxima: el loop se mide en frames de salida. */
const MIN_LOOP_FRAMES = Math.floor(MIN_CLIP_FRAMES / LIMITS.speed.max);

interface Request {
  epoch: number;
  loop: TimeRange | null;
  content?: PlaybackContent;
  /** `live`: desde lo que esté sonando, que todavía hay que preguntar. */
  at: { frame: number; since: number | null } | 'live';
}

interface Stream {
  epoch: number;
  start: number;
  since: number | null;
  loop: TimeRange | null;
  sentBlocks: number;
  /** Frames que el worklet todavía no devolvió. */
  outstanding: number;
  isFinished: boolean;
  /** Lo que seguía después del loop, para mezclar con la vuelta siguiente. */
  tail: StereoBlock | null;
  /** Una vuelta entera de un loop que entra en un bloque: son todas iguales, y calcular cada una tardaría más de lo que dura. */
  turn: StereoBlock | null;
}

export interface BlockProducerOptions {
  createRenderer: (content: PlaybackContent) => Promise<ProjectRenderer>;
  send: (message: ToWorklet) => void;
  onError: (error: unknown) => void;
}

function fitLoop(loop: TimeRange | null, total: number): TimeRange | null {
  if (!loop) return null;
  const start = clamp(Math.round(loop.start), 0, total);
  const end = clamp(Math.round(loop.end), 0, total);
  return end - start >= MIN_LOOP_FRAMES ? { start, end } : null;
}

const copyOf = ({ left, right }: StereoBlock): StereoBlock => ({ left: left.slice(), right: right.slice() });

function blendTail(tail: StereoBlock, block: StereoBlock): void {
  const frames = Math.min(tail.left.length, block.left.length);
  for (let i = 0; i < frames; i += 1) {
    const gain = fadeGain((i + 0.5) / frames);
    block.left[i] = block.left[i]! * gain + tail.left[i]! * (1 - gain);
    block.right[i] = block.right[i]! * gain + tail.right[i]! * (1 - gain);
  }
}

/** Calcula el audio por adelantado, sin pasarse, y atiende los cambios en el medio. */
export class BlockProducer {
  readonly #options: BlockProducerOptions;
  #renderer: ProjectRenderer | null = null;
  #stream: Stream | null = null;
  /** El último pedido sin atender: los anteriores ya no importan. */
  #pending: Request | null = null;
  #isSyncing = false;
  #isConnected = false;
  #isRunning = false;
  #isBusy = false;
  /** Llegó algo mientras se trabajaba. */
  #hasNews = false;

  constructor(options: BlockProducerOptions) {
    this.#options = options;
  }

  command(command: ProducerCommand): void {
    const previous = this.#pending;
    const { epoch, loop, content = previous?.content } = command;
    // Un cambio en vivo no puede tapar un salto que todavía no se hizo.
    const at = command.type === 'start' ? { frame: command.frame, since: null } : (previous?.at ?? 'live');
    this.#pending = { epoch, loop, content, at };
    void this.#pump();
  }

  setRunning(isRunning: boolean): void {
    this.#isRunning = isRunning;
    void this.#pump();
  }

  /** Hay un worklet nuevo del otro lado: lo enviado al anterior se perdió. */
  connect(): void {
    this.#isConnected = true;
    this.#isSyncing = false;
    this.#stream = null;
    this.#options.send({ type: 'hello' });
    void this.#pump();
  }

  receive(message: FromWorklet): void {
    if (message.type === 'released') {
      if (message.epoch === this.#stream?.epoch) this.#stream.outstanding -= message.left.length;
    } else {
      this.#isSyncing = false;
      if (this.#pending?.at === 'live') {
        // Si todavía no sonaba, lo que alcance a sonar mientras tanto arranca en el mismo lugar.
        this.#pending.at = { frame: message.frame ?? this.#stream?.start ?? 0, since: message.played };
      }
    }
    void this.#pump();
  }

  async #pump(): Promise<void> {
    this.#hasNews = true;
    if (this.#isBusy) return;
    this.#isBusy = true;
    try {
      while (this.#hasNews) {
        this.#hasNews = false;
        while (await this.#step());
      }
    } catch (error) {
      this.#stream = null;
      this.#options.onError(error);
    } finally {
      this.#isBusy = false;
    }
  }

  /** `false` cuando no queda nada por hacer hasta el próximo mensaje. */
  async #step(): Promise<boolean> {
    const request = this.#pending;
    if (request && request.at !== 'live') {
      this.#pending = null;
      await this.#begin(request, request.at);
      return true;
    }
    if (request && !this.#isSyncing && this.#isSettled()) {
      this.#isSyncing = true;
      this.#options.send({ type: 'sync' });
    }
    if (!this.#stream || !this.#renderer || !this.#needsAudio(this.#stream)) return false;
    await this.#produce(this.#stream, this.#renderer);
    return true;
  }

  #isSettled(): boolean {
    return !this.#stream || this.#stream.isFinished || this.#stream.outstanding >= SETTLED_FRAMES;
  }

  #needsAudio({ isFinished, outstanding }: Stream): boolean {
    return this.#isConnected && !isFinished && outstanding < (this.#isRunning ? RUNNING_FRAMES : PAUSED_FRAMES);
  }

  async #begin({ epoch, loop, content }: Request, { frame, since }: { frame: number; since: number | null }): Promise<void> {
    if (content) {
      this.#renderer?.dispose();
      this.#renderer = await this.#options.createRenderer(content);
    }
    const renderer = this.#renderer;
    if (!renderer) return;
    renderer.seek(frame);
    this.#stream = {
      epoch,
      start: renderer.position,
      since,
      loop: fitLoop(loop, renderer.total),
      sentBlocks: 0,
      outstanding: 0,
      isFinished: false,
      tail: null,
      turn: null,
    };
  }

  async #produce(stream: Stream, renderer: ProjectRenderer): Promise<void> {
    const { loop } = stream;
    const frame = renderer.position;
    const isInLoop = loop !== null && frame < loop.end;
    const size = BLOCK_SIZES[Math.min(stream.sentBlocks, BLOCK_SIZES.length - 1)]!;
    let block: StereoBlock;
    if (stream.turn) {
      block = copyOf(stream.turn);
    } else {
      block = (await renderer.render(isInLoop ? Math.min(size, loop.end - frame) : size)) ?? createStereo(0);
      const isRepeated = stream.tail !== null;
      if (stream.tail) blendTail(stream.tail, block);
      stream.tail = null;
      if (isInLoop && renderer.position >= loop.end) {
        if (isRepeated && frame === loop.start) stream.turn = copyOf(block);
        stream.tail = await renderer.render(LOOP_FADE);
        renderer.seek(loop.start);
      }
    }
    // Mientras se calculaba pudo llegar un salto, o un worklet nuevo.
    if (stream !== this.#stream || (this.#pending && this.#pending.at !== 'live')) return;
    stream.isFinished = !isInLoop && renderer.position >= renderer.total;
    stream.sentBlocks += 1;
    stream.outstanding += block.left.length;
    this.#options.send({ type: 'block', epoch: stream.epoch, frame, ...block, isLast: stream.isFinished, since: stream.since });
  }
}
