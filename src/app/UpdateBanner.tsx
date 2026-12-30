import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { isWorking, jobsStore } from '@/core/jobs';
import { applyUpdate, updateStore } from '@/core/pwa';
import { Button } from '@/ui/Button';

/**
 * Avisa y espera: recargar por su cuenta cortaría una importación o una exportación.
 * El margen negativo descuenta el espacio de la barra de estado, que cada pantalla
 * también deja arriba. Por eso va encima: esa parte de la pantalla queda debajo.
 */
export function UpdateBanner() {
  const ready = useStore(updateStore, (state) => state.ready);
  const isBusy = useStore(jobsStore, isWorking);
  if (!ready) return null;
  return (
    <div
      role="status"
      className="relative z-10 mb-[calc(env(safe-area-inset-top)*-1)] flex min-h-13 shrink-0 items-center justify-between gap-3 bg-raised px-4 pt-[calc(env(safe-area-inset-top)+0.25rem)] pb-1 text-sm"
    >
      <p>{isBusy ? es.update.busy : es.update.ready}</p>
      {!isBusy && <Button onClick={() => void applyUpdate()}>{es.update.apply}</Button>}
    </div>
  );
}
