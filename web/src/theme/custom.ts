/**
 * A custom theme (Settings → Appearance → Custom): any key colour becomes a
 * 16-step ramp (ramp.ts), and the text the theme puts on its own colours is
 * checked in light and dark: text on the primary colour, primary text (text
 * buttons, links, the open page) on the page's surfaces, and text on the primary
 * container. It can be saved only while every pair meets WCAG AA (4.5:1), so
 * a saved theme never has text that is hard to read.
 */

import { NEUTRALS } from './fluent.ts';
import { contrast, rampFromKey } from './ramp.ts';
import { rolesFor, surfaceRoles } from './roles.ts';

/** WCAG AA for body text. */
export const AA = 4.5;

export interface ContrastCheck {
  mode: 'light' | 'dark';
  label: string;
  fg: string;
  bg: string;
  ratio: number;
  pass: boolean;
}

export interface CustomTheme {
  key: string;
  ramp: Record<number, string>;
  checks: ContrastCheck[];
  /** Every check passes. */
  saveable: boolean;
}

/** A key typed as `#rrggbb`, `rrggbb` or `#rgb`, lower-cased; null when it isn't a hex colour. */
export function keyFromText(text: string): string | null {
  const hex = text.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join('')}`;
  return null;
}

/**
 * The surface primary text is hardest to read on: the sheet in light (white,
 * as are menus), in dark the menu surface, the lightest of the seeded ones.
 */
function primaryTextBg(ramp: Record<number, string>, mode: 'light' | 'dark'): string {
  const surfaces = surfaceRoles(ramp, mode);
  return mode === 'light' ? surfaces['--sheet'] : surfaces['--menu-bg'];
}

export function customTheme(key: string): CustomTheme {
  const ramp = rampFromKey(key);
  const checks: ContrastCheck[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const roles = rolesFor(ramp, NEUTRALS, mode, false);
    const pairs: [string, string, string][] = [
      ['Text on primary', roles['--md-sys-color-on-primary'], roles['--md-sys-color-primary']],
      ['Primary text', roles['--md-sys-color-primary'], primaryTextBg(ramp, mode)],
      ['Container text', roles['--md-sys-color-on-primary-container'], roles['--md-sys-color-primary-container']],
    ];
    for (const [label, fg, bg] of pairs) {
      const ratio = contrast(fg, bg);
      checks.push({ mode, label, fg, bg, ratio, pass: ratio >= AA });
    }
  }
  return { key, ramp, checks, saveable: checks.every((c) => c.pass) };
}
