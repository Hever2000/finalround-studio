import type { ReactNode } from 'react';
import { es } from '@/core/i18n';
import { CloseIcon, MoreIcon, VolumeIcon } from '@/ui/icons';
import { useController, useEditor, useProject } from '../model/context';
import { toolbarTools, type EditorTool } from '../tools/toolList';
import { TOOL_ICONS, toolLabel } from '../tools/toolViews';

interface ToolbarProps {
  onTool: (tool: EditorTool) => void;
  onMore: () => void;
}

export function Toolbar({ onTool, onMore }: ToolbarProps) {
  const controller = useController();
  const { clips } = useProject();
  const selectedId = useEditor((state) => state.selectedClipId);
  const selected = clips.find(({ id }) => id === selectedId);
  const tools = toolbarTools(selected !== undefined);

  return (
    <div className="flex items-stretch">
      <div role="toolbar" aria-label={es.editor.toolbar} className="tool-strip flex min-w-0 flex-1 overflow-x-auto overscroll-x-contain pl-2 lg:justify-center">
        {selected && <ToolButton icon={<CloseIcon />} label={es.tools.deselect} onClick={() => controller.selectClip(null)} />}
        {tools.map((tool) => {
          const unmutes = tool === 'mute' && selected?.muted === true;
          return <ToolButton key={tool} icon={unmutes ? <VolumeIcon /> : TOOL_ICONS[tool]} label={unmutes ? es.tools.unmute : toolLabel(tool)} onClick={() => onTool(tool)} />;
        })}
      </div>
      <div className="border-l border-line/60 px-1">
        <ToolButton icon={<MoreIcon />} label={es.tools.more} onClick={onMore} />
      </div>
    </div>
  );
}

interface ToolButtonProps {
  icon: ReactNode;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export function ToolButton({ icon, label, danger = false, disabled, onClick }: ToolButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-16 max-w-[4.75rem] min-w-[3.9rem] shrink-0 flex-col items-center justify-start gap-1 rounded-md px-1.5 pt-2 pb-1 text-center text-xs leading-[1.15] font-medium enabled:hover:bg-raised disabled:opacity-40 short:min-h-14 short:pt-1.5 ${danger ? 'text-danger' : ''}`}
    >
      {icon}
      {label}
    </button>
  );
}
