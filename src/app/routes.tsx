import { createBrowserRouter } from 'react-router';
import { HomePage } from '@/features/home';
import { ProjectsPage } from '@/features/projects';
import { SongsPage } from '@/features/songs';
import { AppShell } from './AppShell';
import { ErrorScreen, NotFoundPage } from './ErrorScreen';

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <ErrorScreen />,
    HydrateFallback: () => null,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/projects', element: <ProjectsPage /> },
      { path: '/songs', element: <SongsPage /> },
      // Aparte: el inicio no necesita el motor de audio para abrir.
      { path: '/editor/:id', lazy: async () => ({ Component: (await import('@/features/editor')).EditorPage }) },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
