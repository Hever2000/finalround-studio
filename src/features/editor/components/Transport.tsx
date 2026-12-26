import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { formatTime, formatTimePrecise } from '@/domain/format';
import { secondsToFrames } from '@/domain/project';
import { IconButton } from '@/ui/Button';
import { FitIcon, JumpStartIcon, LoopIcon, PauseIcon, PlayIcon, ZoomInIcon, ZoomOutIcon } from '@/ui/icons';
import { showToast } from '@/ui/toast';
import { useController, useEditor, useLayout, usePosition } from '../model/context';
import type { Loop } from '../model/EditorController';
import { canZoomIn, canZoomOut } from '../waveform/geometry';

const ZOOM_STEP = 1.8;
const SKIP = secondsToFrames(5);

export function Transport() {
  const controller = useController();
  const status = useEditor((state) => state.status);
  const isPlaying = status === 'playing' || status === 'loading';
  const skip = (frames: number) => controller.seekVisible(controller.position.getState().frame + frames);

  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-y-1 px-4 lg:grid-cols-[1fr_auto_1fr] lg:px-6 lg:py-2 short:grid-cols-[1fr_auto_1fr]">
      <TimeReadout />
      <div className="col-span-2 row-start-2 flex items-center justify-center gap-2 pb-2 cramped:-mt-1 cramped:pb-1 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:pb-0 short:col-span-1 short:col-start-2 short:row-start-1 short:gap-0 short:pb-0">
        <IconButton label={es.editor.toStart} onClick={() => controller.seekVisible(0)} className="size-12">
          <JumpStartIcon />
        </IconButton>
        <SkipButton label={es.editor.back5} onClick={() => skip(-SKIP)} text={'\u22125'} />
        <button
          type="button"
          aria-label={isPlaying ? es.editor.pause : es.editor.play}
          aria-busy={status === 'loading'}
          onClick={() => controller.togglePlay()}
          className="mx-1 grid size-18 shrink-0 place-items-center rounded-full bg-action text-on-action transition enabled:active:scale-95 short:size-13 cramped:size-14"
        >
          {isPlaying ? <PauseIcon className="size-8" /> : <PlayIcon className="size-8" />}
        </button>
        <SkipButton label={es.editor.forward5} onClick={() => skip(SKIP)} text="+5" />
        <LoopButton />
      </div>
      <ZoomButtons />
    </div>
  );
}

/** Apagado, dice qué repetiría; prendido, qué repite. */
function LoopButton() {
  const controller = useController();
  const loop = useEditor((state) => state.loop);
  const selectedId = useEditor((state) => state.selectedClipId);
  const label = loop ? loopName(loop, selectedId) : selectedId ? es.editor.loopBlock : es.editor.loopWhole;
  const toggle = () => {
    if (loop) controller.stopLoop();
    else showToast(loopName(controller.startLoop(), selectedId));
  };
  return (
    <IconButton label={label} aria-pressed={loop !== null} onClick={toggle} className={`size-12 ${loop ? 'bg-action text-on-action hover:bg-action' : ''}`}>
      <LoopIcon />
    </IconButton>
  );
}

function loopName({ clipId }: Loop, selectedId: string | null): string {
  if (clipId === null) return es.editor.loopingWhole;
  return clipId === selectedId ? es.editor.loopingBlock : es.editor.loopingOther;
}

function TimeReadout() {
  const now = usePosition(formatTimePrecise);
  const { total } = useLayout();
  return (
    <p className="tabular flex items-baseline gap-2 whitespace-nowrap">
      <span data-testid="position" className="min-w-[4.2ch] font-display text-3xl leading-none font-bold">
        {now}
      </span>
      <span data-testid="total" className="text-sm text-muted">
        / {formatTime(total)}
      </span>
    </p>
  );
}

function SkipButton({ label, text, onClick }: { label: string; text: string; onClick: () => void }) {
  return (
    <IconButton label={label} onClick={onClick} className="tabular size-12 font-display text-xl font-bold">
      {text}
    </IconButton>
  );
}

function ZoomButtons() {
  const controller = useController();
  const { total } = useLayout();
  const { view, width } = useStore(controller.view);
  const isWide = canZoomOut(view, { width, total });
  return (
    <div className="-mr-2 flex justify-self-end">
      <IconButton label={es.editor.zoomOut} disabled={!isWide} onClick={() => controller.zoom(1 / ZOOM_STEP)}>
        <ZoomOutIcon />
      </IconButton>
      <IconButton label={es.editor.zoomFit} disabled={!isWide} onClick={() => controller.fit()}>
        <FitIcon />
      </IconButton>
      <IconButton label={es.editor.zoomIn} disabled={!canZoomIn(view)} onClick={() => controller.zoom(ZOOM_STEP)}>
        <ZoomInIcon />
      </IconButton>
    </div>
  );
}
