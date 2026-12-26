import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { applyUpdate, updateStore } from '@/core/pwa';
import { Button } from '@/ui/Button';

/** Avisa y espera: recargar por su cuenta cortaría una importación o una exportación. */
export function UpdateBanner() {
  const ready = useStore(updateStore, (state) => state.ready);
  if (!ready) return null;
  return (
    <div
      role="status"
      className="flex min-h-13 items-center justify-between gap-3 bg-raised px-4 pt-[calc(env(safe-area-inset-top)+0.25rem)] pb-1 text-sm"
    >
      <p>{es.update.ready}</p>
      <Button onClick={() => void applyUpdate()}>{es.update.apply}</Button>
    </div>
  );
}
