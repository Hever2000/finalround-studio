import { createId } from './id';
import { clamp, LIMITS, MIN_CLIP_FRAMES, type Clip, type Project, type Source, type TimeRange } from './project';
import { clipAt, clipFades, clipGap, clipLength, layoutClip, layoutProject, type LayoutItem } from './timeline';

// Todas las operaciones devuelven el mismo proyecto si no cambiaron nada: así el
// historial y el guardado saben que no hay nada que hacer.

export type ClipPatch = Partial<Omit<Clip, 'id' | 'sourceId' | 'start' | 'end' | 'fadeInOffset' | 'fadeOutOffset'>>;
export type MasterPatch = Partial<Pick<Project, 'gainDb' | 'fadeIn' | 'fadeOut' | 'normalize'>>;

export function createProject(name: string, now = Date.now()): Project {
  return { id: createId(), name, clips: [], gainDb: 0, fadeIn: 0, fadeOut: 0, normalize: false, createdAt: now, updatedAt: now };
}

/** Sin canciones y con todo como al crearlo. */
export function isUnused(project: Project, defaultName: string): boolean {
  const { gainDb, fadeIn, fadeOut, normalize } = createProject(defaultName);
  const isDefault = project.gainDb === gainDb && project.fadeIn === fadeIn && project.fadeOut === fadeOut && project.normalize === normalize;
  return project.clips.length === 0 && project.name === defaultName && isDefault;
}

export function createClip(source: Pick<Source, 'id' | 'frames'>, opts: Partial<Omit<Clip, 'id' | 'sourceId'>> = {}): Clip {
  return {
    id: createId(),
    sourceId: source.id,
    start: 0,
    end: source.frames,
    gainDb: 0,
    muted: false,
    speed: 1,
    semitones: 0,
    repeat: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfade: 0,
    ...opts,
  };
}

const withClips = (project: Project, clips: Clip[]): Project => ({ ...project, clips });

export function addSources(project: Project, sources: readonly Pick<Source, 'id' | 'frames'>[], index = project.clips.length): Project {
  return sources.length === 0 ? project : withClips(project, project.clips.toSpliced(index, 0, ...sources.map((source) => createClip(source))));
}

/** Silencio y transición se excluyen: los dos son la distancia con el clip anterior. */
function withGap(clip: Clip, gap: number): Clip {
  if (gap === clipGap(clip)) return clip;
  const { gap: _replaced, ...rest } = clip;
  return gap > 0 ? { ...rest, gap, crossfade: 0 } : rest;
}

/** Distancia con el clip anterior: positiva es silencio, y negativa, transición. */
const withDistance = (clip: Clip, distance: number): Clip => withGap({ ...clip, crossfade: Math.max(0, -distance) }, Math.max(0, distance));

/** El clip con ese pedazo de curva. Un fade que no se cortó va sin `offset`: sigue siendo un fade común. */
function withFades(clip: Clip, fadeIn: number, fadeOut: number, offsets: Pick<Clip, 'fadeInOffset' | 'fadeOutOffset'>): Clip {
  const { fadeInOffset: _in, fadeOutOffset: _out, ...rest } = clip;
  return { ...rest, fadeIn, fadeOut, ...offsets };
}

/** Reparte los fades de `clip` entre sus partes: cada una se queda con el pedazo de curva que le toca. */
function shareFades(clip: Clip, pieces: readonly Clip[]): Clip[] {
  const fades = clipFades(clip, clipLength(clip));
  const lengths = pieces.map(clipLength);
  let before = 0;
  let after = lengths.reduce((sum, length) => sum + length, 0);
  return pieces.map((piece, index) => {
    const length = lengths[index]!;
    after -= length;
    const inOffset = fades.fadeInOffset + before;
    const outOffset = fades.fadeOutOffset + after;
    before += length;
    const hasIn = inOffset < fades.fadeIn;
    const hasOut = outOffset < fades.fadeOut;
    return withFades(piece, hasIn ? fades.fadeIn : 0, hasOut ? fades.fadeOut : 0, {
      ...(hasIn && (inOffset > 0 || fades.fadeIn > length) && { fadeInOffset: inOffset }),
      ...(hasOut && (outOffset > 0 || fades.fadeOut > length) && { fadeOutOffset: outOffset }),
    });
  });
}

