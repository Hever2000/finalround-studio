import { useState } from 'react';
import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import { installStore, promptInstall } from '@/core/pwa';
import { Button, IconButton } from '@/ui/Button';
import { CloseIcon, DownloadIcon } from '@/ui/icons';

const KEY = 'finalround-studio.install-hint';

function wasHidden(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

interface InstallHintProps {
  /** Ya hay canciones o proyectos en este navegador. */
  hasContent: boolean;
}

/**
 * En iOS explica cómo instalarla, porque ahí el navegador borra los datos de los sitios que
 * no se usan. Pero la app instalada no comparte los datos con Safari: empieza vacía, y hay
 * que decirlo antes. En los demás, un botón.
 */
export function InstallHint({ hasContent }: InstallHintProps) {
  const mode = useStore(installStore, (state) => state.mode);
  const [isHidden, setIsHidden] = useState(wasHidden);
  if (isHidden || mode === 'none') return null;
  const iosBody = hasContent ? es.home.installIosBodyWithContent : es.home.installIosBody;
  const dismiss = () => {
    setIsHidden(true);
    try {
      localStorage.setItem(KEY, 'hidden');
    } catch {
      // Sin localStorage vuelve a aparecer la próxima vez.
    }
  };
  return (
    <aside className="mb-6 flex items-start gap-2 rounded-md bg-surface py-2 pr-1 pl-4 sm:max-w-md">
      <div className="min-w-0 flex-1 py-1 text-sm">
        <p className="font-semibold">{mode === 'ios' ? es.home.installIosTitle : es.home.installTitle}</p>
        <p className="mt-0.5 text-muted">{mode === 'ios' ? iosBody : es.home.installBody}</p>
        {mode === 'prompt' && (
          <Button variant="secondary" icon={<DownloadIcon />} onClick={() => void promptInstall()} className="mt-3">
            {es.home.install}
          </Button>
        )}
      </div>
      <IconButton label={es.home.installDismiss} onClick={dismiss}>
        <CloseIcon className="size-5" />
      </IconButton>
    </aside>
  );
}
