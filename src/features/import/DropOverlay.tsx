import { es } from '@/core/i18n';
import { ImportIcon } from '@/ui/icons';

export function DropOverlay() {
  return (
    <div className="pointer-events-none fixed inset-3 z-50 grid place-items-center rounded-2xl border-2 border-dashed border-text bg-bg/90">
      <p className="flex items-center gap-3 font-display text-3xl font-bold">
        <ImportIcon className="size-8" />
        {es.import.drop}
      </p>
    </div>
  );
}
