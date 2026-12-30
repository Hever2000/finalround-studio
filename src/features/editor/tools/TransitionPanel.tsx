import { es } from '@/core/i18n';
import { setCrossfade, setGap, trimClip } from '@/domain/operations';
import { framesToSeconds, secondsToFrames, type Clip, type TimeRange } from '@/domain/project';
import { clipGap } from '@/domain/timeline';
import { Button } from '@/ui/Button';
import { PlayIcon } from '@/ui/icons';
import { Segmented } from '@/ui/Segmented';
import { Stepper } from '@/ui/Stepper';
import { showToast } from '@/ui/toast';
import { TimeField } from '../components/TimeField';
import { formatSeconds } from '../format';
import { jointKind } from '../waveform/Joints';
import { useController, useEditor, useLayout } from '../model/context';
import type { ClipPanelProps } from './panelProps';

const DEFAULT_SECONDS = 2;
const LEAD_IN = secondsToFrames(4);
const STEPS = [0.1, 1];
const MIN_SILENCE = secondsToFrames(0.1);
const TYPES = [
  { value: 'cut', text: es.panel.cut },
  { value: 'silence', text: es.panel.silence },
  { value: 'crossfade', text: es.panel.crossfade },
] as const;

export function TransitionPanel({ clip: selected }: ClipPanelProps) {
  const controller = useController();
  const sources = useEditor((state) => state.sources);
  const { items } = useLayout();
  const index = items.findIndex(({ clip }) => clip.id === selected.id);
  // El primer fragmento no tiene unión de entrada: se ajusta la de salida.
  const next = items[Math.max(1, index)];
  const previous = next && items[next.index - 1];
  if (!next || !previous) return <p className="text-muted">{es.panel.transitionNeedsTwo}</p>;

  const { clip } = next;
  const kind = clip.crossfade > 0 ? 'crossfade' : jointKind(next);
  const requested = framesToSeconds(clip.crossfade);
  const actual = framesToSeconds(next.crossfadeIn);
  const nameOf = ({ sourceId }: Clip) => sources[sourceId]?.name ?? '';
  const change = (seconds: number) => controller.preview((project) => setCrossfade(project, clip.id, secondsToFrames(seconds)));
  // Ajusta la unión y no el fragmento: lo que sigue se acerca o se aleja con ella.
  const trim = (target: Clip, edges: Partial<TimeRange>) => {
    const source = sources[target.sourceId];
    if (source) controller.edit((project) => trimClip(project, target.id, edges, source.frames));
  };

  // Lo que quedó escrito puede llegar cuando ya se eligió otra unión: no tiene que volver a poner el silencio.
  const resizeSilence = (gap: number) => {
    const current = controller.project.clips.find(({ id }) => id === clip.id);
    if (current && clipGap(current) > 0) controller.edit((project) => setGap(project, clip.id, Math.max(MIN_SILENCE, gap)));
  };

  const listen = () => {
    if (controller.playFrom(next.start - next.gap - LEAD_IN, next.start + next.crossfadeIn)) showToast(es.editor.loopOff);
  };
  const isMissing = !sources[previous.clip.sourceId] || !sources[clip.sourceId];

  return (
    <>
      <Segmented
        label={es.panel.transitionType}
        options={TYPES}
        value={kind}
        className="bg-bg"
        onChange={(type) => {
          if (type === kind) return;
          const length = secondsToFrames(DEFAULT_SECONDS);
          controller.edit((project) => (type === 'silence' ? setGap(project, clip.id, length) : setCrossfade(setGap(project, clip.id, 0), clip.id, type === 'crossfade' ? length : 0)));
        }}
      />
      {/* Las claves: si otra canción ocupa el lugar, lo que se estaba escribiendo no es para ella. */}
      {/* Hasta el mínimo: quitarlo del todo es elegir «Corte directo». */}
      {kind === 'silence' && (
        <TimeField key={`silence-${clip.id}`} label={es.panel.silenceLength} frames={next.gap} steps={STEPS} onChange={resizeSilence} />
      )}
      {kind === 'crossfade' && (
        <div>
          <Stepper label={es.panel.crossfadeLength} value={requested} min={0.5} max={12} step={0.5} resetTo={DEFAULT_SECONDS} format={formatSeconds} onChange={change} onCommit={() => controller.commit()} onCancel={() => controller.cancelPreview()} />
          {requested - actual > 0.05 && <p className="text-sm text-muted">{es.panel.crossfadeClamped(formatSeconds(actual))}</p>}
        </div>
      )}
      <Button variant="secondary" icon={<PlayIcon />} className="w-full" onClick={listen}>
        {es.panel.listenTransition}
      </Button>
      {sources[previous.clip.sourceId] && (
        <TimeField key={`end-${previous.clip.id}`} label={es.panel.previousEnds(nameOf(previous.clip))} frames={previous.clip.end} steps={STEPS} onChange={(end) => trim(previous.clip, { end })} />
      )}
      {sources[clip.sourceId] && <TimeField key={`start-${clip.id}`} label={es.panel.nextStarts(nameOf(clip))} frames={clip.start} steps={STEPS} onChange={(start) => trim(clip, { start })} />}
      {isMissing && <p className="text-sm text-muted">{es.panel.trimMissing}</p>}
    </>
  );
}
