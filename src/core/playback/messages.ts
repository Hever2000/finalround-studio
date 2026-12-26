import type { Project, Source, TimeRange } from '@/domain/project';

/**
 * Cada arranque o cambio abre una época nueva: lo que llegue de una anterior se
 * descarta. El audio va del worker al worklet sin pasar por la página.
 */
export interface AudioBlock {
  type: 'block';
  epoch: number;
  /** Posición en el proyecto del primer frame. */
  frame: number;
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
  isLast: boolean;
  /**
   * En un cambio en vivo, cuántos frames se habían reproducido cuando se fijó dónde
   * empieza esta época: lo que sonó después se saltea. `null` para empezar ya.
   */
  since: number | null;
}

export type ToWorklet =
  | AudioBlock
  /** Pregunta qué está sonando, para seguir desde ahí. */
  | { type: 'sync' }
  | { type: 'hello' };

export type FromWorklet =
  /** Devuelve los bloques usados: así el hilo de audio nunca libera memoria. */
  | { type: 'released'; epoch: number; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }
  | { type: 'synced'; frame: number | null; played: number };

/** A partir de `contextFrame` del reloj de audio suena `frame` del proyecto. */
export interface Anchor {
  epoch: number;
  contextFrame: number;
  frame: number;
  /** `false` si se quedó sin audio: la posición no avanza. */
  isRunning: boolean;
}

export type PageToWorklet =
  | { type: 'connect'; port: MessagePort }
  | { type: 'run'; isRunning: boolean }
  | { type: 'relay'; message: ToWorklet };

export type WorkletToPage =
  | { type: 'connected' }
  | { type: 'anchor'; anchor: Anchor }
  | { type: 'ended'; epoch: number }
  | { type: 'relay'; message: FromWorklet };

export interface PlaybackContent {
  project: Project;
  sources: readonly Source[];
  normalizationDb: Readonly<Record<string, number>>;
}

interface Cue {
  epoch: number;
  loop: TimeRange | null;
  /** Solo si cambió. */
  content?: PlaybackContent;
}

export type ProducerCommand = ({ type: 'start'; frame: number } & Cue) | ({ type: 'update' } & Cue);

export type PageToWorker =
  | ProducerCommand
  | { type: 'run'; isRunning: boolean }
  /** Sin puerto, los mensajes pasan por la página. */
  | { type: 'connect'; port: MessagePort | null }
  | { type: 'relay'; message: FromWorklet };

export type PlayerErrorCode = 'missing-source' | 'failed';

export type WorkerToPage = { type: 'error'; code: PlayerErrorCode; detail: string } | { type: 'relay'; message: ToWorklet };

export function transferablesOf(message: ToWorklet | FromWorklet): Transferable[] {
  return message.type === 'block' || message.type === 'released' ? [message.left.buffer, message.right.buffer] : [];
}
