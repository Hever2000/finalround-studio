import { createStore } from 'zustand/vanilla';

export type Theme = 'dark' | 'light';

/** También lo lee public/theme-init.js, antes del primer pintado. */
const KEY = 'finalround-studio.theme';
const BAR_COLORS: Record<Theme, string> = { dark: '#0e1633', light: '#edf0f8' };

function current(): Theme {
  return globalThis.document?.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export const themeStore = createStore<{ theme: Theme }>(() => ({ theme: current() }));

/** `theme-init.js` no toca el color de la barra del navegador: la etiqueta ya está, pero en oscuro. */
export function syncThemeColor(theme: Theme = current()): void {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLORS[theme]);
}

export function toggleTheme(): void {
  const theme: Theme = themeStore.getState().theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  syncThemeColor(theme);
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Sin localStorage, el tema dura hasta que se cierre la app.
  }
  themeStore.setState({ theme });
}
