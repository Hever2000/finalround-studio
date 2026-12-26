import { Outlet, ScrollRestoration } from 'react-router';
import { es } from '@/core/i18n';
import { Toaster } from '@/ui/toast';
import { UpdateBanner } from './UpdateBanner';

/** Cada pantalla pone sus márgenes: el editor ocupa todo, sin desplazarse. */
export function AppShell() {
  return (
    <div className="flex min-h-dvh flex-col has-[.editor]:h-dvh has-[.editor]:overflow-hidden">
      <a href="#main" className="fixed top-2 left-2 z-50 -translate-y-20 rounded-md bg-action px-4 py-2 text-on-action focus:translate-y-0">
        {es.common.skip}
      </a>
      <UpdateBanner />
      <main id="main" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
        <Outlet />
      </main>
      <Toaster />
      <ScrollRestoration />
    </div>
  );
}
