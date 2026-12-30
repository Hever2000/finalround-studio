import { createStore, type StoreApi } from 'zustand/vanilla';
import { createHistory, push, redo, undo, type History } from '@/domain/history';
import { addSources, duplicateClip, keepClip, removeClip, renameProject, splitAt } from '@/domain/operations';
import { clamp, type Clip, type Project, type Source, type SourceAnalysis, type TimeRange } from '@/domain/project';
import { clipAt } from '@/domain/timeline';
import { defaultName } from '@/features/projects';
import { canZoomOut, clampView, fitView, followView, isVisible, panView, xToTime, zoomView, type Bounds, type View } from '../waveform/geometry';
import { Autosave, type SaveStatus } from './autosave';
import { dragBlock, type BlockDrag, type BlockPart } from './blockDrag';
import { layoutOf } from './layout';

/** Lo que el editor necesita del reproductor. */
export interface PlayerPort {
  setProject: (project: Project, sources: readonly Source[], analyses: readonly SourceAnalysis[]) => void;
  /** Dentro del toque: iOS no deja sonar nada fuera de un gesto. Nunca falla: el error queda en su estado. */
  play: () => Promise<void>;
  pause: () => void;
  seek: (frame: number) => void;
  setLoop: (range: TimeRange | null) => void;
  getPosition: () => number;
  getState: () => { status: PlayerStatus };
  subscribe: (callback: () => void) => () => void;
  /** `false` mientras otro audio de la página necesita las teclas multimedia. */
  setMediaKeys: (isEnabled: boolean) => void;
  dispose: () => void;
}

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

/** Paneles que no tapan la onda. */
export type PanelId = 'speed' | 'pitch' | 'volume' | 'fades' | 'loop' | 'trim' | 'transition' | 'master' | 'masterFades';

/** Los que actúan sobre un fragmento, y se cierran si desaparece. */
const CLIP_PANELS: ReadonlySet<PanelId> = new Set(['speed', 'pitch', 'volume', 'fades', 'loop', 'trim', 'transition']);

/** Qué se repite: un fragmento, o la pieza entera. */
export interface Loop {
  clipId: string | null;
}

export interface EditorState {
  history: History;
  sources: Readonly<Record<string, Source>>;
  analyses: Record<string, SourceAnalysis>;
  /** Canciones cuyo audio ya no está en el dispositivo. */
  missing: readonly string[];
  selectedClipId: string | null;
  panel: PanelId | null;
  /** El fragmento que se está arrastrando desde un borde o desde su pestaña. */
  drag: BlockDrag | null;
  /** Se está arrastrando el cursor de reproducción. */
  isScrubbing: boolean;
  loop: Loop | null;
  status: PlayerStatus;
  save: SaveStatus;
}

export interface EditorData {
  project: Project;
  sources: readonly Source[];
  analyses: Record<string, SourceAnalysis>;
  missing: readonly string[];
}

interface EditorOptions extends EditorData {
  player: PlayerPort;
  save: (project: Project) => Promise<void>;
  saveDraft: (project: Project) => void;
  isFull: (error: unknown) => boolean;
}

/** Tras mover la vista a mano, la reproducción no la vuelve a mover por un rato. */
const FOLLOW_PAUSE_MS = 4000;
/** Al arrastrar un control, cada cuánto se actualiza lo que suena: recalcular en cada movimiento lo entrecortaría. */
const LIVE_UPDATE_MS = 80;
/** Al soltar un fragmento, cuánto tarda en acomodarse la vista. */
const SETTLE_MS = 180;

const prefersReducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const byId = (sources: readonly Source[]) => Object.fromEntries(sources.map((source) => [source.id, source]));

/**
 * Todo lo que pasa en el editor. React solo se suscribe a los tres almacenes; la
 * posición y la vista van aparte porque cambian en cada cuadro.
 */
