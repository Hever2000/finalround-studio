import { es } from '@/core/i18n';
import { setGap, trimEdge } from '@/domain/operations';
import type { TimeRange } from '@/domain/project';
import { clipGap } from '@/domain/timeline';
import { showToast } from '@/ui/toast';
import { TimeField } from '../components/TimeField';
import { useController, useEditor, useProject } from '../model/context';
import type { ClipPanelProps } from './panelProps';

const STEPS = [0.1, 1];

export function TrimPanel({ clip }: ClipPanelProps) {
  const controller = useController();
  const { clips } = useProject();
  const source = useEditor((state) => state.sources[clip.sourceId]);
  if (!source) return null;

  const trim = (edge: keyof TimeRange, value: number) => {
    controller.edit((project) => trimEdge(project, clip.id, edge, value, source.frames));
    const reached = controller.project.clips.find(({ id }) => id === clip.id)?.[edge];
    if (reached === undefined || reached === value) return;
    const isShortening = edge === 'start' ? reached < value : reached > value;
    if (isShortening) showToast(es.panel.trimShortest);
    else if (reached === (edge === 'start' ? 0 : source.frames)) showToast(es.panel.trimNoAudio);
    else showToast(edge === 'start' && clips[0]?.id === clip.id ? es.panel.trimAtBeginning : es.panel.trimNeighbour);
  };

  return (
    <>
      <TimeField label={es.panel.trimStart} frames={clip.start} steps={STEPS} onChange={(start) => trim('start', start)} />
      <TimeField label={es.panel.trimEnd} frames={clip.end} steps={STEPS} onChange={(end) => trim('end', end)} />
      <TimeField label={es.panel.silenceBefore} frames={clipGap(clip)} steps={STEPS} onChange={(gap) => controller.edit((project) => setGap(project, clip.id, gap))} />
      <p className="text-sm text-muted">{es.panel.trimHint}</p>
    </>
  );
}
