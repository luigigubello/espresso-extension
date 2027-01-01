// In the <head> of every page, before anything is drawn: the settings come later,
// and a dark page that starts white would flash. localStorage answers at once:
// it has a copy of the choice, which theme.ts keeps up to date.

import { paintTheme } from '../shared/theme.ts';

let last: string | null = null;
try {
  last = localStorage.getItem('theme');
} catch {
  // The browser can block it: as the system, until the settings are read.
}
paintTheme(last);
