import { normalizationGainDb } from '@/domain/loudness';
import { clamp, type Project, type Source, type SourceAnalysis, type TimeRange } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { AudioOutput } from './audioOutput';
import { transferablesOf, type PageToWorker, type PlaybackContent, type PlayerErrorCode, type WorkerToPage, type WorkletToPage } from './messages';
import { PositionTracker } from './positionTracker';

export interface PlayerState {
  /** `idle`: no hay nada para reproducir. */
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  error: PlayerErrorCode | null;
  /** Frames. */
  duration: number;
  loop: TimeRange | null;
}

/** Tiempo para que el volumen baje a cero antes de apagar la salida. */
const SUSPEND_DELAY_MS = 80;
/** Si el canal directo entre el worker y el audio no contesta, se pasa por la página. */
const CONNECT_TIMEOUT_MS = 700;
/** Un contexto cuyo reloj no avanza en este tiempo no va a arrancar: se descarta. */
const RESUME_TIMEOUT_MS = 4000;

/** iOS deja mudo o cerrado el audio de una app que pasó a segundo plano. */
const isIos = (): boolean => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Cambios que se oyen. El nombre o la fecha no obligan a recalcular nada. */
const soundsLike = (a: Project, b: Project): boolean =>
  a.clips === b.clips && a.gainDb === b.gainDb && a.fadeIn === b.fadeIn && a.fadeOut === b.fadeOut && a.normalize === b.normalize;

const isSameRange = (a: TimeRange | null, b: TimeRange | null): boolean => a === b || (a?.start === b?.start && a?.end === b?.end);

/** Reproduce un proyecto. Las posiciones son frames de la línea de tiempo. */
export class Player {
  #state: PlayerState = { status: 'idle', error: null, duration: 0, loop: null };
  readonly #listeners = new Set<() => void>();
  readonly #tracker = new PositionTracker();
  #content: PlaybackContent | null = null;
  /** El worker todavía no recibió `#content`. */
  #isContentNew = false;
  #position = 0;
  #epoch = 0;
  #worker: Worker | null = null;
  #output: AudioOutput | null = null;
  /** Termina cuando la salida actual quedó unida al worker. */
  #connection: Promise<void> = Promise.resolve();
  #isConnected = false;
  /** Cambia con cada play y cada pausa: lo asíncrono de uno anterior no puede pisar al último. */
  #attempt = 0;
  /** Las teclas multimedia se piden recién al reproducir. */
  #wantsMediaKeys = false;
  #canUseMediaKeys = true;
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();

