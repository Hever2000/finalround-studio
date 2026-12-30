import type { ReactNode } from 'react';
import { es } from '@/core/i18n';
import { CloseIcon, MoreIcon } from '@/ui/icons';
import { useController, useEditor, useProject } from '../model/context';
import { toolbarTools, type EditorTool } from '../tools/toolList';
import { toolView } from '../tools/toolViews';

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
        {tools.map((tool) => (
          <ToolButton key={tool} {...toolView(tool, selected?.muted === true)} onClick={() => onTool(tool)} />
        ))}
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
  onClick: () => void;
}

function ToolButton({ icon, label, onClick }: ToolButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-16 max-w-[4.75rem] min-w-[3.9rem] shrink-0 flex-col items-center justify-start gap-1 rounded-md px-1.5 pt-2 pb-1 text-center text-xs leading-[1.15] font-medium hover:bg-raised short:min-h-14 short:pt-1.5"
    >
      {icon}
      {label}
    </button>
  );
}
