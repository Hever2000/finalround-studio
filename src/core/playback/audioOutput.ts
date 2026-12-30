import { SAMPLE_RATE } from '@/domain/project';
import { transferablesOf, type FromWorklet, type PageToWorklet, type ToWorklet, type WorkletToPage } from './messages';
// eslint-disable-next-line import/default -- lo resuelve Vite
import workletUrl from './playback.worklet.ts?worker&url';

export interface AudioOutputEvents {
  onMessage: (message: Exclude<WorkletToPage, { type: 'relay' }>) => void;
  /** Para el worker, cuando no hay canal directo. */
  onRelay: (message: FromWorklet) => void;
  /** El sistema cortó el audio: una llamada, otra app, el teléfono bloqueado. */
  onInterrupted: () => void;
}

/** La salida de audio. Crearla y reanudarla tiene que pasar dentro del toque del usuario. */
export class AudioOutput {
  readonly #context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
  readonly #events: AudioOutputEvents;
  #node: AudioWorkletNode | null = null;
  #wantsToRun = false;
  #hasStarted = false;

  constructor(events: AudioOutputEvents) {
    this.#events = events;
    this.#context.onstatechange = () => {
      if (this.#wantsToRun && this.#hasStarted && this.#context.state !== 'running') this.#events.onInterrupted();
      if (this.#context.state === 'running') this.#hasStarted = true;
    };
  }

  get isUsable(): boolean {
    return this.#context.state !== 'closed';
  }

  get isRunning(): boolean {
    return this.#context.state === 'running';
  }

  /** Segundos de audio que ya pasaron. En iOS el estado puede decir que anda con el reloj quieto. */
  get clock(): number {
    return this.#context.currentTime;
  }

  /** Lo que tarda el audio en salir por el parlante. */
  get latencyMs(): number {
    const { outputLatency, baseLatency } = this.#context;
    // Safari no informa `outputLatency` en todas sus versiones.
    return (outputLatency || baseLatency || 0) * 1000;
  }

  /** Reloj de audio, en frames, de lo que se escucha ahora. */
  get heardFrame(): number {
    return (this.#context.currentTime - this.latencyMs / 1000) * this.#context.sampleRate;
  }

  /** Devuelve el puerto para el worker. `null` si el navegador no deja pasarlo al hilo de audio. */
  async open(): Promise<MessagePort | null> {
    await this.#context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(this.#context, 'playback', { numberOfInputs: 0, outputChannelCount: [2] });
    node.port.onmessage = ({ data }: MessageEvent<WorkletToPage>) => {
      if (data.type === 'relay') this.#events.onRelay(data.message);
      else this.#events.onMessage(data);
    };
    node.connect(this.#context.destination);
    this.#node = node;
    const channel = new MessageChannel();
    try {
      node.port.postMessage({ type: 'connect', port: channel.port1 } satisfies PageToWorklet, [channel.port1]);
      return channel.port2;
    } catch {
      return null;
    }
  }

  resume(): void {
    this.#wantsToRun = true;
    // Si el sistema no lo permite, el estado no cambia y quien lo pidió lo nota.
    this.#context.resume().catch(() => {});
  }

  suspend(): void {
    this.#wantsToRun = false;
    this.#hasStarted = false;
    this.#context.suspend().catch(() => {});
  }

  setRunning(isRunning: boolean): void {
    this.#node?.port.postMessage({ type: 'run', isRunning } satisfies PageToWorklet);
  }

  relay(message: ToWorklet): void {
    this.#node?.port.postMessage({ type: 'relay', message } satisfies PageToWorklet, transferablesOf(message));
  }

  close(): void {
    this.#wantsToRun = false;
    this.#context.close().catch(() => {});
  }
}