export class EditorController {
  readonly store: StoreApi<EditorState>;
  readonly position: StoreApi<{ frame: number }> = createStore(() => ({ frame: 0 }));
  readonly view: StoreApi<{ view: View; width: number }>;
  readonly #player: PlayerPort;
  readonly #autosave: Autosave;
  /** Cómo estaba todo al empezar a arrastrar un control. */
  #gesture: History | null = null;
  #frame = 0;
  #followAfter = 0;
  #liveTimer: ReturnType<typeof setTimeout> | undefined;
  #lastLoop: TimeRange | null = null;
  /** Durante un gesto, desde dónde se corrió el cursor porque la pieza quedó más corta, y hasta dónde. */
  #pushed: { from: number; to: number } | null = null;
  /** Mientras se arrastra un fragmento, la vista no se achica con la pieza: se movería bajo el dedo. */
  #drag: { base: Project; clipId: string; part: BlockPart; total: number; wasFitted: boolean } | null = null;
  #scrub: { wasPlaying: boolean } | null = null;
  /** Ya se soltó, y la vista se está acomodando. */
  #settle: { frame: number; finish: () => void } | null = null;
  #isDisposed = false;
  readonly #unsubscribe: () => void;

  constructor({ project, sources, analyses, missing, player, save, saveDraft, isFull }: EditorOptions) {
    this.#player = player;
    this.store = createStore<EditorState>(() => ({
      history: createHistory(project),
      sources: byId(sources),
      analyses,
      missing,
      selectedClipId: null,
      panel: null,
      drag: null,
      isScrubbing: false,
      loop: null,
      status: 'idle',
      save: 'saved',
    }));
    this.view = createStore(() => ({ view: { start: 0, framesPerPx: 1 }, width: 0 }));
    this.#autosave = new Autosave({ save, saveDraft, isFull, onStatus: (status) => this.store.setState({ save: status }) });
    this.#unsubscribe = player.subscribe(this.#syncStatus);
    this.#syncPlayer();
  }

  get project(): Project {
    return this.store.getState().history.present;
  }

  get total(): number {
    return layoutOf(this.project).total;
  }

