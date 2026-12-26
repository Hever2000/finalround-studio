import type { Clip, Project } from '@/domain/project';
import { clipFades, layoutProject, type ClipFades, type LayoutItem } from '@/domain/timeline';
import { dbToGain } from '../audio/pcm';
import { edgeLevel, type Envelope } from './envelope';
import type { Segment } from './voiceSource';

/** 2 ms: evita el chasquido de un corte directo sin que se oiga como un fade. */
export const CUT_FADE = 88;
/** 5 ms: cambio de volumen entre partes contiguas. */
export const GAIN_RAMP = 220;

export interface PlannedClip {
  start: number;
  end: number;
  envelope: Envelope;
}

/** Clips que salen de una sola lectura continua de la canción. */
export interface VoicePlan {
  sourceId: string;
  speed: number;
  semitones: number;
  /** Frames del proyecto. */
  start: number;
  end: number;
  segments: Segment[];
  clips: PlannedClip[];
}

export interface RenderPlan {
  voices: VoicePlan[];
  total: number;
}

/**
 * Un corte no puede cambiar lo que se escucha: las partes contiguas se leen de
 * corrido. También las que vuelven a un punto donde ya empezó otra, que es lo que
 * queda al cortar un loop o al repetir varias partes juntas. Un silencio en el medio las separa.
 */
function continuesVoice(voice: LayoutItem[], next: LayoutItem): boolean {
  const last = voice.at(-1)!.clip;
  const { clip } = next;
  if (next.crossfadeIn > 0 || next.gap > 0 || clip.sourceId !== last.sourceId || clip.speed !== last.speed || clip.semitones !== last.semitones) return false;
  return clip.start === last.end || voice.some((item) => item.clip.start === clip.start);
}

function groupVoices(items: readonly LayoutItem[]): LayoutItem[][] {
  const groups: LayoutItem[][] = [];
  for (const item of items) {
    const current = groups.at(-1);
    if (current && continuesVoice(current, item)) current.push(item);
    else groups.push([item]);
  }
  return groups;
}

/** Un salto de volumen más grande que este se resuelve bajando a cero, como un corte. */
const MAX_LEVEL_CHANGE = 2;

/**
 * Cuánto cambian los fades en la unión de dos partes contiguas: 1 si la curva sigue,
 * `null` si el salto es muy grande para una rampa o si una de las dos está en silencio.
 */
function levelChange(previous: LayoutItem, next: LayoutItem): number | null {
  const before = edgeLevel(clipFades(previous.clip, previous.length), previous.length, previous.length);
  const after = edgeLevel(clipFades(next.clip, next.length), next.length, 0);
  if (before === 0 || after === 0) return null;
  const change = before / after;
  return change <= MAX_LEVEL_CHANGE && change >= 1 / MAX_LEVEL_CHANGE ? change : null;
}

/** Con un fade que ya llega a cero no hace falta el del corte. */
const startsSilent = ({ fadeIn, fadeInOffset }: ClipFades): boolean => fadeIn >= CUT_FADE && fadeInOffset === 0;
const endsSilent = ({ fadeOut, fadeOutOffset }: ClipFades): boolean => fadeOut >= CUT_FADE && fadeOutOffset === 0;

const segmentsOf = ({ start, end, repeat }: Clip): Segment[] => Array.from({ length: repeat }, () => ({ start, end }));

export function planProject(project: Project, normalizationDb: Readonly<Record<string, number>>, sourceFrames: Readonly<Record<string, number>>): RenderPlan {
  const { items, total } = layoutProject(project);
  const gainOf = ({ clip }: LayoutItem) => (clip.muted ? 0 : dbToGain((normalizationDb[clip.sourceId] ?? 0) + clip.gainDb));

  const planClip = (item: LayoutItem, previous: LayoutItem | undefined, next: LayoutItem | undefined): PlannedClip => {
    const { clip, length } = item;
    const gain = gainOf(item);
    const fades = clipFades(clip, length);
    const change = previous ? levelChange(previous, item) : null;
    const isCutIn = previous ? change === null : item.crossfadeIn === 0 && clip.start > 0;
    const isCutOut = next ? levelChange(item, next) === null : item.crossfadeOut === 0 && clip.end < (sourceFrames[clip.sourceId] ?? Infinity);
    const previousGain = previous && change !== null ? gainOf(previous) * change : gain;
    return {
      start: item.start,
      end: item.end,
      envelope: {
        length,
        gain,
        previousGain,
        rampFrames: previousGain === gain ? 0 : Math.min(GAIN_RAMP, length),
        ...fades,
        cutIn: isCutIn && !startsSilent(fades) ? Math.min(CUT_FADE, length) : 0,
        cutOut: isCutOut && !endsSilent(fades) ? Math.min(CUT_FADE, length) : 0,
        crossfadeIn: item.crossfadeIn,
        crossfadeOut: item.crossfadeOut,
      },
    };
  };

  const voices = groupVoices(items).map((group): VoicePlan => {
    const first = group[0]!;
    const { sourceId, speed, semitones } = first.clip;
    return {
      sourceId,
      speed,
      semitones,
      start: first.start,
      end: group.at(-1)!.end,
      segments: group.flatMap(({ clip }) => segmentsOf(clip)),
      clips: group.map((item, index) => planClip(item, group[index - 1], group[index + 1])),
    };
  });
  return { voices, total };
}
