import { createStore } from 'zustand/vanilla';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

export type InstallMode =
  /** Ya está instalada, o el navegador no dice que se pueda. */
  | 'none'
  /** El navegador ofrece su propio diálogo. */
  | 'prompt'
  /** iOS: solo desde el menú Compartir. */
  | 'ios';

export const installStore = createStore<{ mode: InstallMode }>(() => ({ mode: 'none' }));

let deferred: BeforeInstallPromptEvent | null = null;

/** Solo Safari informa `standalone`. La pantalla táctil descarta las Mac. */
function isIosBrowser(): boolean {
  const { standalone } = navigator as { standalone?: boolean };
  return standalone === false && navigator.maxTouchPoints > 0;
}

function withdraw(): void {
  deferred = null;
  installStore.setState({ mode: 'none' });
}

/** Hay que llamarla apenas arranca la app: el navegador puede avisar antes de que haya algo en pantalla. */
export function listenForInstall(): void {
  installStore.setState({ mode: isIosBrowser() ? 'ios' : 'none' });
  if (window.matchMedia('(display-mode: standalone)').matches) return;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    installStore.setState({ mode: 'prompt' });
  });
  window.addEventListener('appinstalled', withdraw);
}

/** El aviso del navegador sirve una sola vez. Si la persona cancela, Chrome puede mandar otro. */
export async function promptInstall(): Promise<void> {
  const event = deferred;
  withdraw();
  await event?.prompt();
}