/** Las partes de un clip cortado en `local` (frames de salida desde su inicio). */
function cutPieces(clip: Clip, local: number): { left: Clip[]; right: Clip[] } {
  const iteration = clip.end - clip.start;
  const position = clamp(Math.round(local * clip.speed), 0, iteration * clip.repeat);
  const whole = Math.floor(position / iteration);
  const middle = clip.start + (position - whole * iteration);
  const isInside = middle > clip.start;

  const left: Clip[] = [];
  const right: Clip[] = [];
  const { gap, ...piece } = { ...clip, crossfade: 0 };
  if (whole > 0) left.push({ ...piece, repeat: whole });
  if (isInside) {
    left.push({ ...piece, repeat: 1, end: middle });
    right.push({ ...piece, repeat: 1, start: middle });
  }
  const remaining = clip.repeat - whole - (isInside ? 1 : 0);
  if (remaining > 0) right.push({ ...piece, repeat: remaining });

  // Solo la primera parte conserva el id: es la que sigue empezando en el mismo lugar.
  const pieces = shareFades(clip, [...left, ...right]).map((part, index) => (index === 0 ? { ...part, crossfade: clip.crossfade, ...(gap !== undefined && { gap }) } : { ...part, id: createId() }));
  return { left: pieces.slice(0, left.length), right: pieces.slice(left.length) };
}

/**
 * Corta un clip sin que cambie lo que se escucha. Un corte dentro de una
 * transición la acortaría, y uno pegado a una repetición dejaría un resto
 * inaudible: en esos casos se usa el lugar válido más cercano.
 */
function cutItem({ clip, length, crossfadeIn, crossfadeOut }: LayoutItem, local: number): Clip[] | null {
  if (local < MIN_CLIP_FRAMES || length - local < MIN_CLIP_FRAMES) return null;
  const iteration = (clip.end - clip.start) / clip.speed;
  const whole = Math.floor(local / iteration);
  const lastFree = length - crossfadeOut;
  // El frame extra cubre el redondeo de la velocidad.
  const candidates = [local, crossfadeIn, crossfadeIn + 1, lastFree, lastFree - 1, whole * iteration, (whole + 1) * iteration];
  candidates.sort((a, b) => Math.abs(a - local) - Math.abs(b - local));

  for (const candidate of candidates) {
    if (candidate < MIN_CLIP_FRAMES || length - candidate < MIN_CLIP_FRAMES) continue;
    const { left, right } = cutPieces(clip, candidate);
    const first = left[0];
    const last = right.at(-1);
    if (!first || !last) continue;
    const pieces = [...left, ...right];
    const isAudible = pieces.every((piece) => clipLength(piece) >= MIN_CLIP_FRAMES);
    if (isAudible && clipLength(first) >= crossfadeIn && clipLength(last) >= crossfadeOut) return pieces;
  }
  return null;
}

/** En un silencio, o pegado a un borde, no hay qué cortar. */
export function splitAt(project: Project, t: number): Project {
  const item = clipAt(layoutProject(project), t);
  const pieces = item && cutItem(item, Math.round(t) - item.start);
  return pieces ? withClips(project, project.clips.toSpliced(item.index, 1, ...pieces)) : project;
}

const frames = (value: number): number => Math.max(0, Math.round(value));

const NORMALIZERS: { [K in keyof Required<Omit<ClipPatch, 'gap'>>]: (value: Clip[K]) => Clip[K] } = {
  gainDb: (value) => clamp(value, LIMITS.gainDb.min, LIMITS.gainDb.max),
  muted: (value) => value,
  speed: (value) => clamp(value, LIMITS.speed.min, LIMITS.speed.max),
  semitones: (value) => clamp(Math.round(value), LIMITS.semitones.min, LIMITS.semitones.max),
  repeat: (value) => clamp(Math.round(value), LIMITS.repeat.min, LIMITS.repeat.max),
  fadeIn: frames,
  fadeOut: frames,
  crossfade: frames,
};

/** Copia los valores válidos de `patch`. Un número que no es número se descarta. */
function applyPatch<T extends object, P extends Partial<T>>(target: T, patch: P, normalizers: { [K in keyof P]-?: (value: never) => unknown }): T {
  let next = target;
  for (const key of Object.keys(normalizers) as (keyof P & keyof T)[]) {
    const value = patch[key];
    if (value === undefined || Number.isNaN(value)) continue;
    const normalized = normalizers[key](value as never) as T[typeof key];
    if (normalized !== target[key]) next = { ...next, [key]: normalized };
  }
  return next;
}

/**
 * Un pedazo de curva va pegado a la música: si cambia lo que dura el clip, se estira
 * igual, y el volumen en los bordes del corte no salta.
 */
function stretchCurves(clip: Clip, ratio: number): Clip {
  const { fadeInOffset, fadeOutOffset } = clip;
  if (ratio === 1 || (fadeInOffset === undefined && fadeOutOffset === undefined)) return clip;
  const scale = (value: number) => Math.round(value * ratio);
  return {
    ...clip,
    ...(fadeInOffset !== undefined && { fadeIn: scale(clip.fadeIn), fadeInOffset: scale(fadeInOffset) }),
    ...(fadeOutOffset !== undefined && { fadeOut: scale(clip.fadeOut), fadeOutOffset: scale(fadeOutOffset) }),
  };
}

