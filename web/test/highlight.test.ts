import { describe, expect, it } from 'vitest';
import { tags } from '@lezer/highlight';
import { highlightStyle } from '../src/code/highlight.ts';
import { NEUTRALS } from '../src/theme/fluent.ts';
import { PRESETS } from '../src/theme/presets.ts';
import { contrast } from '../src/theme/ramp.ts';
import { rolesFor, surfaceRoles } from '../src/theme/roles.ts';

const PRESET_KEYS = ['communication', 'teal', 'sunset', 'berry'] as const;
const ramp = (key: (typeof PRESET_KEYS)[number]) => PRESETS[key]!.ramp;

/** The code surface in each mode: grey 94 in light, the four presets' seeded surfaces in dark. */
const surfaces = {
  light: PRESET_KEYS.map((k) => surfaceRoles(ramp(k), 'light')['--code-bg']),
  dark: PRESET_KEYS.map((k) => surfaceRoles(ramp(k), 'dark')['--code-bg']),
};

describe('the code highlight style', () => {
  it('every token colour meets 4.5:1 against the code surface in light and dark', () => {
    expect(new Set(surfaces.light)).toEqual(new Set(['#f0f0f0']));
    expect(surfaces.dark.map((s) => s.toLowerCase())).toEqual(['#293037', '#293132', '#352e2b', '#342d34']);
    for (const mode of ['light', 'dark'] as const) {
      const style = highlightStyle(mode);
      const colours = style.specs.map((spec) => spec.color).filter((c): c is string => typeof c === 'string');
      expect(colours.length, mode).toBeGreaterThanOrEqual(12);
      for (const colour of colours) {
        expect(colour, `${mode} ${colour}`).toMatch(/^#[0-9a-f]{6}$/i);
        for (const surface of surfaces[mode]) expect(contrast(colour, surface), `${mode} ${colour} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      // Untagged code and the line numbers: on-surface and on-surface-3, on every preset's surface
      PRESET_KEYS.forEach((k, i) => {
        const roles = rolesFor(ramp(k), NEUTRALS, mode, false);
        for (const role of ['--md-sys-color-on-surface', '--md-sys-color-on-surface-3']) {
          expect(contrast(roles[role], surfaces[mode][i]), `${mode} ${k} ${role}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  });

  it('takes one Fluent token per tag, as the design has it', () => {
    const light = highlightStyle('light');
    const dark = highlightStyle('dark');
    const colourOf = (style: typeof light, tag: (typeof light.specs)[number]['tag']) =>
      style.specs.find((s) => (Array.isArray(s.tag) ? s.tag : [s.tag]).includes(tag as never))?.color;
    expect(colourOf(light, tags.keyword)).toBe('#932b88');
    expect(colourOf(dark, tags.keyword)).toBe('#da7ed0');
    expect(colourOf(light, tags.string)).toBe('#0e700e');
    expect(colourOf(light, tags.comment)).toBe('#616161');
    expect(colourOf(dark, tags.comment)).toBe('#adadad');
    expect(colourOf(light, tags.tagName)).toBe('#9f282b');
    expect(colourOf(dark, tags.attributeName)).toBe('#ffba66');
    // Comments are upright: no italic face is bundled, and none is faked
    expect(light.specs.some((s) => s.fontStyle === 'italic')).toBe(false);
  });
});
