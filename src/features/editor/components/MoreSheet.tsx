import { es } from '@/core/i18n';
import { Sheet, SheetAction } from '@/ui/Sheet';
import { useEditor, useProject } from '../model/context';
import { GENERAL_TOOLS, moreFragmentTools, type EditorTool } from '../tools/toolList';
import { TOOL_ICONS, toolLabel } from '../tools/toolViews';

interface MoreSheetProps {
  onTool: (tool: EditorTool) => void;
  onClose: () => void;
}

/** Todas las herramientas: en la barra entran las más usadas. */
export function MoreSheet({ onTool, onClose }: MoreSheetProps) {
  const { clips } = useProject();
  const hasSelected = useEditor((state) => state.selectedClipId !== null);
  return (
    <Sheet title={es.tools.moreTitle} onClose={onClose}>
      <ToolGroup title={es.tools.generalGroup} tools={GENERAL_TOOLS} onTool={onTool} />
      <ToolGroup title={es.tools.fragmentGroup} hint={hasSelected ? undefined : es.tools.noFragment} tools={moreFragmentTools(clips.length)} onTool={onTool} />
    </Sheet>
  );
}

function ToolGroup({ title, hint, tools, onTool }: { title: string; hint?: string; tools: readonly EditorTool[]; onTool: (tool: EditorTool) => void }) {
  return (
    <section className="mb-4 last:mb-0">
      <h3 className="font-semibold">{title}</h3>
      {hint && <p className="text-sm text-muted">{hint}</p>}
      <div className="mt-1 grid grid-cols-2 gap-x-6">
        {tools.map((tool) => (
          <SheetAction key={tool} icon={TOOL_ICONS[tool]} danger={tool === 'delete'} onClick={() => onTool(tool)}>
            {toolLabel(tool)}
          </SheetAction>
        ))}
      </div>
    </section>
  );
}