function patchClip(clip: Clip, patch: ClipPatch): Clip {
  let base = clip;
  // Un fade elegido a mano reemplaza al pedazo, aunque dure lo mismo que la curva entera.
  for (const [key, offset] of [['fadeIn', 'fadeInOffset'], ['fadeOut', 'fadeOutOffset']] as const) {
    if (patch[key] === undefined || Number.isNaN(patch[key]) || base[offset] === undefined) continue;
    const { [offset]: _replaced, ...rest } = base;
    base = rest;
  }
  const { fadeIn, fadeOut, gap, ...others } = patch;
  let resized = applyPatch(base, others, NORMALIZERS);
  if (resized.crossfade > 0) resized = withGap(resized, 0);
  if (gap !== undefined && !Number.isNaN(gap)) resized = withGap(resized, clamp(Math.round(gap), LIMITS.gap.min, LIMITS.gap.max));
  const ratio = (resized.repeat / resized.speed) / (base.repeat / base.speed);
  return applyPatch(stretchCurves(resized, ratio), { fadeIn, fadeOut }, NORMALIZERS);
}

function editClip(project: Project, id: string, edit: (clip: Clip) => Clip): Project {
  const index = project.clips.findIndex((clip) => clip.id === id);
  const clip = project.clips[index];
  if (!clip) return project;
  const next = edit(clip);
  return next === clip ? project : withClips(project, project.clips.with(index, next));
}

export const updateClip = (project: Project, id: string, patch: ClipPatch): Project => editClip(project, id, (clip) => patchClip(clip, patch));

export const setCrossfade = (project: Project, id: string, crossfade: number): Project => updateClip(project, id, { crossfade });

/** El silencio antes de un clip. */
export const setGap = (project: Project, id: string, gap: number): Project => updateClip(project, id, { gap });

/**
 * Corre un clip en el tiempo, y con él a todos los que siguen. A la izquierda frena en
 * el borde del anterior: nunca crea ni agranda una transición. A la derecha, si hay
 * una, primero la achica.
 */
export function shiftClip(project: Project, id: string, by: number): Project {
  const item = layoutProject(project).items.find(({ clip }) => clip.id === id);
  if (!item || !Number.isFinite(by)) return project;
  const current = item.gap - item.crossfadeIn;
  const next = clamp(current + Math.round(by), Math.min(current, 0), Math.max(current, LIMITS.gap.max));
  if (next === current) return project;
  return editClip(project, id, (clip) => withDistance(clip, next));
}

/** El clip con otros bordes. El de un fade cortado sigue la curva; el de un fade entero se lleva el fade consigo. */
function withEdges(clip: Clip, start: number, end: number): Clip {
  const { fadeInOffset, fadeOutOffset } = clip;
  const follow = (offset: number, removed: number) => (offset ? Math.max(0, offset + Math.round(removed / clip.speed)) : offset);
  return {
    ...clip,
    start,
    end,
    ...(fadeInOffset !== undefined && { fadeInOffset: follow(fadeInOffset, start - clip.start) }),
    ...(fadeOutOffset !== undefined && { fadeOutOffset: follow(fadeOutOffset, clip.end - end) }),
  };
}

/** Mueve los bordes del recorte, en frames de la canción, que mide `sourceFrames`. Los clips que siguen se acercan o se alejan. */
export function trimClip(project: Project, id: string, edges: Partial<TimeRange>, sourceFrames: number): Project {
  const shortest = Math.min(MIN_CLIP_FRAMES, sourceFrames);
  return editClip(project, id, (clip) => {
    // El borde que se mueve frena contra el otro, no lo empuja.
    const start = edges.start === undefined ? clip.start : clamp(Math.round(edges.start), 0, (edges.end === undefined ? clip.end : sourceFrames) - shortest);
    const end = edges.end === undefined ? clip.end : clamp(Math.round(edges.end), start + shortest, sourceFrames);
    return start === clip.start && end === clip.end ? clip : withEdges(clip, start, end);
  });
}

/** Los mismos clips, cada uno en su lugar de `starts`: si no lo está, cambia su distancia con el anterior. */
function placeAt(project: Project, starts: readonly number[]): Project {
  let previous: LayoutItem | undefined;
  const clips = project.clips.map((clip, index) => {
    let item = layoutClip(clip, previous);
    if (item.start !== starts[index]) item = layoutClip(withDistance(clip, starts[index]! - (previous?.end ?? 0)), previous);
    previous = item;
    return item.clip;
  });
  return withClips(project, clips);
}

