/**
 * Apply the theme to the document root: the M3 colour roles (roles.ts), the
 * page's surfaces, status colours, the code highlight palette, the text
 * highlight colours and the elevation shadows, all from the preset's ramp (or the custom key's) in the
 * resolved mode. `data-theme`, `data-mode` and `data-contrast` on the root
 * let CSS follow, and `color-scheme` makes the browser's own parts (and the
 * adaptive diagram previews) match. Under `auto` the OS's light or dark is
 * followed as it changes.
 *
 * The theme last applied is kept in this browser, so the next load starts in
 * it before the server has answered.
 */

import type { Settings } from '@daedalus/shared';
import { NEUTRALS } from './fluent.ts';
import { getPreset } from './presets.ts';
import { elevationRoles, highlightRoles, inkRoles, raisedPrimary, rolesFor, statusRoles, surfaceRoles } from './roles.ts';

const STORED = 'daedalus:theme';

/** What was applied last, for the OS switching light and dark under `auto`. */
let last: Settings['theme'] | null = null;
let osScheme: MediaQueryList | null = null;

/** Under `auto`, follow the OS: one listener, which applies whatever was applied last. */
function followOsScheme(): void {
  if (osScheme) return;
  osScheme = window.matchMedia('(prefers-color-scheme: dark)');
  osScheme.addEventListener('change', () => {
    if (last?.mode === 'auto') applyTheme(last);
  });
}

/** Light or dark, as the theme resolves now (`auto` asks the OS). */
export function resolvedMode(theme: Settings['theme']): 'light' | 'dark' {
  if (theme.mode !== 'auto') return theme.mode;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement;
  last = theme;

  const preset = getPreset(theme.preset, theme.customKey ?? undefined);
  const mode = resolvedMode(theme);
  const colours = rolesFor(preset.ramp, NEUTRALS, mode, theme.highContrast);
  const surfaces = surfaceRoles(preset.ramp, mode);
  const roles: Record<string, string> = {
    ...colours,
    ...surfaces,
    '--primary-raised': raisedPrimary(preset.ramp, colours['--md-sys-color-primary'], surfaces['--menu-bg']),
    ...statusRoles(mode),
    ...highlightRoles(mode),
    ...inkRoles(mode, theme.highContrast),
    ...elevationRoles(mode),
  };
  for (const [key, value] of Object.entries(roles)) root.style.setProperty(key, value);

  root.dataset.theme = theme.preset;
  root.dataset.mode = mode;
  root.dataset.contrast = theme.highContrast ? 'high' : 'normal';
  root.style.colorScheme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', roles['--page']);

  try {
    localStorage.setItem(STORED, JSON.stringify(theme));
  } catch {
    // Storage off: the next load starts in the default theme
  }

  if (theme.mode === 'auto') followOsScheme();
}

/** The theme this browser applied last, or `fallback` (the default) when there is none or it is unreadable. */
export function storedTheme(fallback: Settings['theme']): Settings['theme'] {
  try {
    const raw = localStorage.getItem(STORED);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      const t = parsed as Partial<Settings['theme']>;
      const presets = ['communication', 'teal', 'sunset', 'berry', 'custom'];
      if (presets.includes(t.preset as string) && ['light', 'dark', 'auto'].includes(t.mode as string)) {
        return {
          preset: t.preset as Settings['theme']['preset'],
          mode: t.mode as Settings['theme']['mode'],
          highContrast: t.highContrast === true,
          customKey: typeof t.customKey === 'string' ? t.customKey : null,
        };
      }
    }
  } catch {
    // Unreadable: the default
  }
  return fallback;
}
