import { transferablesOf, type FromWorklet, type PageToWorklet, type ToWorklet, type WorkletToPage } from './messages';
import { PlaybackQueue } from './playbackQueue';

/** El entorno del hilo de audio, que los tipos del DOM no incluyen. */
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

class PlaybackProcessor extends AudioWorkletProcessor {
  /** Directo al worker. Sin él, los mensajes pasan por la página. */
  #worker: MessagePort | null = null;
  readonly #queue = new PlaybackQueue({
    reply: (message) => this.#reply(message),
    onAnchor: (anchor) => this.#tell({ type: 'anchor', anchor }),
    onEnded: (epoch) => this.#tell({ type: 'ended', epoch }),
  });

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<PageToWorklet>) => {
      if (data.type === 'run') this.#queue.setRunning(data.isRunning);
      else if (data.type === 'connect') this.#connect(data.port);
      else {
        this.#worker = null;
        this.#queue.receive(data.message);
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0] ?? [];
    if (left && right) this.#queue.process(left, right, currentFrame);
    return true;
  }

  #connect(port: MessagePort): void {
    port.onmessage = ({ data }: MessageEvent<ToWorklet>) => {
      this.#worker = port;
      if (data.type === 'hello') this.#tell({ type: 'connected' });
      this.#queue.receive(data);
    };
  }

  #reply(message: FromWorklet): void {
    if (this.#worker) this.#worker.postMessage(message, transferablesOf(message));
    else this.port.postMessage({ type: 'relay', message } satisfies WorkletToPage, transferablesOf(message));
  }

  #tell(message: WorkletToPage): void {
    this.port.postMessage(message);
  }
}

registerProcessor('playback', PlaybackProcessor);
