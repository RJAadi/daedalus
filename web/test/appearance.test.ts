import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { DEFAULT_SETTINGS, type Settings } from '@daedalus/shared';
import { contrast, mixHex } from '../src/theme/ramp.ts';
import { AA, customTheme, keyFromText } from '../src/theme/custom.ts';
import { BRAND_RAMPS, NEUTRALS } from '../src/theme/fluent.ts';
import { applyTheme, storedTheme } from '../src/theme/apply.ts';
import { highlightRoles, raisedPrimary, rolesFor, statusRoles, surfaceRoles } from '../src/theme/roles.ts';
import { followAppearance, themePreview } from '../src/theme/live.svelte.ts';
import { AppState } from '../src/lib/state.svelte.ts';
import { bootstrap } from './fixtures/tree.ts';

const theme = (over: Partial<Settings['theme']> = {}): Settings['theme'] => ({ ...DEFAULT_SETTINGS.theme, ...over });

it('custom key failing AA disables save', () => {
  // Gold: white text on it is far below 4.5:1
  const gold = customTheme('#c19c00');
  expect(contrast(gold.ramp[80], '#ffffff')).toBeLessThan(AA);
  expect(gold.checks.some((c) => !c.pass)).toBe(true);
  expect(gold.saveable).toBe(false);

  // Communication's own key passes every pair, so it can be saved
  const blue = customTheme('#0f6cbd');
  expect(blue.checks.every((c) => c.pass)).toBe(true);
  expect(blue.saveable).toBe(true);
});

describe('custom theme checks', () => {
  it('check each text pair in light and dark with the contrast ratio', () => {
    const { checks } = customTheme('#0f6cbd');
    expect(checks.map((c) => `${c.mode} ${c.label}`)).toEqual([
      'light Text on primary',
      'light Primary text',
      'light Container text',
      'dark Text on primary',
      'dark Primary text',
      'dark Container text',
    ]);
    for (const c of checks) {
      expect(c.ratio).toBeCloseTo(contrast(c.fg, c.bg), 5);
      expect(c.pass).toBe(c.ratio >= AA);
    }
    // Dark primary text is checked on the menu surface, the lightest dark one
    expect(checks[4].bg).toBe(mixHex(customTheme('#0f6cbd').ramp[100], 0.08, '#2e2e2e'));
  });

  it('reads a hex key as #rrggbb, with or without #, and refuses anything else', () => {
    expect(keyFromText('#0F6CBD')).toBe('#0f6cbd');
    expect(keyFromText(' 0f6cbd ')).toBe('#0f6cbd');
    expect(keyFromText('#abc')).toBe('#aabbcc');
    expect(keyFromText('blue')).toBeNull();
    expect(keyFromText('#12345')).toBeNull();
  });
});

