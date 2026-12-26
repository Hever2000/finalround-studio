import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { IconButton } from '@/ui/Button';
import { AlertIcon, CloseIcon } from '@/ui/icons';
import type { ImportItem, ImportQueue } from './ImportQueue';

/** Las canciones que se están preparando y las que no se pudieron importar. */
export function ImportList({ queue }: { queue: ImportQueue }) {
  const items = useStore(queue.store, (state) => state.items);
  if (items.length === 0) return null;
  return (
    <ul aria-label={es.import.listLabel} className="max-h-44 overflow-y-auto overscroll-contain">
      {items.map((item) => (
        <ImportRow key={item.id} item={item} onDismiss={() => queue.dismiss(item.id)} />
      ))}
    </ul>
  );
}

function ImportRow({ item, onDismiss }: { item: ImportItem; onDismiss: () => void }) {
  const { fileName, status, progress, failure = 'unknown' } = item;
  const hasFailed = status === 'failed';
  const percent = Math.round(progress * 100);
  return (
    <li className="flex items-center gap-3 py-1">
      {hasFailed && <AlertIcon className="size-5 shrink-0 text-danger" />}
      <div className="min-w-0 flex-1">
        <p className="flex justify-between gap-3 text-sm">
          <span className="truncate font-medium">{fileName}</span>
          {!hasFailed && <span className="tabular shrink-0 text-muted">{status === 'waiting' ? es.import.waiting : `${percent} %`}</span>}
        </p>
        {hasFailed ? (
          <p role="alert" className="text-sm text-muted">
            {es.import.failures[failure]}
          </p>
        ) : (
          <progress className="progress mt-1.5 block" aria-label={es.import.progress(fileName)} value={progress} max={1} />
        )}
      </div>
      <IconButton label={hasFailed ? es.import.dismiss(fileName) : es.import.cancel(fileName)} onClick={onDismiss}>
        <CloseIcon className="size-5" />
      </IconButton>
    </li>
  );
}
