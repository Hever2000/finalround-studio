import type { Project } from '@/domain/project';

export type SaveStatus = 'saved' | 'saving' | 'failed' | 'full';

interface AutosaveOptions {
  save: (project: Project) => Promise<void>;
  /** Copia inmediata de lo que falta guardar, para cuando la página puede cerrarse antes. */
  saveDraft: (project: Project) => void;
  onStatus: (status: SaveStatus) => void;
  isFull: (error: unknown) => boolean;
}

/** Mientras se arrastra un control: guardar cada valor sería inútil. */
const GESTURE_DELAY_MS = 600;

/** Guarda enseguida, salvo en medio de un gesto. Nunca hay dos guardados a la vez: el último siempre gana. */
export class Autosave {
  readonly #options: AutosaveOptions;
  #pending: Project | null = null;
  #running: Promise<void> | null = null;
  #writing: Project | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: AutosaveOptions) {
    this.#options = options;
  }

  schedule(project: Project, isGesture = false): void {
    this.#pending = project;
    this.#options.onStatus('saving');
    clearTimeout(this.#timer);
    if (isGesture) this.#timer = setTimeout(() => void this.flush(), GESTURE_DELAY_MS);
    else void this.flush();
  }

  get isSaved(): boolean {
    return !this.#pending && !this.#running;
  }

  /** No espera nada: sirve cuando la página se está cerrando. */
  saveDraft(): void {
    const unsaved = this.#pending ?? this.#writing;
    if (unsaved) this.#options.saveDraft(unsaved);
  }

  /** Guarda ya lo que falte. Nunca falla: el resultado va por `onStatus`. */
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    if (this.#running) await this.#running;
    if (!this.#pending || this.#running) return this.#running ?? undefined;
    this.#running = this.#write(this.#pending);
    await this.#running;
  }

  async #write(project: Project): Promise<void> {
    const { save, onStatus, isFull } = this.#options;
    this.#pending = null;
    this.#writing = project;
    try {
      await save(project);
      this.#running = null;
      this.#writing = null;
      if (!this.#pending) onStatus('saved');
    } catch (error) {
      this.#running = null;
      this.#writing = null;
      // Queda pendiente: el próximo cambio, o salir, lo vuelve a intentar.
      this.#pending ??= project;
      onStatus(isFull(error) ? 'full' : 'failed');
    }
  }
}