  get #bounds(): Bounds {
    return { width: this.view.getState().width, total: Math.max(this.total, this.#drag?.total ?? 0) };
  }

  // Edición

  /** Un cambio completo: un paso para deshacer. `false` si no había nada que cambiar. */
  edit(change: (project: Project) => Project): boolean {
    this.commit();
    const before = this.project;
    this.#apply(this.store.getState().history, change);
    return this.project !== before;
  }

  /**
   * Un paso intermedio de un control que se arrastra. Siempre parte de cómo estaba
   * todo al empezar: el gesto entero se deshace de una vez, y volver al comienzo lo
   * deja como estaba.
   */
  preview(change: (project: Project) => Project): void {
    this.#gesture ??= this.store.getState().history;
    this.#apply(this.#gesture, change);
  }

  commit(): void {
    this.endScrub();
    this.#gesture = null;
    this.#pushed = null;
    if (this.#liveTimer !== undefined) this.#syncPlayer();
    this.#settle?.finish();
    this.#release();
  }

  /** El sistema cortó el gesto: todo vuelve a como estaba al empezar. */
  cancelPreview(): void {
    if (this.#gesture) this.#apply(this.#gesture, (project) => project);
    this.commit();
  }

  undo(): boolean {
    return this.#travel(undo);
  }

  redo(): boolean {
    return this.#travel(redo);
  }

  rename(name: string): void {
    this.edit((project) => renameProject(project, name));
  }

  /**
   * Suma canciones al final, en un solo paso. Una que el proyecto ya usaba y había
   * perdido su audio no se agrega de nuevo: lo recupera. Devuelve cuáles.
   */
  addSources(added: readonly Source[], addedAnalyses: Readonly<Record<string, SourceAnalysis>>): Source[] {
    // Una importación puede terminar cuando ya se salió del proyecto.
    if (this.#isDisposed) return [];
    const { sources, analyses, missing } = this.store.getState();
    const isRecovered = ({ id }: Source) => missing.includes(id) && this.project.clips.some(({ sourceId }) => sourceId === id);
    const recovered = added.filter(isRecovered);
    const incoming = added.filter((source) => !isRecovered(source));
    this.store.setState({
      sources: { ...sources, ...byId(added) },
      analyses: { ...analyses, ...addedAnalyses },
      missing: missing.filter((id) => !added.some((source) => source.id === id)),
    });
    const [first] = incoming;
    this.edit((project) => {
      const next = addSources(project, incoming);
      // Hasta la primera canción, el proyecto tiene un nombre provisorio.
      return first && project.clips.length === 0 && project.name === defaultName() ? renameProject(next, first.name) : next;
    });
    if (recovered.length > 0) this.#syncPlayer();
    return recovered;
  }

  split(): boolean {
    const frame = this.position.getState().frame;
    const done = this.edit((project) => splitAt(project, frame));
    if (done) this.selectClip(clipAt(layoutOf(this.project), frame)?.clip.id ?? null);
    return done;
  }

  duplicateSelected(): void {
    const id = this.store.getState().selectedClipId;
    if (!id) return;
    if (!this.edit((project) => duplicateClip(project, id))) return;
    const index = this.project.clips.findIndex((clip) => clip.id === id);
    this.selectClip(this.project.clips[index + 1]?.id ?? null);
  }

  removeClip(id: string): void {
    const before = layoutOf(this.project);
    const item = before.items.find(({ clip }) => clip.id === id);
    if (!item) return;
    // Antes de borrar: si la pieza queda más corta, el cursor se corre solo.
    const position = this.position.getState().frame;
    // La música del cursor. Un silencio va con el fragmento que sigue.
    const heard = clipAt(before, position) ?? before.items.find(({ start }) => start > position);
    this.edit((project) => removeClip(project, id));
    const after = layoutOf(this.project);
    const moved = after.items.find(({ clip }) => clip.id === heard?.clip.id);
    // Lo que sigue no siempre se corre lo que duraba: puede haber fundidos cruzados.
    const target = !heard ? after.total : heard === item ? Math.min(position, item.start - item.gap) : moved ? position + moved.start - heard.start : position;
    if (target !== this.position.getState().frame) this.seek(target);
  }

  /** El cursor sigue en la misma música, si es de ese fragmento. */
  keepClip(id: string): void {
    const item = layoutOf(this.project).items.find(({ clip }) => clip.id === id);
    const position = this.position.getState().frame;
    if (!item || !this.edit((project) => keepClip(project, id))) return;
    this.seek(position < item.end ? Math.max(0, position - item.start) : 0);
  }

  // Arrastrar un fragmento

  /** `false` si no hay un fragmento elegido. */
  startDrag(part: BlockPart): boolean {
    this.commit();
    this.#settle?.finish();
    const { selectedClipId: clipId } = this.store.getState();
    if (!clipId) return false;
    const { total } = layoutOf(this.project);
    this.#drag = { base: this.project, clipId, part, total, wasFitted: !canZoomOut(this.view.getState().view, this.#bounds) };
    this.store.setState({ drag: { clipId, part } });
    return true;
  }

  /** `by`: frames desde donde se lo agarró. Si otra acción ya lo soltó, lo que se siga moviendo no cuenta. */
  dragBy(by: number, snap: number): void {
    if (!this.#drag) return;
    const { base, clipId, part } = this.#drag;
    this.preview(() => dragBlock(base, { clipId, part, by, snap, sourceFrames: this.#sourceFrames(base, clipId) }));
  }

  cancelDrag(): void {
    if (this.#drag) this.cancelPreview();
  }

  /** Lo mismo que arrastrar, con el teclado: un paso por tecla. */
  nudgeBlock(part: BlockPart, by: number): void {
    const { selectedClipId: clipId } = this.store.getState();
    if (clipId) this.edit((project) => dragBlock(project, { clipId, part, by, sourceFrames: this.#sourceFrames(project, clipId) }));
  }

  /** Hasta dónde se puede estirar. De una canción que ya no está solo se sabe lo que se usa. */
  #sourceFrames(project: Project, clipId: string): number {
    const clip = project.clips.find(({ id }) => id === clipId);
    return clip ? (this.store.getState().sources[clip.sourceId]?.frames ?? clip.end) : 0;
  }

  /** Vuelve a mostrar la pieza entera, si estaba así y ahora dura otra cosa. */
  #release(): void {
    const drag = this.#drag;
    if (!drag) return;
    this.#drag = null;
    this.store.setState({ drag: null });
    const from = this.view.getState().view;
    const bounds = { width: this.view.getState().width, total: this.total };
    const to = bounds.width === 0 ? from : drag.wasFitted ? fitView(bounds) : clampView(from, bounds);
    const finish = () => {
      cancelAnimationFrame(this.#settle?.frame ?? 0);
      this.#settle = null;
      this.view.setState({ view: to });
      this.#followAfter = performance.now() + FOLLOW_PAUSE_MS;
    };
    if (isSameView(from, to) || prefersReducedMotion()) return finish();

    const started = performance.now();
    const step = (now: number) => {
      const progress = clamp((now - started) / SETTLE_MS, 0, 1);
      if (progress === 1) return finish();
      const rest = (1 - progress) ** 3;
      this.view.setState({ view: { start: to.start + (from.start - to.start) * rest, framesPerPx: to.framesPerPx + (from.framesPerPx - to.framesPerPx) * rest } });
      this.#settle = { frame: requestAnimationFrame(step), finish };
    };
    this.#settle = { frame: requestAnimationFrame(step), finish };
  }

  // Elección

  selectClip(id: string | null): void {
    this.commit();
    this.store.setState((state) => ({ selectedClipId: id, panel: id ? state.panel : closeIfOrphan(state.panel) }));
  }

  /** Sobre qué actúa una herramienta: el fragmento elegido o, si no hay, el que está bajo el cursor. En un silencio no hay ninguno. */
  get targetClip(): Clip | null {
    const { selectedClipId } = this.store.getState();
    if (selectedClipId) return this.project.clips.find(({ id }) => id === selectedClipId) ?? null;
    const layout = layoutOf(this.project);
    return clipAt(layout, Math.min(this.position.getState().frame, layout.total - 1))?.clip ?? null;
  }

  /** Deja elegido `targetClip`. */
  ensureSelected(): string | null {
    const id = this.targetClip?.id ?? null;
    if (id && id !== this.store.getState().selectedClipId) this.selectClip(id);
    return id;
  }

  /** `false` si no hay sobre qué usarlo. */
  openPanel(panel: PanelId): boolean {
    this.commit();
    if (CLIP_PANELS.has(panel) && !this.ensureSelected()) return false;
    this.store.setState({ panel });
    return true;
  }

  openTransition(clipId: string): void {
    this.selectClip(clipId);
    this.store.setState({ panel: 'transition' });
  }

  closePanel(): void {
    this.commit();
    this.store.setState({ panel: null });
  }

  // Reproducción

  togglePlay(): void {
    const { status } = this.store.getState();
    if (status === 'playing' || status === 'loading') this.#player.pause();
    else this.play();
  }

  play(): void {
    if (this.total === 0) return;
    this.commit();
    const { frame } = this.position.getState();
    const range = this.#loopRange();
    if (range && (frame < range.start || frame >= range.end)) this.seek(range.start);
    else if (frame >= this.total - 1) this.seek(0);
    this.#followAfter = 0;
    // El error llega por `subscribe`, con su estado.
    void this.#player.play();
  }

  pause(): void {
    this.#player.pause();
  }

  setMediaKeys(isEnabled: boolean): void {
    this.#player.setMediaKeys(isEnabled);
  }

  /** Un bucle que no llega de `frame` a `through` se apaga: no dejaría escucharlo. `true` si lo apagó. */
  playFrom(frame: number, through = frame): boolean {
    const range = this.store.getState().loop?.clipId ? this.#loopRange() : null;
    const isInTheWay = range !== null && (frame < range.start || through >= range.end);
    if (isInTheWay) this.stopLoop();
    this.seek(frame);
    this.play();
    return isInTheWay;
  }

  seek(frame: number): void {
    const target = clamp(Math.round(frame), 0, this.total);
    this.#player.seek(target);
    this.position.setState({ frame: target });
  }

  /** Como `seek`, y además lo trae a la vista. */
  seekVisible(frame: number): void {
    this.seek(frame);
    const { view, width } = this.view.getState();
    const target = this.position.getState().frame;
    if (width > 0 && !isVisible(view, width, target)) this.#setView({ ...view, start: target - (width / 3) * view.framesPerPx });
  }

  /** Repite el fragmento elegido o, si no hay, la pieza. Queda fijo: elegir otro después no lo cambia. */
  startLoop(): Loop {
    const loop = { clipId: this.store.getState().selectedClipId };
    this.store.setState({ loop });
    this.#syncLoop();
    return loop;
  }

  stopLoop(): void {
    this.store.setState({ loop: null });
    this.#syncLoop();
  }

  // Arrastrar el cursor

  /** Mientras se arrastra no suena, y el reproductor no se entera de cada paso: salta una vez, al soltar. */
  startScrub(): void {
    this.commit();
    if (this.total === 0) return;
    const { status } = this.store.getState();
    const wasPlaying = status === 'playing' || status === 'loading';
    if (wasPlaying) this.#player.pause();
    this.#scrub = { wasPlaying };
    this.store.setState({ isScrubbing: true });
  }

  scrubTo(frame: number): void {
    if (this.#scrub) this.position.setState({ frame: clamp(Math.round(frame), 0, this.total) });
  }

  /** Si estaba sonando, sigue desde donde quedó, aunque sea fuera del bucle. En el final no hay con qué seguir. */
  endScrub(): void {
    if (!this.#scrub) return;
    const { wasPlaying } = this.#scrub;
    const { frame } = this.position.getState();
    this.#scrub = null;
    this.store.setState({ isScrubbing: false });
    this.#followAfter = 0;
    // Antes de saltar: con un bucle, reproducir desde afuera volvería a su comienzo.
    if (wasPlaying && frame < this.total - 1) void this.#player.play();
    this.seek(frame);
  }

  // Vista

  setWidth(width: number): void {
    const previous = this.view.getState();
    if (width === previous.width) return;
    this.#settle?.finish();
    const { view } = this.view.getState();
    const wasFitted = previous.width === 0 || !canZoomOut(view, this.#bounds);
    this.view.setState({ width });
    this.view.setState({ view: wasFitted ? fitView(this.#bounds) : clampView(view, this.#bounds) });
  }

  /** Movimiento hecho a mano: la reproducción deja de arrastrar la vista por un rato. */
  setView(view: View): void {
    this.#followAfter = performance.now() + FOLLOW_PAUSE_MS;
    this.#setView(view);
  }

  pan(deltaPx: number): void {
    this.setView(panView(this.view.getState().view, deltaPx, this.#bounds));
  }

  /** Sin `x`, alrededor del cursor si se ve; si no, del centro. */
  zoom(factor: number, x?: number): void {
    const { view, width } = this.view.getState();
    const { frame } = this.position.getState();
    const anchor = x ?? (isVisible(view, width, frame) ? (frame - view.start) / view.framesPerPx : width / 2);
    this.setView(zoomView(view, factor, anchor, this.#bounds));
  }

  fit(): void {
    this.setView(fitView(this.#bounds));
  }

  timeAt(x: number): number {
    return clamp(xToTime(this.view.getState().view, x), 0, this.total);
  }

  // Guardado y salida

  save(): Promise<void> {
    return this.#autosave.flush();
  }

  /** La página puede cerrarse ya: deja una copia de lo que falta y empieza a guardarlo. */
  saveNow(): void {
    this.#autosave.saveDraft();
    void this.#autosave.flush();
  }

  /** Nadie llegó a usarlo: guardarlo solo llenaría la lista de proyectos vacíos. */
  get isUntouched(): boolean {
    const { history } = this.store.getState();
    return history.present.clips.length === 0 && history.past.length === 0 && history.future.length === 0;
  }

  /** `false` si lo último no se pudo guardar: queda como borrador. */
  async dispose(): Promise<boolean> {
    this.#isDisposed = true;
    // Sin esto, soltar el cursor volvería a reproducir.
    this.#scrub = null;
    this.commit();
    this.#settle?.finish();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#liveTimer);
    this.#unsubscribe();
    this.#player.dispose();
    await this.#autosave.flush();
    this.#autosave.saveDraft();
    return this.#autosave.isSaved;
  }

  #apply(base: History, change: (project: Project) => Project): void {
    const after = change(base.present);
    if (after !== this.project) this.#show(push(base, after));
  }

  #travel(step: (history: History) => History): boolean {
    this.commit();
    const { history } = this.store.getState();
    const next = step(history);
    if (next === history) return false;
    this.#show(next);
    return true;
  }

  #show(history: History): void {
    const project = history.present;
    // Si la vista se estaba acomodando, iba hacia lo que duraba antes de este cambio.
    this.#settle?.finish();
    const wasFitted = !canZoomOut(this.view.getState().view, this.#bounds);
    const { total } = layoutOf(project);
    const exists = (clipId: string | null) => project.clips.some(({ id }) => id === clipId);
    this.store.setState((state) => {
      const isSelected = exists(state.selectedClipId);
      const isLoopGone = state.loop !== null && state.loop.clipId !== null && !exists(state.loop.clipId);
      return {
        history,
        selectedClipId: isSelected ? state.selectedClipId : null,
        panel: isSelected ? state.panel : closeIfOrphan(state.panel),
        loop: isLoopGone ? null : state.loop,
      };
    });
    if (this.view.getState().width > 0) this.#setView(wasFitted && !this.#drag ? fitView(this.#bounds) : this.view.getState().view);
    if (this.#gesture) this.#liveTimer ??= setTimeout(() => this.#syncPlayer(), LIVE_UPDATE_MS);
    else this.#syncPlayer();
    this.#keepCursorInside(total);
    this.#autosave.schedule(project, this.#gesture !== null);
  }

  /** Si la pieza se acorta, el cursor queda en su final. Si vuelve a alargarse en el mismo gesto, vuelve con ella. */
  #keepCursorInside(total: number): void {
    const { frame } = this.position.getState();
    const from = this.#pushed?.to === frame ? this.#pushed.from : frame;
    const to = Math.min(from, total);
    // El reproductor no salta más allá de lo que sabe que dura la pieza.
    if (to > frame) this.#syncPlayer();
    if (to !== frame) this.seek(to);
    this.#pushed = this.#gesture && to < from ? { from, to } : null;
  }

  #setView(view: View): void {
    const next = clampView(view, this.#bounds);
    if (next !== this.view.getState().view) this.view.setState({ view: next });
  }

  #syncPlayer(): void {
    clearTimeout(this.#liveTimer);
    this.#liveTimer = undefined;
    const { history, sources, analyses } = this.store.getState();
    this.#player.setProject(history.present, Object.values(sources), Object.values(analyses));
    this.#syncLoop();
  }

  #loopRange(): TimeRange | null {
    const { loop } = this.store.getState();
    const { items, total } = layoutOf(this.project);
    if (!loop || total === 0) return null;
    const item = items.find(({ clip }) => clip.id === loop.clipId);
    return item ? { start: item.start, end: item.end } : { start: 0, end: total };
  }

  #syncLoop(): void {
    const range = this.#loopRange();
    if (range?.start === this.#lastLoop?.start && range?.end === this.#lastLoop?.end) return;
    this.#lastLoop = range;
    this.#player.setLoop(range);
  }

  readonly #syncStatus = (): void => {
    const { status } = this.#player.getState();
    if (status !== this.store.getState().status) this.store.setState({ status });
    cancelAnimationFrame(this.#frame);
    if (status === 'playing') this.#frame = requestAnimationFrame(this.#tick);
    else this.#readPosition();
  };

  readonly #tick = (now: number): void => {
    this.#readPosition();
    const { view, width } = this.view.getState();
    if (width > 0 && now > this.#followAfter && !this.#drag && !this.#settle) {
      this.#setView(followView(view, this.position.getState().frame, this.#bounds, !prefersReducedMotion()));
    }
    this.#frame = requestAnimationFrame(this.#tick);
  };

  #readPosition(): void {
    if (this.#scrub) return;
    const frame = clamp(this.#player.getPosition(), 0, this.total);
    if (frame !== this.position.getState().frame) this.position.setState({ frame });
  }
}

const isSameView = (a: View, b: View): boolean => a.start === b.start && a.framesPerPx === b.framesPerPx;

const closeIfOrphan = (panel: PanelId | null): PanelId | null => (panel && CLIP_PANELS.has(panel) ? null : panel);
