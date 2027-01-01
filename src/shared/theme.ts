import type { Theme } from './types.ts';

/** Needs a page: the background cannot know what the system wants. */
export function isDark(theme: unknown): boolean {
  return theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
}

export const THEMES = ['system', 'light', 'dark'] as const satisfies Theme[];

/** The colours are in ui.css, which looks at this attribute. */
export function paintTheme(theme: unknown): void {
  document.documentElement.dataset.theme = isDark(theme) ? 'dark' : 'light';
}
