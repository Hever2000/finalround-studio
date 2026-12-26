import { create } from 'zustand';

const VISIBLE_MS = 3200;

const useToastStore = create<{ message: string | null }>(() => ({ message: null }));
let timer: ReturnType<typeof setTimeout> | undefined;

export function showToast(message: string): void {
  clearTimeout(timer);
  useToastStore.setState({ message });
  timer = setTimeout(() => useToastStore.setState({ message: null }), VISIBLE_MS);
}

/** Confirmaciones breves, arriba: abajo están las herramientas. La región existe siempre para que se anuncien. */
export function Toaster() {
  const message = useToastStore((state) => state.message);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 top-[calc(env(safe-area-inset-top)+4rem)] short:top-[calc(env(safe-area-inset-top)+0.375rem)] z-40 flex justify-center">
      {message && (
        <p key={message} className="toast rounded-md bg-action px-4 py-2.5 text-sm font-medium text-on-action">
          {message}
        </p>
      )}
    </div>
  );
}
