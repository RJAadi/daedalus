/**
 * Map Fluent ramps to M3 color roles, as the design's tokens do. High
 * contrast takes the primary further from the surface (a darker step in
 * light, a lighter one in dark) and the secondary text and outlines up to the
 * main text, so text reads at 7:1 or more and outlines at 3:1.
 */

import { SHARED_RAMPS } from './fluent.ts';
import { contrast, mixHex } from './ramp.ts';

type ColorRoles = Record<string, string>;

export function rolesFor(
  ramp: Record<number, string>,
  neutrals: Record<number, string>,
  mode: 'light' | 'dark',
  highContrast: boolean
): ColorRoles {
  const roles = baseRoles(ramp, neutrals, mode);
  if (!highContrast) return roles;
  const on = (role: string, value: string) => (roles[`--md-sys-color-${role}`] = value);
  if (mode === 'light') {
    on('primary', ramp[40]);
    on('on-primary-container', ramp[10]);
    on('on-secondary-container', ramp[10]);
    on('on-surface-variant', neutrals[14]);
    on('on-surface-3', neutrals[26]);
    on('outline', neutrals[38]);
    on('outline-variant', neutrals[68]);
    on('outline-strong', neutrals[14]);
  } else {
    on('primary', ramp[120]);
    on('on-surface-variant', '#ffffff');
    on('on-surface-3', neutrals[84]);
    on('outline', neutrals[68]);
    on('outline-variant', neutrals[40]);
    on('outline-strong', '#ffffff');
  }
  return roles;
}

function baseRoles(ramp: Record<number, string>, neutrals: Record<number, string>, mode: 'light' | 'dark'): ColorRoles {
  if (mode === 'light') {
    return {
      '--md-sys-color-primary': ramp[80],
      '--md-sys-color-on-primary': '#ffffff',
      '--md-sys-color-primary-container': ramp[150],
      '--md-sys-color-on-primary-container': ramp[30],
      '--md-sys-color-secondary-container': ramp[150],
      '--md-sys-color-on-secondary-container': ramp[30],

      '--md-sys-color-surface-lowest': neutrals[100],
      '--md-sys-color-surface': neutrals[98],
      '--md-sys-color-surface-low': neutrals[96],
      '--md-sys-color-surface-container': neutrals[94],
      '--md-sys-color-surface-high': neutrals[92],
      '--md-sys-color-surface-highest': neutrals[90],

      '--md-sys-color-on-surface': neutrals[14],
      '--md-sys-color-on-surface-variant': neutrals[26],
      '--md-sys-color-on-surface-3': neutrals[38],

      '--md-sys-color-outline': neutrals[82],
      '--md-sys-color-outline-variant': neutrals[88],
      '--md-sys-color-outline-strong': neutrals[38],

      '--md-sys-color-inverse-surface': neutrals[16],
      '--md-sys-color-inverse-on-surface': '#ffffff',
      '--md-sys-color-inverse-primary': ramp[100],

      '--md-sys-color-scrim': 'rgba(0, 0, 0, 0.4)',
    };
  } else {
    // Dark mode
    return {
      '--md-sys-color-primary': ramp[100],
      '--md-sys-color-on-primary': ramp[10],
      '--md-sys-color-primary-container': ramp[40],
      '--md-sys-color-on-primary-container': ramp[150],
      '--md-sys-color-secondary-container': ramp[40],
      '--md-sys-color-on-secondary-container': ramp[150],

      '--md-sys-color-surface-lowest': neutrals[4],
      '--md-sys-color-surface': neutrals[8],
      '--md-sys-color-surface-low': neutrals[12],
      '--md-sys-color-surface-container': neutrals[16],
      '--md-sys-color-surface-high': neutrals[20],
      '--md-sys-color-surface-highest': neutrals[24],

      '--md-sys-color-on-surface': '#ffffff',
      '--md-sys-color-on-surface-variant': neutrals[84],
      '--md-sys-color-on-surface-3': neutrals[68],

      '--md-sys-color-outline': neutrals[40],
      '--md-sys-color-outline-variant': neutrals[24],
      '--md-sys-color-outline-strong': neutrals[68],

      '--md-sys-color-inverse-surface': '#ffffff',
      '--md-sys-color-inverse-on-surface': neutrals[14],
      '--md-sys-color-inverse-primary': ramp[80],

      '--md-sys-color-scrim': 'rgba(0, 0, 0, 0.4)',
    };
  }
}

/**
 * The page's own surfaces, lighter toward the work: the frame (`--page`), the
 * translucent nav panel, the page sheet, menus, the code surface and the box
 * grip, plus the dots and rules of the page backgrounds. Light mode puts the
 * brand on the frame (step 160); dark mode seeds every surface with a trace
 * of the theme's primary (step 100) over a near-black grey.
 */
export function surfaceRoles(ramp: Record<number, string>, mode: 'light' | 'dark'): ColorRoles {
  if (mode === 'light') {
    return {
      '--page': ramp[160],
      '--nav-bg': 'rgba(255, 255, 255, 0.6)',
      '--sheet': '#ffffff',
      '--menu-bg': '#ffffff',
      '--code-bg': '#f0f0f0',
      '--grip-bg': '#ebebeb',
      '--dot': '#d1d1d1',
      '--rule': '#e6e6e6',
    };
  }
  const seed = (share: number, grey: string) => mixHex(ramp[100], share, grey);
  return {
    '--page': seed(0.05, '#121212'),
    '--nav-bg': `color-mix(in srgb, ${ramp[100]} 6%, rgba(255, 255, 255, 0.04))`,
    '--sheet': seed(0.07, '#1c1c1c'),
    '--menu-bg': seed(0.08, '#2e2e2e'),
    '--code-bg': seed(0.08, '#262626'),
    '--grip-bg': seed(0.1, '#333333'),
    '--dot': '#4d4d4d',
    '--rule': '#333333',
  };
}

