import { es } from '@/core/i18n';
import { formatTime } from '@/domain/format';
import { updateClip } from '@/domain/operations';
import { clipLength } from '@/domain/timeline';
import { Chips } from '@/ui/Chips';
import { Stepper } from '@/ui/Stepper';
import { formatRepeat } from '../format';
import { useController } from '../model/context';
import type { ClipPanelProps } from './panelProps';

const MAX_REPEAT = 16;
const PRESETS = [2, 4, 8, 16].map((value) => ({ value, text: formatRepeat(value) }));

export function RepeatPanel({ clip }: ClipPanelProps) {
  const controller = useController();
  const preview = (repeat: number) => controller.preview((project) => updateClip(project, clip.id, { repeat }));
  return (
    <>
      <Stepper
        label={es.panel.repeatLabel}
        value={clip.repeat}
        min={1}
        // Un proyecto guardado puede tener más repeticiones de las que ofrece el control.
        max={Math.max(MAX_REPEAT, clip.repeat)}
        step={1}
        resetTo={1}
        format={formatRepeat}
        onChange={preview}
        onCommit={() => controller.commit()}
        onCancel={() => controller.cancelPreview()}
      />
      <Chips
        label={es.panel.presets(es.panel.repeatLabel)}
        options={PRESETS}
        value={clip.repeat}
        onChange={(times) => {
          preview(times);
          controller.commit();
        }}
      />
      <p className="text-sm text-muted">{es.panel.repeatResult(formatTime(clipLength(clip)))}</p>
    </>
  );
}