describe('the page surfaces, status and code colours, as the design has them', () => {
  const comm = BRAND_RAMPS.communication;

  it('light: brand-washed frame, translucent nav panel, white sheet, grey 94 code', () => {
    expect(surfaceRoles(comm, 'light')).toEqual({
      '--page': '#ebf3fc',
      '--nav-bg': 'rgba(255, 255, 255, 0.6)',
      '--sheet': '#ffffff',
      '--menu-bg': '#ffffff',
      '--code-bg': '#f0f0f0',
      '--grip-bg': '#ebebeb',
      '--dot': '#d1d1d1',
      '--rule': '#e6e6e6',
    });
    // The other presets' frames: their container mixed 62% with white
    expect(surfaceRoles(BRAND_RAMPS.teal, 'light')['--page']).toBe(mixHex('#c7ebec', 0.62, '#ffffff'));
  });

  it('dark: every surface seeded with the primary; the code surface per preset', () => {
    const dark = surfaceRoles(comm, 'dark');
    expect(dark['--page']).toBe(mixHex('#479ef5', 0.05, '#121212'));
    expect(dark['--sheet']).toBe(mixHex('#479ef5', 0.07, '#1c1c1c'));
    expect(dark['--menu-bg']).toBe(mixHex('#479ef5', 0.08, '#2e2e2e'));
    expect(dark['--grip-bg']).toBe(mixHex('#479ef5', 0.1, '#333333'));
    expect([dark['--dot'], dark['--rule']]).toEqual(['#4d4d4d', '#333333']);
    const code = Object.fromEntries(Object.entries(BRAND_RAMPS).map(([name, ramp]) => [name, surfaceRoles(ramp, 'dark')['--code-bg']]));
    expect(code).toEqual({ communication: '#293037', teal: '#293132', sunset: '#352e2b', berry: '#342d34' });
  });

  it('status colours come from the Fluent shared ramps', () => {
    expect(statusRoles('light')).toEqual({
      '--warn-bg': '#f9dcd1', '--warn-fg': '#7a2101', '--warn-ring': '#da3b01', '--danger': '#d13438', '--danger-text': '#9f282b',
      '--ok-bg': '#c9eac9', '--ok-fg': '#094509', '--mark-bg': '#f9e2ae', '--mark-fg': '#463100',
      '--mark-cur-bg': '#eaa300', '--mark-cur-fg': '#463100',
    });
    expect(statusRoles('dark')).toEqual({
      '--warn-bg': '#7a2101', '--warn-fg': '#f9dcd1', '--warn-ring': '#e36537', '--danger': '#dc5e62', '--danger-text': '#f1bbbc',
      '--ok-bg': '#094509', '--ok-fg': '#9fd89f', '--mark-bg': '#835b00', '--mark-fg': '#fefbf4',
      '--mark-cur-bg': '#efb839', '--mark-cur-fg': '#463100',
    });
  });

  it('a match, and the current find match, read at AA in both modes', () => {
    for (const mode of ['light', 'dark'] as const) {
      const r = statusRoles(mode);
      expect(contrast(r['--mark-fg'], r['--mark-bg']), mode).toBeGreaterThanOrEqual(4.5);
      expect(contrast(r['--mark-cur-fg'], r['--mark-cur-bg']), mode).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('a code snippet in search reads at AA on the code surface of every preset, its marked match too', () => {
    for (const [name, ramp] of Object.entries(BRAND_RAMPS)) {
      for (const mode of ['light', 'dark'] as const) {
        const surface = surfaceRoles(ramp, mode)['--code-bg'];
        const text = rolesFor(ramp, NEUTRALS, mode, false)['--md-sys-color-on-surface'];
        const mark = statusRoles(mode);
        expect(contrast(text, surface), `${name} ${mode} snippet`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(mark['--mark-fg'], mark['--mark-bg']), `${name} ${mode} match`).toBeGreaterThanOrEqual(4.5);
        // A match's text still reads where its highlight ends (a glyph past the background's edge)
        expect(contrast(mark['--mark-fg'], surface), `${name} ${mode} match on the surface`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('the highlight palette is the design’s, and every token reads at AA on the code surface of every preset', () => {
    expect(highlightRoles('light')).toMatchObject({
      '--hl-keyword': '#932b88', '--hl-string': '#0e700e', '--hl-number': '#a62d01', '--hl-comment': '#616161', '--hl-variable': '#3c51b4',
      '--hl-property': '#005ba1', '--hl-type': '#026467', '--hl-function': '#5c2e91', '--hl-operator': '#424242', '--hl-meta': '#745408',
      '--hl-attribute': '#8f4e00', '--hl-tag': '#9f282b',
    });
    expect(highlightRoles('dark')).toMatchObject({
      '--hl-keyword': '#da7ed0', '--hl-string': '#54b054', '--hl-number': '#e9835e', '--hl-comment': '#adadad', '--hl-variable': '#93a4f4',
      '--hl-property': '#5caae5', '--hl-type': '#4cb4b7', '--hl-function': '#a79cf1', '--hl-operator': '#d6d6d6', '--hl-meta': '#c1a256',
      '--hl-attribute': '#ffba66', '--hl-tag': '#e37d80',
    });
    for (const [name, ramp] of Object.entries(BRAND_RAMPS)) {
      for (const mode of ['light', 'dark'] as const) {
        const surface = surfaceRoles(ramp, mode)['--code-bg'];
        for (const [token, value] of Object.entries(highlightRoles(mode))) {
          expect(contrast(value, surface), `${name} ${mode} ${token}`).toBeGreaterThanOrEqual(4.5);
        }
        const text = rolesFor(ramp, NEUTRALS, mode, false)['--md-sys-color-on-surface'];
        expect(contrast(text, surface), `${name} ${mode} code text`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('primary text reads at AA on every surface it sits on, in every preset; on menus and dialogs it steps out where it has to', () => {
    for (const [name, ramp] of Object.entries(BRAND_RAMPS)) {
      for (const mode of ['light', 'dark'] as const) {
        for (const high of [false, true]) {
          const primary = rolesFor(ramp, NEUTRALS, mode, high)['--md-sys-color-primary'];
          const s = surfaceRoles(ramp, mode);
          for (const surface of ['--page', '--sheet', '--code-bg'] as const) {
            expect(contrast(primary, s[surface]), `${name} ${mode} primary on ${surface}`).toBeGreaterThanOrEqual(4.5);
          }
          const raised = raisedPrimary(ramp, primary, s['--menu-bg']);
          expect(contrast(raised, s['--menu-bg']), `${name} ${mode} primary on menus`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    // Communication's dark primary is 4.3:1 on the menu surface: there it is step 110
    const comm = BRAND_RAMPS.communication;
    expect(raisedPrimary(comm, comm[100], surfaceRoles(comm, 'dark')['--menu-bg'])).toBe(comm[110]);
    expect(raisedPrimary(comm, comm[80], '#ffffff')).toBe(comm[80]);
  });
});

describe('the page follows the appearance settings', () => {
  const root = document.documentElement;
  const css = (name: string) => root.style.getPropertyValue(name);
  let osDark = false;

  beforeEach(() => {
    osDark = false;
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('dark') && osDark, media: query, addEventListener() {}, removeEventListener() {} }));
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    themePreview.theme = null;
  });

  it('a settings event from another tab re-applies the theme, mode and contrast at once', () => {
    const app = new AppState();
    app.load(bootstrap());
    const stop = followAppearance(app);
    flushSync();
    expect([root.dataset.theme, root.dataset.mode, root.dataset.contrast]).toEqual(['communication', 'light', 'normal']);
    expect(css('--md-sys-color-primary')).toBe(BRAND_RAMPS.communication[80]);
    expect(css('--page')).toBe('#ebf3fc');
    expect(root.style.colorScheme).toBe('light');

    const next = (t: Partial<Settings['theme']>) => app.applyEvent({ type: 'settings', data: { ...structuredClone(DEFAULT_SETTINGS), theme: theme(t) } });

    next({ preset: 'berry', mode: 'dark' });
    flushSync();
    expect([root.dataset.theme, root.dataset.mode, root.style.colorScheme]).toEqual(['berry', 'dark', 'dark']);
    expect(css('--md-sys-color-primary')).toBe(BRAND_RAMPS.berry[100]);
    expect(css('--code-bg')).toBe('#342d34');
    expect(css('--hl-keyword')).toBe('#da7ed0');

    next({ preset: 'custom', customKey: '#0f6cbd', mode: 'light' });
    flushSync();
    expect(root.dataset.theme).toBe('custom');
    expect(css('--md-sys-color-primary')).toBe('#0f6cbd');

    next({ highContrast: true });
    flushSync();
    expect(root.dataset.contrast).toBe('high');
    stop();
  });

  it('auto follows the OS', () => {
    osDark = true;
    applyTheme(theme({ mode: 'auto' }));
    expect(root.dataset.mode).toBe('dark');
    osDark = false;
    applyTheme(theme({ mode: 'auto' }));
    expect(root.dataset.mode).toBe('light');
  });

  it('keeps the theme last applied for the next load, and ignores a stored value of the wrong shape', () => {
    applyTheme(theme({ preset: 'teal', mode: 'dark' }));
    expect(storedTheme(DEFAULT_SETTINGS.theme)).toEqual(theme({ preset: 'teal', mode: 'dark' }));
    localStorage.setItem('daedalus:theme', '{"preset":"neon","mode":"dark"}');
    expect(storedTheme(DEFAULT_SETTINGS.theme)).toEqual(DEFAULT_SETTINGS.theme);
    localStorage.setItem('daedalus:theme', 'not json');
    expect(storedTheme(DEFAULT_SETTINGS.theme)).toEqual(DEFAULT_SETTINGS.theme);
  });

  it('shows the Appearance preview over the saved theme, and the saved theme again once it goes', () => {
    const app = new AppState();
    app.load(bootstrap());
    const stop = followAppearance(app);
    flushSync();
    themePreview.theme = { ...app.settings.theme, preset: 'custom', customKey: '#037679' };
    flushSync();
    expect(css('--md-sys-color-primary')).toBe('#037679');
    themePreview.theme = null;
    flushSync();
    expect(css('--md-sys-color-primary')).toBe(BRAND_RAMPS.communication[80]);
    stop();
  });
});
