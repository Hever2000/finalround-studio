import { es } from '@/core/i18n';
import { Button } from '@/ui/Button';
import { ImportIcon } from '@/ui/icons';

export function EmptyEditor({ hasSongs, onPick }: { hasSongs: boolean; onPick: () => void }) {
  return (
    <section className="grid min-h-0 flex-1 content-center justify-items-center overflow-y-auto px-6 py-4 text-center">
      <h2 className="font-display text-3xl leading-tight font-bold text-balance">{es.editor.emptyTitle}</h2>
      <p className="mt-2 max-w-xs text-muted">{hasSongs ? es.editor.emptyBodySongs : es.editor.emptyBody}</p>
      <Button icon={<ImportIcon />} onClick={onPick} className="mt-6 min-h-14 px-7 text-lg">
        {es.editor.emptyAction}
      </Button>
      <p className="mt-3 text-sm text-muted not-pointer-fine:hidden">{es.editor.emptyDrop}</p>
    </section>
  );
}
