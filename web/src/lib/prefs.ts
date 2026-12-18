/**
 * This browser's own preferences (localStorage): the navigation's column
 * widths and mode (and the mode it comes back in once hidden), the pages whose
 * subpages are folded away, and the page last opened in each section.
 */

import type { Id } from '@daedalus/shared';

export type NavMode = 'full' | 'rail' | 'hidden';
/** A mode the navigation shows in. */
export type ShownNavMode = Exclude<NavMode, 'hidden'>;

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
  /** The mode it was in before it was hidden, to show it again as it was (a reload while hidden too). */
  navBefore: ShownNavMode;
  /** Pages whose subpages are folded away in the pages list. */
  collapsedPages: Id[];
  /** The page last opened in each section, by section id. */
  lastPageBySection: Record<Id, Id>;
}

const KEY = 'daedalus:prefs';

export const NAV_WIDTHS: NavWidths = { notebooks: 192, sections: 176, pages: 216 };

/** How narrow and how wide each column can be made. */
export const NAV_LIMITS: Record<keyof NavWidths, [min: number, max: number]> = {
  notebooks: [160, 320],
  sections: [144, 360],
  pages: [176, 480],
};

const DEFAULTS: Prefs = {
  navWidths: NAV_WIDTHS,
  navMode: 'full',
  navBefore: 'full',
  collapsedPages: [],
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
    if (typeof value !== 'number' || !Number.isFinite(value)) return NAV_WIDTHS[key];
    const [min, max] = NAV_LIMITS[key];
    return Math.round(Math.min(max, Math.max(min, value)));
  };
  return {
    navWidths: { notebooks: width('notebooks'), sections: width('sections'), pages: width('pages') },
    navMode: NAV_MODES.includes(stored.navMode as NavMode) ? (stored.navMode as NavMode) : DEFAULTS.navMode,
    navBefore: stored.navBefore === 'rail' ? 'rail' : 'full',
    collapsedPages: Array.isArray(stored.collapsedPages) ? stored.collapsedPages.filter((id) => typeof id === 'string') : [],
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
