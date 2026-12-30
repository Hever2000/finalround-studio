import { es } from '@/core/i18n';
import { updateClip, updateMaster } from '@/domain/operations';
import { framesToSeconds, secondsToFrames } from '@/domain/project';
import { clipFades, clipLength, effectiveFades } from '@/domain/timeline';
import { Chips } from '@/ui/Chips';
import { Stepper } from '@/ui/Stepper';
import { formatSeconds } from '../format';
import { useController, useLayout, useProject } from '../model/context';
import type { ClipPanelProps } from './panelProps';

const MAX_SECONDS = 15;
const PRESETS = [0, 1, 3, 5, 10].map((value) => ({ value, text: value === 0 ? es.panel.none : formatSeconds(value) }));

interface Fades {
  fadeIn: number;
  fadeOut: number;
}

interface FadeControlsProps {
  fades: Fades;
  /** Lo que de verdad suena: si los dos no entran, se achican. */
  actual: Fades;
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
  const actual = { fadeIn: clip.fadeInOffset === undefined ? fadeIn : fades.fadeIn, fadeOut: clip.fadeOutOffset === undefined ? fadeOut : fades.fadeOut };
  return <FadeControls fades={fades} actual={actual} parts={parts} onChange={(patch) => controller.preview((project) => updateClip(project, clip.id, patch))} />;
}

export function MasterFadesPanel() {
  const controller = useController();
  const project = useProject();
  const { total } = useLayout();
  return <FadeControls fades={project} actual={effectiveFades(project, total)} onChange={(patch) => controller.preview((current) => updateMaster(current, patch))} />;
}

function FadeControls({ fades, actual, parts = { fadeIn: false, fadeOut: false }, onChange }: FadeControlsProps) {
  return (
    <>
      <FadeControl label={es.panel.fadeIn} frames={fades.fadeIn} actual={actual.fadeIn} isPart={parts.fadeIn} onChange={(fadeIn) => onChange({ fadeIn })} />
      <FadeControl label={es.panel.fadeOut} frames={fades.fadeOut} actual={actual.fadeOut} isPart={parts.fadeOut} onChange={(fadeOut) => onChange({ fadeOut })} />
      <p className="text-sm text-muted">{parts.fadeIn || parts.fadeOut ? es.panel.fadePartHint : es.panel.fadesHint}</p>
    </>
  );
}

interface FadeControlProps {
  label: string;
  frames: number;
  actual: number;
  isPart: boolean;
  onChange: (frames: number) => void;
}

function FadeControl({ label, frames, actual, isPart, onChange }: FadeControlProps) {
  const controller = useController();
  const seconds = framesToSeconds(frames);
  const actualSeconds = framesToSeconds(actual);
  const preview = (value: number) => onChange(secondsToFrames(value));
  const format = (value: number) => (isPart ? es.panel.fadePart : value === 0 ? es.panel.none : formatSeconds(value));
  return (
    <div>
      <Stepper label={label} value={seconds} min={0} max={MAX_SECONDS} step={0.5} resetTo={0} format={format} onChange={preview} onCommit={() => controller.commit()} onCancel={() => controller.cancelPreview()} />
      <Chips
        label={es.panel.presets(label)}
        options={PRESETS}
        value={isPart ? null : seconds}
        onChange={(value) => {
          preview(value);
          controller.commit();
        }}
      />
      {seconds - actualSeconds > 0.05 && <p className="mt-1 text-sm text-muted">{es.panel.fadeClamped(formatSeconds(actualSeconds))}</p>}
    </div>
  );
}