const { darkOrange, red, green, marigold } = SHARED_RAMPS;

/**
 * Status from the Fluent shared ramps: conflict (warn), destructive text,
 * "Copied" (ok), and the search and find match highlight (mark), with the
 * find bar's current match a step stronger (mark-cur).
 */
export function statusRoles(mode: 'light' | 'dark'): ColorRoles {
  if (mode === 'light') {
    return {
      '--warn-bg': darkOrange.tint50,
      '--warn-fg': darkOrange.shade30,
      '--warn-ring': darkOrange.primary,
      '--danger': red.primary,
      '--danger-text': red.shade20,
      '--ok-bg': green.tint50,
      '--ok-fg': green.shade30,
      '--mark-bg': marigold.tint40,
      '--mark-fg': marigold.shade40,
      '--mark-cur-bg': marigold.primary,
      '--mark-cur-fg': marigold.shade40,
    };
  }
  return {
    '--warn-bg': darkOrange.shade30,
    '--warn-fg': darkOrange.tint50,
    '--warn-ring': darkOrange.tint20,
    '--danger': red.tint20,
    '--danger-text': red.tint40,
    '--ok-bg': green.shade30,
    '--ok-fg': green.tint40,
    '--mark-bg': marigold.shade30,
    '--mark-fg': marigold.tint60,
    '--mark-cur-bg': marigold.tint20,
    '--mark-cur-fg': marigold.shade40,
  };
}

/**
 * Text highlights in a box (the schema's five colours): each colour's own
 * ink on its own container, as the search mark is drawn, so text on any of
 * them reads at AA (7:1 or more in high contrast, where dark mode takes the
 * deeper container). `--ink-<colour>` paints the highlight, `--ink-<colour>-fg`
 * the text on it.
 */
export const INK_COLORS = ['yellow', 'lightGreen', 'lightBlue', 'pink', 'peach'] as const;

export function inkRoles(mode: 'light' | 'dark', highContrast = false): ColorRoles {
  const roles: ColorRoles = {};
  for (const key of INK_COLORS) {
    const r = SHARED_RAMPS[key];
    const [bg, fg] = mode === 'light' ? [r.tint40, r.shade40] : [highContrast ? r.shade40 : r.shade30, r.tint60];
    roles[`--ink-${key}`] = bg;
    roles[`--ink-${key}-fg`] = fg;
  }
  return roles;
}

const R = SHARED_RAMPS;

/**
 * The code highlight palette: one Fluent token per @lezer/highlight tag, each
 * at AA (4.5:1) on the code surface it sits on, in light and in every
 * preset's dark mode. Comments stay upright (no italic face is bundled).
 */
export function highlightRoles(mode: 'light' | 'dark'): ColorRoles {
  const [keyword, string, number, comment, variable, property, type, fn, operator, meta, attribute, tag] =
    mode === 'light'
      ? [R.berry.shade20, R.green.shade10, R.darkOrange.shade20, '#616161', R.cornflower.shade20, R.blue.shade20, R.teal.shade20, R.purple.primary, '#424242', R.brass.shade20, R.peach.shade30, R.red.shade20]
      : [R.berry.tint30, R.green.tint30, R.darkOrange.tint30, '#adadad', R.cornflower.tint30, R.blue.tint30, R.teal.tint30, R.lavender.tint30, '#d6d6d6', R.brass.tint30, R.peach.tint30, R.red.tint30];
  return {
    '--hl-keyword': keyword,
    '--hl-string': string,
    '--hl-number': number,
    '--hl-bool': number,
    '--hl-null': number,
    '--hl-comment': comment,
    '--hl-variable': variable,
    '--hl-property': property,
    '--hl-type': type,
    '--hl-function': fn,
    '--hl-operator': operator,
    '--hl-meta': meta,
    '--hl-attribute': attribute,
    '--hl-tag': tag,
  };
}

/** Fluent's shadow ramp as M3 elevation levels 1–5; dark mode doubles the alpha. */
export function elevationRoles(mode: 'light' | 'dark'): ColorRoles {
  const [a, b] = mode === 'light' ? [0.12, 0.14] : [0.24, 0.28];
  const level = (ambient: number, y: number, blur: number) => `0 0 ${ambient}px rgba(0,0,0,${a}), 0 ${y}px ${blur}px rgba(0,0,0,${b})`;
  return {
    '--elev-1': level(2, 1, 2),
    '--elev-2': level(2, 2, 4),
    '--elev-3': level(2, 4, 8),
    '--elev-4': level(2, 8, 16),
    '--elev-5': level(8, 14, 28),
  };
}

/**
 * Primary on the raised surfaces (menus, dialogs, popovers). In dark mode
 * the menu surface is the lightest one, and Communication's step 100 reads
 * at 4.3:1 on it; there primary moves out to the next ramp step that holds
 * AA (110, then 120), as the Fluent-only rule asks, rather than a colour
 * being invented. Light mode, and a primary that already reads, keep it.
 */
export function raisedPrimary(ramp: Record<number, string>, primary: string, menuBg: string): string {
  return [primary, ramp[110], ramp[120]].find((c) => contrast(c, menuBg) >= 4.5) ?? ramp[130];
}
