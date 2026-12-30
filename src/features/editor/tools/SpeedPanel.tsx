import { useState } from 'react';
import { es } from '@/core/i18n';
import { formatTime } from '@/domain/format';
import { speedForDuration, updateClip } from '@/domain/operations';
import { LIMITS } from '@/domain/project';
import { clipLength } from '@/domain/timeline';
import { Chips } from '@/ui/Chips';
import { Stepper } from '@/ui/Stepper';
import { SwitchRow } from '@/ui/SwitchRow';
import { showToast } from '@/ui/toast';
import { TimeField } from '../components/TimeField';
import { formatSpeed } from '../format';
import { useController, useProject } from '../model/context';
import type { ClipPanelProps } from './panelProps';

const PRESETS = [0.75, 0.9, 1, 1.1, 1.25].map((value) => ({ value, text: formatSpeed(value) }));

export function SpeedPanel({ clip }: ClipPanelProps) {
  const controller = useController();
  const { clips } = useProject();
  const [isWholeSong, setIsWholeSong] = useState(false);
  const siblings = clips.filter(({ sourceId }) => sourceId === clip.sourceId);
  const canApplyToSong = siblings.length > 1;

  const applySpeed = (speed: number, toSong: boolean) =>
    controller.preview((project) => (toSong ? siblings : [clip]).reduce((next, { id }) => updateClip(next, id, { speed }), project));
  const preview = (speed: number) => applySpeed(speed, isWholeSong && canApplyToSong);
  const set = (speed: number) => {
    preview(speed);
    controller.commit();
  };

  const fitTo = (frames: number) => {
    // Lo que quedó escrito puede llegar cuando el bloque ya se eliminó.
    if (!controller.project.clips.some(({ id }) => id === clip.id)) return;
    const shortest = clipLength({ ...clip, speed: LIMITS.speed.max });
    const longest = clipLength({ ...clip, speed: LIMITS.speed.min });
    if (frames < shortest || frames > longest) showToast(es.panel.durationClamped(formatTime(shortest), formatTime(longest)));
    set(speedForDuration(clip, frames));
  };

  return (
    <>
      <Stepper
        label={es.tools.speed}
        {...LIMITS.speed}
        step={0.01}
        value={clip.speed}
        resetTo={1}
        format={formatSpeed}
        onChange={preview}
        onCommit={() => controller.commit()}
        onCancel={() => controller.cancelPreview()}
      />
      <Chips label={es.panel.presets(es.tools.speed)} options={PRESETS} value={clip.speed} onChange={set} />
      <div className="flex items-end gap-4">
        <div className="w-32 shrink-0">
          <TimeField label={es.panel.duration} frames={clipLength(clip)} steps={[]} onChange={fitTo} />
        </div>
        <p className="pb-1 text-sm text-muted">{es.panel.speedHint}</p>
      </div>
      {canApplyToSong && (
        <SwitchRow
          label={es.panel.applyToSong}
          detail={es.panel.applyToSongDetail(siblings.length)}
          checked={isWholeSong}
          onChange={(checked) => {
            setIsWholeSong(checked);
            if (checked) {
              applySpeed(clip.speed, true);
              controller.commit();
            }
          }}
        />
      )}
    </>
  );
}
