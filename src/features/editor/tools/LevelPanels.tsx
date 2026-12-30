import { es } from '@/core/i18n';
import { updateClip } from '@/domain/operations';
import { LIMITS } from '@/domain/project';
import { Stepper } from '@/ui/Stepper';
import { formatDb, formatSemitones } from '../format';
import { useController } from '../model/context';
import type { ClipPanelProps } from './panelProps';

const Hint = ({ children }: { children: string }) => <p className="text-sm text-muted">{children}</p>;

export function VolumePanel({ clip }: ClipPanelProps) {
  const controller = useController();
  return (
    <>
      <Stepper
        label={es.tools.volume}
        {...LIMITS.gainDb}
        step={1}
        value={clip.gainDb}
        resetTo={0}
        format={formatDb}
        onChange={(gainDb) => controller.preview((project) => updateClip(project, clip.id, { gainDb }))}
        onCommit={() => controller.commit()}
        onCancel={() => controller.cancelPreview()}
      />
      <Hint>{es.panel.volumeHint}</Hint>
    </>
  );
}

export function PitchPanel({ clip }: ClipPanelProps) {
  const controller = useController();
  return (
    <>
      <Stepper
        label={es.panel.pitchLabel}
        {...LIMITS.semitones}
        step={1}
        value={clip.semitones}
        resetTo={0}
        format={formatSemitones}
        onChange={(semitones) => controller.preview((project) => updateClip(project, clip.id, { semitones }))}
        onCommit={() => controller.commit()}
        onCancel={() => controller.cancelPreview()}
      />
      <Hint>{es.panel.pitchHint}</Hint>
    </>
  );
}
