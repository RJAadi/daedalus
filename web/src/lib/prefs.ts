/**
 * This browser's own preferences (localStorage): the navigation's column
 * widths and mode, and the page last opened in each section.
 */

import type { Id } from '@daedalus/shared';

export type NavMode = 'full' | 'rail' | 'hidden';

export interface NavWidths {
  notebooks: number;
  sections: number;
  pages: number;
}

export interface Prefs {
  /** The columns' widths once resized; these are the defaults. */
  navWidths: NavWidths;
  /** Notebooks as a drawer (full) or a rail, or all navigation hidden. */
  navMode: NavMode;
  /** The page last opened in each section, by section id. */
  lastPageBySection: Record<Id, Id>;
}

const KEY = 'daedalus:prefs';

export const NAV_WIDTHS: NavWidths = { notebooks: 192, sections: 176, pages: 216 };

const DEFAULTS: Prefs = {
  navWidths: NAV_WIDTHS,
  navMode: 'full',
  lastPageBySection: {},
};

const NAV_MODES: NavMode[] = ['full', 'rail', 'hidden'];

/** The stored preferences over the defaults; a value of the wrong shape is the default. */
export function getPrefs(): Prefs {
  let stored: Partial<Prefs> = {};
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') stored = parsed as Partial<Prefs>;
  } catch {
    // Unreadable or not JSON: the defaults
  }
  const widths = stored.navWidths && typeof stored.navWidths === 'object' ? stored.navWidths : {};
  const width = (key: keyof NavWidths) => {
    const value = (widths as Partial<NavWidths>)[key];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : NAV_WIDTHS[key];
  };
  return {
    navWidths: { notebooks: width('notebooks'), sections: width('sections'), pages: width('pages') },
    navMode: NAV_MODES.includes(stored.navMode as NavMode) ? (stored.navMode as NavMode) : DEFAULTS.navMode,
    lastPageBySection:
      stored.lastPageBySection && typeof stored.lastPageBySection === 'object' ? { ...stored.lastPageBySection } : {},
  };
}

export function setPrefs(prefs: Partial<Prefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...getPrefs(), ...prefs }));
  } catch {
    // Storage full or off: the preference lasts until the tab closes
  }
}
