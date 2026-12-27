import { db, projectsRepo } from '@/core/db';
import { cleanupExports } from '@/core/export';
import { listenForInstall, registerServiceWorker } from '@/core/pwa';
import { collectGarbage, isStorageSupported } from '@/core/storage';
import { syncThemeColor } from '@/core/theme';
import { defaultName } from '@/features/projects';

/** `false` si el navegador no deja guardar proyectos ni canciones. */
export async function bootstrap(): Promise<boolean> {
  listenForInstall();
  syncThemeColor();
  if (import.meta.env.PROD) registerServiceWorker();
  try {
    if (!(await isStorageSupported())) return false;
    await db.open();
  } catch {
    return false;
  }
  // Antes que nada: las listas tienen que mostrar los últimos cambios.
  await projectsRepo.recoverDrafts();
  // Si falla no impide usar la app: se reintenta la próxima vez.
  await collectGarbage().catch(() => undefined);
  // Lo exportado en otra sesión ya se entregó. Después, un archivo listo tiene que poder leerse.
  await cleanupExports().catch(() => undefined);
  // Las listas ya no los muestran, así que no hace falta esperar. Si la app abre en un editor, el suyo puede ser uno de estos.
  if (!window.location.pathname.startsWith('/editor/')) void projectsRepo.removeUnused(defaultName()).catch(() => undefined);
  return true;
}
