import { es } from '@/core/i18n';
import { Sheet, SheetAction } from '@/ui/Sheet';
import { useController, useEditor, usePosition, useProject } from '../model/context';
import { GENERAL_TOOLS, moreFragmentTools, type EditorTool } from '../tools/toolList';
import { toolView } from '../tools/toolViews';

interface MoreSheetProps {
  onTool: (tool: EditorTool) => void;
  onClose: () => void;
}

/** Todas las herramientas: en la barra entran las más usadas. */
export function MoreSheet({ onTool, onClose }: MoreSheetProps) {
  const { clips } = useProject();
  const controller = useController();
  const isMuted = usePosition(() => controller.targetClip?.muted === true);
  const hasSelected = useEditor((state) => state.selectedClipId !== null);
  return (
    <Sheet title={es.tools.moreTitle} onClose={onClose}>
      <ToolGroup title={es.tools.generalGroup} tools={GENERAL_TOOLS} isMuted={isMuted} onTool={onTool} />
      <ToolGroup title={es.tools.fragmentGroup} hint={hasSelected ? undefined : es.tools.noFragment} tools={moreFragmentTools(clips.length)} isMuted={isMuted} onTool={onTool} />
    </Sheet>
  );
}

interface ToolGroupProps {
  title: string;
  hint?: string;
  tools: readonly EditorTool[];
  isMuted: boolean;
  onTool: (tool: EditorTool) => void;
}

function ToolGroup({ title, hint, tools, isMuted, onTool }: ToolGroupProps) {
  return (
    <section className="mb-4 last:mb-0">
      <h3 className="font-semibold">{title}</h3>
      {hint && <p className="text-sm text-muted">{hint}</p>}
      <div className="mt-1 grid grid-cols-2 gap-x-6">
        {tools.map((tool) => {
          const { icon, label } = toolView(tool, isMuted);
          return (
            <SheetAction key={tool} icon={icon} danger={tool === 'delete'} onClick={() => onTool(tool)}>
              {label}
            </SheetAction>
          );
        })}
      </div>
    </section>
  );
}
