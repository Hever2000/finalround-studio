import { es } from '@/core/i18n';
import { updateClip, updateMaster } from '@/domain/operations';
import { framesToSeconds, secondsToFrames } from '@/domain/project';
import { clipFades, clipLength } from '@/domain/timeline';
import { Chips } from '@/ui/Chips';
import { Stepper } from '@/ui/Stepper';
import { formatSeconds } from '../format';
import { useController, useProject } from '../model/context';
import type { ClipPanelProps } from './panelProps';

const MAX_SECONDS = 15;
const PRESETS = [0, 1, 3, 5, 10].map((value) => ({ value, text: value === 0 ? es.panel.none : formatSeconds(value) }));

interface Fades {
  fadeIn: number;
  fadeOut: number;
}

interface FadeControlsProps {
  fades: Fades;
  /** Los que son un pedazo de uno más largo: duran lo que ocupan en el fragmento. */
  parts?: { fadeIn: boolean; fadeOut: boolean };
  onChange: (patch: Partial<Fades>) => void;
}

export function FadesPanel({ clip }: ClipPanelProps) {
  const controller = useController();
  const length = clipLength(clip);
  const { fadeIn, fadeInOffset, fadeOut, fadeOutOffset } = clipFades(clip, length);
  const parts = {
    fadeIn: clip.fadeInOffset !== undefined && (fadeInOffset > 0 || fadeIn > length),
    fadeOut: clip.fadeOutOffset !== undefined && (fadeOutOffset > 0 || fadeOut > length),
  };
  const shown = (requested: number, offset: number | undefined, fade: number, outside: number) => (offset === undefined ? requested : Math.min(length, fade - outside));
  const fades = { fadeIn: shown(clip.fadeIn, clip.fadeInOffset, fadeIn, fadeInOffset), fadeOut: shown(clip.fadeOut, clip.fadeOutOffset, fadeOut, fadeOutOffset) };
  return <FadeControls fades={fades} parts={parts} onChange={(patch) => controller.preview((project) => updateClip(project, clip.id, patch))} />;
}

export function MasterFadesPanel() {
  const controller = useController();
  const project = useProject();
  return <FadeControls fades={project} onChange={(patch) => controller.preview((current) => updateMaster(current, patch))} />;
}

function FadeControls({ fades, parts = { fadeIn: false, fadeOut: false }, onChange }: FadeControlsProps) {
  return (
    <>
      <FadeControl label={es.panel.fadeIn} frames={fades.fadeIn} isPart={parts.fadeIn} onChange={(fadeIn) => onChange({ fadeIn })} />
      <FadeControl label={es.panel.fadeOut} frames={fades.fadeOut} isPart={parts.fadeOut} onChange={(fadeOut) => onChange({ fadeOut })} />
      <p className="text-sm text-muted">{parts.fadeIn || parts.fadeOut ? es.panel.fadePartHint : es.panel.fadesHint}</p>
    </>
  );
}

function FadeControl({ label, frames, isPart, onChange }: { label: string; frames: number; isPart: boolean; onChange: (frames: number) => void }) {
  const controller = useController();
  const seconds = framesToSeconds(frames);
  const preview = (value: number) => onChange(secondsToFrames(value));
  const format = (value: number) => (isPart ? es.panel.fadePart : value === 0 ? es.panel.none : formatSeconds(value));
  return (
    <div>
      <Stepper label={label} value={seconds} min={0} max={MAX_SECONDS} step={0.5} resetTo={0} format={format} onChange={preview} onCommit={() => controller.commit()} />
      <Chips
        label={es.panel.presets(label)}
        options={PRESETS}
        value={isPart ? null : seconds}
        onChange={(value) => {
          preview(value);
          controller.commit();
        }}
      />
    </div>
  );
}
