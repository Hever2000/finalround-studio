export type EditorTool =
  | 'split' | 'add' | 'order' | 'volume' | 'speed' | 'pitch' | 'fades' | 'mute' | 'loop' | 'duplicate' | 'delete' | 'keep' | 'trim' | 'transition'
  | 'normalize' | 'master' | 'masterFades';

/** Actúan sobre un fragmento. Sin uno elegido, toman el que está bajo el cursor. */
export const FRAGMENT_TOOLS: readonly EditorTool[] = ['split', 'delete', 'volume', 'speed', 'fades', 'trim', 'pitch', 'transition', 'loop', 'duplicate', 'mute', 'order'];

/** Todas las de un fragmento, para «Más». Quedarse con uno solo hace falta si hay otros. */
export const moreFragmentTools = (clipCount: number): readonly EditorTool[] => [...FRAGMENT_TOOLS.filter((tool) => tool !== 'order'), ...(clipCount > 1 ? (['keep'] as const) : [])];

export const GENERAL_TOOLS: readonly EditorTool[] = ['add', 'order', 'master', 'masterFades', 'normalize'];

/** Sin un fragmento elegido: lo que más se usa primero. Las demás están en «Más». */
const MAIN_TOOLS: readonly EditorTool[] = ['split', 'add', 'order', 'volume', 'speed', 'fades', 'master', 'masterFades', 'normalize'];

export const toolbarTools = (hasFragment: boolean): readonly EditorTool[] => (hasFragment ? FRAGMENT_TOOLS : MAIN_TOOLS);
