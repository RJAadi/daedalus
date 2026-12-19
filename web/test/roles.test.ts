import { describe, it, expect } from 'vitest';
import { INK_COLORS, inkRoles, rolesFor } from '../src/theme/roles.ts';
import { BRAND_RAMPS, NEUTRALS } from '../src/theme/fluent.ts';
import { contrast, mixHex } from '../src/theme/ramp.ts';

describe('roles.test.ts', () => {
  it('communication light primary = #0F6CBD', () => {
    // Communication preset uses brand ramp with key #0f6cbd
    const brandRamp = {
      10: '#061724',
      20: '#082338',
      30: '#0a2e4a',
      40: '#0c3b5e',
      50: '#0e4775',
      60: '#0f548c',
      70: '#115ea3',
      80: '#0f6cbd',
      90: '#2886de',
      100: '#479ef5',
      110: '#62abf5',
      120: '#77b7f7',
      130: '#96c6fa',
      140: '#b4d6fa',
      150: '#cfe4fa',
      160: '#ebf3fc',
    };

    const neutrals = {
      4: '#0a0a0a',
      8: '#141414',
      12: '#1f1f1f',
      14: '#242424',
      16: '#292929',
      20: '#333333',
      24: '#3d3d3d',
      26: '#424242',
      38: '#616161',
      40: '#666666',
      68: '#adadad',
      82: '#d1d1d1',
      84: '#d6d6d6',
      88: '#e0e0e0',
      90: '#e6e6e6',
      92: '#ebebeb',
      94: '#f0f0f0',
      96: '#f5f5f5',
      98: '#fafafa',
      100: '#ffffff',
    };

    const roles = rolesFor(brandRamp, neutrals, 'light', false);
    expect(roles['--md-sys-color-primary']).toBe('#0f6cbd');
  });

  it('high contrast takes every text role to 7:1 on the surface and outlines to 3:1, in light and dark', () => {
    for (const [name, ramp] of Object.entries(BRAND_RAMPS)) {
      for (const mode of ['light', 'dark'] as const) {
        const normal = rolesFor(ramp, NEUTRALS, mode, false);
        const high = rolesFor(ramp, NEUTRALS, mode, true);
        const surface = high['--md-sys-color-surface'];
        for (const role of ['on-surface', 'on-surface-variant', 'on-surface-3', 'primary']) {
          const ratio = contrast(high[`--md-sys-color-${role}`], surface);
          expect(ratio, `${name} ${mode} ${role}`).toBeGreaterThanOrEqual(7);
          expect(ratio).toBeGreaterThanOrEqual(contrast(normal[`--md-sys-color-${role}`], surface));
        }
        expect(contrast(high['--md-sys-color-on-primary'], high['--md-sys-color-primary']), `${name} ${mode} on-primary`).toBeGreaterThanOrEqual(7);
        expect(contrast(high['--md-sys-color-outline'], surface), `${name} ${mode} outline`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('Teal, Sunset and Berry put the reference’s Fluent tokens on the roles they override, at AA', () => {
    // [light primary, container, on-container, inverse] · [dark primary, on-primary, container, on-container]
    const reference = {
      teal: [['#037679', '#c7ebec', '#012728', '#4cb4b7'], ['#4cb4b7', '#012728', '#02494c', '#c7ebec']],
      sunset: [['#b6480e', '#f7dfd2', '#3d1805', '#df8e64'], ['#df8e64', '#3d1805', '#712d09', '#f7dfd2']],
      berry: [['#af33a1', '#f5daf2', '#3a1136', '#da7ed0'], ['#da7ed0', '#3a1136', '#6d2064', '#f5daf2']],
    } as const;
    for (const [name, [light, dark]] of Object.entries(reference)) {
      const ramp = BRAND_RAMPS[name as keyof typeof reference];
      const l = rolesFor(ramp, NEUTRALS, 'light', false);
      const d = rolesFor(ramp, NEUTRALS, 'dark', false);
      const pick = (r: Record<string, string>, roles: string[]) => roles.map((role) => r[`--md-sys-color-${role}`]);
      expect(pick(l, ['primary', 'primary-container', 'on-primary-container', 'inverse-primary']), `${name} light`).toEqual(light);
      expect(pick(d, ['primary', 'on-primary', 'primary-container', 'on-primary-container']), `${name} dark`).toEqual(dark);
      for (const r of [l, d]) {
        expect(contrast(r['--md-sys-color-on-primary'], r['--md-sys-color-primary']), name).toBeGreaterThanOrEqual(4.5);
        expect(contrast(r['--md-sys-color-on-primary-container'], r['--md-sys-color-primary-container']), name).toBeGreaterThanOrEqual(4.5);
      }
      // The light page sits between tint50 and tint60, as color-mix(container 62%, white)
      expect(ramp[160], `${name} page`).toBe(mixHex(light[1], 0.62, '#ffffff'));
    }
  });

  it('text highlights: each colour\'s text reads at AA on it in light and dark, and at 7:1 in high contrast', () => {
    for (const mode of ['light', 'dark'] as const) {
      for (const high of [false, true]) {
        const roles = inkRoles(mode, high);
        for (const key of INK_COLORS) {
          const ratio = contrast(roles[`--ink-${key}`], roles[`--ink-${key}-fg`]);
          expect(ratio, `${mode} ${high ? 'high ' : ''}${key}`).toBeGreaterThanOrEqual(high ? 7 : 4.5);
        }
      }
    }
  });
});

describe('the scrim', () => {
  it('is black at 40% in both modes', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(rolesFor(BRAND_RAMPS.communication, NEUTRALS, mode, false)['--md-sys-color-scrim'], mode).toBe('rgba(0, 0, 0, 0.4)');
    }
  });
});
