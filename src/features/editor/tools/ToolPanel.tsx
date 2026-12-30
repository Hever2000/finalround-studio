import type { ReactNode } from 'react';
import { es } from '@/core/i18n';
import { Button } from '@/ui/Button';
import { useController } from '../model/context';

/** Panel que convive con la onda y la reproducción: los cambios se oyen mientras se ajustan. */
export function ToolPanel({ title, subject, children }: { title: string; subject: string; children: ReactNode }) {
  const controller = useController();
  return (
    <section aria-label={title} className="flex min-h-0 flex-col rounded-t-2xl bg-surface lg:h-full lg:rounded-none lg:rounded-l-2xl short:h-full short:rounded-none short:rounded-l-2xl">
      <header className="flex items-center justify-between gap-3 pt-2 pr-3 pl-5">
        <div className="min-w-0">
          <h2 tabIndex={-1} className="outline-none font-display text-xl leading-tight font-bold">{title}</h2>
          <p className="truncate text-sm text-muted">{subject}</p>
        </div>
        <Button variant="secondary" onClick={() => controller.closePanel()}>
          {es.common.done}
        </Button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pt-2 pb-4">{children}</div>
    </section>
  );
}
