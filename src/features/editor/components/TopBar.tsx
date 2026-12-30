import { Link } from 'react-router';
import { es } from '@/core/i18n';
import { Button, IconButton } from '@/ui/Button';
import { BackIcon, RedoIcon, UndoIcon } from '@/ui/icons';
import { showToast } from '@/ui/toast';
import { useController, useEditor, useProject } from '../model/context';

interface TopBarProps {
  onRename: () => void;
  onExport: () => void;
}

export function TopBar({ onRename, onExport }: TopBarProps) {
  const controller = useController();
  const { name, clips } = useProject();
  const save = useEditor((state) => state.save);
  const canUndo = useEditor((state) => state.history.past.length > 0);
  const canRedo = useEditor((state) => state.history.future.length > 0);
  const isUnsaved = save === 'failed' || save === 'full';

  return (
    <header className="@container shrink-0">
      <div className="flex items-center gap-1 py-1 pr-3 pl-1 lg:px-4 @max-[22rem]:gap-0 @max-[22rem]:pr-2 @max-[16rem]:flex-wrap @max-[16rem]:justify-end">
        <Link to="/" viewTransition aria-label={es.common.back} title={es.common.back} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-raised">
          <BackIcon />
        </Link>
        <h1 className="min-w-0 flex-1 @max-[16rem]:basis-2/3">
          <button type="button" aria-label={es.editor.rename(name)} onClick={onRename} className="block min-h-11 max-w-full rounded-md px-1 text-left hover:bg-raised">
            <span className="block truncate font-display text-xl leading-tight font-bold">{name}</span>
            <span className={`block text-xs ${isUnsaved ? 'text-danger' : 'text-muted'}`}>{es.editor.save[save]}</span>
          </button>
        </h1>
        <IconButton
          label={es.editor.undo}
          disabled={!canUndo}
          onClick={() => {
            if (controller.undo()) showToast(es.editor.undone);
          }}
        >
          <UndoIcon />
        </IconButton>
        <IconButton
          label={es.editor.redo}
          disabled={!canRedo}
          onClick={() => {
            if (controller.redo()) showToast(es.editor.redone);
          }}
        >
          <RedoIcon />
        </IconButton>
        <Button onClick={onExport} disabled={clips.length === 0} className="ml-1 px-3.5 @max-[22rem]:ml-0 @max-[22rem]:px-2.5">
          {es.editor.export}
        </Button>
      </div>
    </header>
  );
}
