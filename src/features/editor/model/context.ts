import { createContext, use } from 'react';
import { useStore } from 'zustand';
import type { Project } from '@/domain/project';
import type { Layout } from '@/domain/timeline';
import type { ImportQueue } from '@/features/import';
import type { EditorController, EditorState } from './EditorController';
import { layoutOf } from './layout';

export interface EditorSession {
  controller: EditorController;
  imports: ImportQueue;
  /** Deja que otra pestaña abra el proyecto. */
  release: () => void;
}

export const EditorContext = createContext<EditorSession | null>(null);

export function useSession(): EditorSession {
  const session = use(EditorContext);
  if (!session) throw new Error('Falta EditorContext');
  return session;
}

export const useController = (): EditorController => useSession().controller;

export function useEditor<T>(selector: (state: EditorState) => T): T {
  return useStore(useController().store, selector);
}

export const useProject = (): Project => useEditor((state) => state.history.present);

export const useLayout = (): Layout => layoutOf(useProject());

export function usePosition<T>(selector: (frame: number) => T): T {
  return useStore(useController().position, (state) => selector(state.frame));
}
