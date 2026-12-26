import { es } from '@/core/i18n';
import { useEditor, useProject } from '../model/context';
import type { PanelId } from '../model/EditorController';
import { FadesPanel, MasterFadesPanel } from './FadesPanel';
import { MasterPanel } from './MasterPanel';
import { PitchPanel, VolumePanel } from './LevelPanels';
import { RepeatPanel } from './RepeatPanel';
import { SpeedPanel } from './SpeedPanel';
import { ToolPanel } from './ToolPanel';
import { TransitionPanel } from './TransitionPanel';
import { TrimPanel } from './TrimPanel';
import type { ClipPanelProps } from './panelProps';

const TITLES: Record<PanelId, string> = {
  speed: es.tools.speed,
  pitch: es.tools.pitch,
  volume: es.tools.volume,
  fades: es.tools.fades,
  loop: es.tools.loop,
  trim: es.tools.trim,
  transition: es.tools.transition,
  master: es.tools.master,
  masterFades: es.tools.masterFades,
};

const CLIP_PANELS: Partial<Record<PanelId, (props: ClipPanelProps) => React.ReactNode>> = {
  speed: SpeedPanel,
  pitch: PitchPanel,
  volume: VolumePanel,
  fades: FadesPanel,
  loop: RepeatPanel,
  trim: TrimPanel,
  transition: TransitionPanel,
};

/** El panel abierto, si lo que ajusta sigue existiendo. */
export function ActivePanel() {
  const panel = useEditor((state) => state.panel);
  const sources = useEditor((state) => state.sources);
  const { clips } = useProject();
  const selectedId = useEditor((state) => state.selectedClipId);
  if (!panel) return null;

  const title = TITLES[panel];
  const Content = CLIP_PANELS[panel];
  if (!Content) {
    return (
      <ToolPanel title={title} subject={es.panel.whole}>
        {panel === 'master' ? <MasterPanel /> : <MasterFadesPanel />}
      </ToolPanel>
    );
  }
  const clip = clips.find(({ id }) => id === selectedId);
  if (!clip) return null;
  return (
    <ToolPanel title={title} subject={sources[clip.sourceId]?.name ?? ''}>
      {/* Con otro fragmento, lo que se estaba escribiendo o eligiendo no corresponde. */}
      <Content key={clip.id} clip={clip} />
    </ToolPanel>
  );
}