  constructor() {
    document.addEventListener('visibilitychange', this.#onVisibilityChange);
  }

  getState(): PlayerState {
    return this.#state;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Posición que se está escuchando. Barata: se puede pedir en cada cuadro. */
  getPosition(): number {
    if (!this.#isActive || !this.#output) return this.#position;
    return clamp(this.#tracker.at(this.#output.heardFrame), 0, this.#state.duration);
  }

  /** Si está sonando, el cambio se oye enseguida y sin cortes. */
  setProject(project: Project, sources: readonly Source[], analyses: readonly SourceAnalysis[]): void {
    const previous = this.#content?.project;
    if (previous?.id === project.id && soundsLike(previous, project) && this.#content?.sources.length === sources.length) return;
    const analysesById = Object.fromEntries(analyses.map((analysis) => [analysis.sourceId, analysis]));
    this.#content = { project, sources, normalizationDb: normalizationGainDb(project, analysesById) };
    this.#isContentNew = true;
    const duration = layoutProject(project).total;
    const isSameProject = previous?.id === project.id;

    if (duration === 0 || (this.#isActive && !isSameProject)) this.#stop();
    if (!isSameProject) this.#position = 0;
    if (this.#isActive) {
      this.#update({ duration });
      this.#post({ type: 'update', ...this.#cue() });
      return;
    }
    this.#update({ status: duration === 0 ? 'idle' : 'paused', error: null, duration });
    this.#moveTo(Math.min(this.#position, duration));
  }

  /** Hay que llamarla directamente desde el toque del usuario. Si falla, lo dice el estado. */
  async play(): Promise<void> {
    const { duration, loop, status } = this.#state;
    if (this.#isActive || duration === 0) return;
    if (status === 'error') this.#restartWorker();
    if (loop && (this.#position < loop.start || this.#position >= loop.end)) this.#moveTo(loop.start);
    else if (this.#position >= duration) this.#moveTo(0);

    this.#attempt += 1;
    const attempt = this.#attempt;
    const isCurrent = () => attempt === this.#attempt;
    try {
      // Sin esperar nada antes: iOS solo deja iniciar el audio dentro del toque.
      if (!this.#output?.isUsable) this.#openOutput();
      const output = this.#output!;
      output.resume();
      this.#update({ status: 'loading', error: null });
      await this.#connection;
      if (!isCurrent()) return;
      // Recién acá: en un teléfono lento, la primera carga tarda y no es una falla.
      this.#watchClock(output, isCurrent);
      output.setRunning(true);
      this.#post({ type: 'run', isRunning: true });
      this.#wantsMediaKeys = true;
      this.#syncMediaKeys();
    } catch (error) {
      if (!isCurrent()) return;
      this.#closeOutput();
      this.#fail('failed', error);
    }
  }

  /** Mientras no suene, controla que el reloj avance. Que falte audio no importa: el primer bloque puede demorar. */
  #watchClock(output: AudioOutput, isCurrent: () => boolean): void {
    const from = output.clock;
    this.#later(RESUME_TIMEOUT_MS, () => {
      if (!isCurrent() || this.#state.status !== 'loading') return;
      if (output.isRunning && output.clock > from) {
        this.#watchClock(output, isCurrent);
        return;
      }
      this.#closeOutput();
      this.#fail('failed', 'la salida de audio no arranca');
    });
  }

  pause(): void {
    if (!this.#isActive) return;
    this.#stop(this.getPosition());
    this.#moveTo(this.#position);
  }

  seek(frame: number): void {
    this.#moveTo(clamp(Math.round(frame), 0, this.#state.duration));
  }

  /** Repite el tramo sin cortes. Si se está fuera de él, va a su comienzo. */
  setLoop(range: TimeRange | null): void {
    if (isSameRange(range, this.#state.loop)) return;
    this.#update({ loop: range });
    const position = this.getPosition();
    if (this.#isActive && range && (position < range.start || position >= range.end)) this.#moveTo(range.start);
    else if (this.#isActive) this.#post({ type: 'update', ...this.#cue() });
    else this.#moveTo(position);
  }

  /** `false` las deja para otro audio de la página. */
  setMediaKeys(isEnabled: boolean): void {
    this.#canUseMediaKeys = isEnabled;
    this.#syncMediaKeys();
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.#onVisibilityChange);
    this.#attempt += 1;
    this.#closeOutput();
    this.#worker?.terminate();
    this.#worker = null;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    this.#listeners.clear();
    this.setMediaKeys(false);
  }

  get #isActive(): boolean {
    return this.#state.status === 'playing' || this.#state.status === 'loading';
  }

  #update(patch: Partial<PlayerState>): void {
    this.#state = { ...this.#state, ...patch };
    if (this.#ownsMediaKeys && 'mediaSession' in navigator) navigator.mediaSession.playbackState = this.#isActive ? 'playing' : 'paused';
    for (const listener of this.#listeners) listener();
  }

  /** Época nueva, con lo que el worker todavía no sabe. */
  #cue(): { epoch: number; loop: TimeRange | null; content?: PlaybackContent } {
    this.#epoch += 1;
    const content = this.#isContentNew && this.#content ? this.#content : undefined;
    this.#isContentNew = false;
    return { epoch: this.#epoch, loop: this.#state.loop, content };
  }

  /** Salta. En pausa, deja listo el audio para que el próximo play sea inmediato. */
  #moveTo(frame: number): void {
    this.#position = frame;
    if (!this.#content || this.#state.duration === 0) return;
    const cue = this.#cue();
    this.#tracker.reset(frame, cue.epoch);
    this.#post({ type: 'start', frame, ...cue });
  }

  /** Queda en `position`. Va antes de avisar: quien escucha ya tiene que leerla. */
  #stop(position = this.getPosition()): void {
    if (!this.#isActive) return;
    this.#position = position;
    this.#attempt += 1;
    const attempt = this.#attempt;
    const output = this.#output;
    this.#update({ status: 'paused' });
    output?.setRunning(false);
    this.#post({ type: 'run', isRunning: false });
    // Con auriculares inalámbricos, lo último tarda en llegar al oído.
    this.#later(SUSPEND_DELAY_MS + (output?.latencyMs ?? 0), () => {
      if (attempt === this.#attempt) output?.suspend();
    });
  }

  #fail(code: PlayerErrorCode, detail: unknown): void {
    console.error('Reproducción:', detail);
    this.#stop();
    this.#update({ status: 'error', error: code });
  }

  #later(delay: number, run: () => void): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      run();
    }, delay);
    this.#timers.add(timer);
  }

  #post(message: PageToWorker, transfer: Transferable[] = []): void {
    this.#worker ??= this.#createWorker();
    this.#worker.postMessage(message, transfer);
  }

  #createWorker(): Worker {
    const worker = new Worker(new URL('./player.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<WorkerToPage>) => {
      if (data.type === 'relay') this.#output?.relay(data.message);
      else this.#fail(data.code, data.detail);
    };
    worker.onerror = (event) => this.#fail('failed', event.message);
    return worker;
  }

  /** Después de un error no se sabe en qué estado quedó: se empieza de nuevo. */
  #restartWorker(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#closeOutput();
    this.#isContentNew = true;
    this.#moveTo(this.#position);
  }

  #openOutput(): void {
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    // En iOS, sin esto el interruptor de silencio también calla la app.
    if (session) session.type = 'playback';
    const output: AudioOutput = new AudioOutput({
      onMessage: (message) => {
        if (output === this.#output) this.#onOutputMessage(message);
      },
      onRelay: (message) => this.#post({ type: 'relay', message }, transferablesOf(message)),
      onInterrupted: () => {
        if (output !== this.#output) return;
        this.pause();
        this.#closeOutput();
      },
    });
    this.#output = output;
    this.#connection = this.#connect(output);
    // Quien espera la conexión atiende el error. Si ya nadie espera, no importa.
    this.#connection.catch(() => {});
  }

  #closeOutput(): void {
    const output = this.#output;
    if (this.#isActive) this.pause();
    this.#output = null;
    output?.close();
  }

  async #connect(output: AudioOutput): Promise<void> {
    this.#isConnected = false;
    const port = await output.open();
    if (output !== this.#output) return;
    this.#post({ type: 'connect', port }, port ? [port] : []);
    this.#moveTo(this.#position);
    if (port) this.#checkConnection(output);
  }

  #checkConnection(output: AudioOutput): void {
    this.#later(CONNECT_TIMEOUT_MS, () => {
      if (this.#isConnected || output !== this.#output) return;
      // Con el audio todavía apagado nadie puede contestar.
      if (!output.isRunning) {
        this.#checkConnection(output);
        return;
      }
      this.#post({ type: 'connect', port: null });
      this.#moveTo(this.getPosition());
    });
  }

  #onOutputMessage(message: Exclude<WorkletToPage, { type: 'relay' }>): void {
    if (message.type === 'connected') {
      this.#isConnected = true;
    } else if (message.type === 'anchor') {
      if (this.#tracker.add(message.anchor) && this.#state.status === 'loading' && message.anchor.isRunning) this.#update({ status: 'playing' });
    } else if (this.#tracker.covers(message.epoch) && this.#isActive) {
      this.#stop(this.#state.loop?.start ?? 0);
      this.#moveTo(this.#position);
    }
  }

  get #ownsMediaKeys(): boolean {
    return this.#wantsMediaKeys && this.#canUseMediaKeys;
  }

  #syncMediaKeys(): void {
    // Nunca las pidió: no hay nada suyo para sacar.
    if (!this.#wantsMediaKeys || !('mediaSession' in navigator)) return;
    const { mediaSession } = navigator;
    const isOwner = this.#ownsMediaKeys;
    mediaSession.metadata = isOwner ? new MediaMetadata({ title: this.#content?.project.name ?? '' }) : null;
    mediaSession.playbackState = isOwner ? (this.#isActive ? 'playing' : 'paused') : 'none';
    mediaSession.setActionHandler('play', isOwner ? () => void this.play() : null);
    mediaSession.setActionHandler('pause', isOwner ? () => this.pause() : null);
  }

  readonly #onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden' && isIos()) this.#closeOutput();
  };
}