/** Frames de la canción que hacen falta para llenar `length` de salida, y cuántos entran sin pasarse. */
function spanFor({ speed, repeat }: Clip, length: number): { least: number; most: number } {
  const lengthOf = (span: number) => clipLength({ start: 0, end: span, speed, repeat });
  let least = Math.max(0, Math.ceil(((length - 1) * speed) / repeat));
  while (lengthOf(least) < length) least += 1;
  let most = Math.floor(((length + 1) * speed) / repeat);
  while (most > 0 && lengthOf(most) > length) most -= 1;
  return { least, most };
}

/**
 * Mueve un borde del recorte sin mover nada más: lo que se quita queda en silencio, y
 * al estirarlo ocupa el silencio que haya y frena contra el clip de al lado. Una
 * transición en ese borde se achica antes de abrir el silencio. Los clips quedan en su
 * frame exacto, con cualquier velocidad o repetición.
 */
export function trimEdge(project: Project, id: string, edge: keyof TimeRange, value: number, sourceFrames: number): Project {
  const { items } = layoutProject(project);
  const item = items.find(({ clip }) => clip.id === id);
  if (!item) return project;
  const { clip, index, length, crossfadeIn, crossfadeOut } = item;
  const isStart = edge === 'start';
  const span = clip.end - clip.start;
  // La transición del otro borde no se toca: el clip tiene que seguir cubriéndola.
  const least = Math.min(span, Math.max(MIN_CLIP_FRAMES, spanFor(clip, isStart ? crossfadeOut : crossfadeIn).least));
  const next = items[index + 1];
  const room = isStart ? item.gap : next ? next.gap : Infinity;
  const available = isStart ? clip.end : Math.max(clip.end, sourceFrames) - clip.start;
  const most = room === Infinity ? available : Math.min(available, spanFor(clip, length + room).most);

  const trimmed = clamp(isStart ? clip.end - Math.round(value) : Math.round(value) - clip.start, least, most);
  if (trimmed === span) return project;
  const resized = isStart ? withEdges(clip, clip.end - trimmed, clip.end) : withEdges(clip, clip.start, clip.start + trimmed);
  const starts = items.map((other) => (other === item && isStart ? item.end - clipLength(resized) : other.start));
  return placeAt(withClips(project, project.clips.with(index, resized)), starts);
}

export function removeClip(project: Project, id: string): Project {
  const clips = project.clips.filter((clip) => clip.id !== id);
  return clips.length === project.clips.length ? project : withClips(project, clips);
}

/** Deja solo ese clip, desde el comienzo de la pieza. */
export function keepClip(project: Project, id: string): Project {
  const clip = project.clips.find((other) => other.id === id);
  if (!clip || (project.clips.length === 1 && clipGap(clip) === 0)) return project;
  return withClips(project, [withDistance(clip, 0)]);
}

/** Ese clip como pieza aparte: sin los fades generales, que son del comienzo y el final de la pieza entera. */
export const soloProject = (project: Project, id: string): Project => ({ ...keepClip(project, id), fadeIn: 0, fadeOut: 0 });

/** La copia queda pegada al original, con corte directo. */
export function duplicateClip(project: Project, id: string): Project {
  const index = project.clips.findIndex((clip) => clip.id === id);
  const clip = project.clips[index];
  return clip ? withClips(project, project.clips.toSpliced(index + 1, 0, withGap({ ...clip, id: createId(), crossfade: 0 }, 0))) : project;
}

/** No toca las transiciones: la de un clip que queda primero vuelve a contar si se lo mueve de nuevo. */
export function moveClip(project: Project, id: string, toIndex: number): Project {
  const from = project.clips.findIndex((clip) => clip.id === id);
  const clip = project.clips[from];
  const to = clamp(Math.round(toIndex), 0, project.clips.length - 1);
  return clip && to !== from ? withClips(project, project.clips.toSpliced(from, 1).toSpliced(to, 0, clip)) : project;
}

export const updateMaster = (project: Project, patch: MasterPatch): Project =>
  applyPatch(project, patch, { gainDb: NORMALIZERS.gainDb, fadeIn: frames, fadeOut: frames, normalize: (value: boolean) => value });

export function renameProject(project: Project, name: string): Project {
  const trimmed = name.trim();
  return !trimmed || trimmed === project.name ? project : { ...project, name: trimmed };
}

/** Velocidad para que el clip dure `targetFrames`. */
export const speedForDuration = ({ start, end, repeat }: Clip, targetFrames: number): number =>
  clamp(((end - start) * repeat) / Math.max(1, targetFrames), LIMITS.speed.min, LIMITS.speed.max);
