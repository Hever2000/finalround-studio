import type { ReactNode } from 'react';
import { es } from '@/core/i18n';
import { Button } from '@/ui/Button';
import { AlertIcon } from '@/ui/icons';
import { useController, useEditor } from '../model/context';

/** Lo que puede hacer perder trabajo queda a la vista hasta que se resuelva. */
export function Notices() {
  const controller = useController();
  const save = useEditor((state) => state.save);
  const missing = useEditor((state) => state.missing);
  const sources = useEditor((state) => state.sources);
  const clips = useEditor((state) => state.history.present.clips);
  const missingInUse = missing.filter((id) => clips.some(({ sourceId }) => sourceId === id));

  const [deleted, evicted] = [missingInUse.filter((id) => !sources[id]), missingInUse.filter((id) => sources[id])];
  const remove = (ids: readonly string[]) => controller.edit((project) => ({ ...project, clips: project.clips.filter(({ sourceId }) => !ids.includes(sourceId)) }));

  return (
    <>
      {(save === 'failed' || save === 'full') && (
        <Notice action={es.editor.retry} onAction={() => void controller.save()}>
          {save === 'full' ? es.editor.saveFull : es.editor.saveFailed}
        </Notice>
      )}
      {evicted.length > 0 && (
        <Notice action={es.editor.missingAction} onAction={() => remove(evicted)}>
          {es.editor.missing(evicted.map((id) => `«${sources[id]!.name}»`).join(', '))}
        </Notice>
      )}
      {deleted.length > 0 && (
        <Notice action={es.editor.missingAction} onAction={() => remove(deleted)}>
          {es.editor.missingDeleted(deleted.length)}
        </Notice>
      )}
    </>
  );
}

function Notice({ children, action, onAction }: { children: ReactNode; action: string; onAction: () => void }) {
  return (
    <div role="alert" className="mx-4 mb-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-2 rounded-md bg-raised py-2 pr-2 pl-3 text-sm">
      <p className="flex min-w-48 flex-1 items-start gap-2">
        <AlertIcon className="size-5 shrink-0 text-danger" />
        {children}
      </p>
      <Button variant="secondary" onClick={onAction} className="bg-line">
        {action}
      </Button>
    </div>
  );
}
