import { describe, it, expect } from 'vitest';
import { FLUENT_COLOR_KEYS, type FluentColorKey } from '@daedalus/shared';
import { swatchTones, swatchCss, toneOf } from '../src/theme/swatches.ts';
import { colourName, SHARED_RAMPS } from '../src/theme/fluent.ts';
import { contrast, hexToOklch } from '../src/theme/ramp.ts';

const HEX = /^#[0-9a-f]{6}$/;

describe('notebook and section tonal sets', () => {
  it('all 49 Fluent shared colours produce a full set, in light and in dark', () => {
    expect(FLUENT_COLOR_KEYS).toHaveLength(49);
    for (const key of FLUENT_COLOR_KEYS) {
      for (const mode of ['light', 'dark'] as const) {
        const set = swatchTones(key, mode);
        for (const value of Object.values(set)) expect(value, `${key} ${mode}`).toMatch(HEX);
      }
    }
  });

  it('the thirteen sets of the approved design come out as it has them, light and dark', () => {
    // marker, letter on marker, container, chip, ink
    const design: Record<string, [string, string, string, string, string][]> = {
      teal: [['#038387', '#ffffff', '#c7ebec', '#f0fafa', '#02494c'], ['#038387', '#ffffff', '#012728', '#02494c', '#9bd9db']],
      lavender: [['#7160e8', '#ffffff', '#e7e4fb', '#f9f8fe', '#3f3682'], ['#7160e8', '#ffffff', '#221d46', '#3f3682', '#d2ccf8']],
      magenta: [['#bf0077', '#ffffff', '#f5cee6', '#fcf2f9', '#6b0043'], ['#bf0077', '#ffffff', '#390024', '#6b0043', '#eca5d1']],
      lightGreen: [['#13a10e', '#031a02', '#cef0cd', '#f2fbf2', '#0b5a08'], ['#13a10e', '#031a02', '#063004', '#0b5a08', '#a7e3a5']],
      berry: [['#c239b3', '#ffffff', '#f5daf2', '#fdf5fc', '#6d2064'], ['#c239b3', '#ffffff', '#3a1136', '#6d2064', '#edbbe7']],
      lightTeal: [['#00b7c3', '#001d1f', '#cef3f5', '#f2fcfd', '#00666d'], ['#00b7c3', '#001d1f', '#00373a', '#00666d', '#a6e9ed']],
      brown: [['#8e562e', '#ffffff', '#edded3', '#faf7f4', '#50301a'], ['#a97652', '#170e07', '#2b1a0e', '#50301a', '#ddc3b0']],
      forest: [['#498205', '#ffffff', '#dbebc7', '#f6faf0', '#294903'], ['#599116', '#0c1501', '#162702', '#294903', '#bdd99b']],
      cyan: [['#0099bc', '#00181e', '#cdedf4', '#f2fafc', '#005669'], ['#0099bc', '#00181e', '#002e38', '#005669', '#a4deeb']],
      grape: [['#881798', '#ffffff', '#eaceef', '#faf2fb', '#4c0d55'], ['#a33fb1', '#ffffff', '#29072e', '#4c0d55', '#d9a7e0']],
      green: [['#107c10', '#ffffff', '#c9eac9', '#f1faf1', '#094509'], ['#359b35', '#031403', '#052505', '#094509', '#9fd89f']],
      cornflower: [['#4f6bed', '#ffffff', '#e1e6fc', '#f7f9fe', '#2c3c85'], ['#4f6bed', '#ffffff', '#182047', '#2c3c85', '#c8d1fa']],
      gold: [['#c19c00', '#1f1900', '#f5eece', '#fdfbf2', '#6c5700'], ['#c19c00', '#1f1900', '#3a2f00', '#6c5700', '#ecdfa5']],
    };
    for (const [key, sets] of Object.entries(design)) {
      ['light', 'dark'].forEach((mode, i) => {
        const [tn, tnOn, tnC, tnCc, tnInk] = sets[i];
        expect(swatchTones(key as FluentColorKey, mode as 'light' | 'dark'), `${key} ${mode}`).toEqual({ tn, tnOn, tnC, tnCc, tnInk });
        // The letter on the marker is text: AA
        expect(contrast(tnOn, tn), `${key} ${mode} letter`).toBeGreaterThanOrEqual(4.5);
      });
    }
    // Slipstream's lifted purple and the seed's blue keep their sets
    expect(swatchTones('purple', 'dark')).toEqual({ tn: '#7c52ab', tnOn: '#ffffff', tnC: '#1c0e2b', tnCc: '#341a51', tnInk: '#c6b1de' });
    expect(swatchTones('blue', 'light')).toMatchObject({ tn: '#0078d4', tnOn: '#ffffff', tnC: '#d0e7f8' });
  });

  it('a colour the design had no set for follows the same mapping from its own ramp', () => {
    const r = SHARED_RAMPS.pumpkin;
    expect(swatchTones('pumpkin', 'light')).toEqual({ tn: r.primary, tnOn: '#ffffff', tnC: r.tint50, tnCc: r.tint60, tnInk: r.shade30 });
    expect(swatchTones('pumpkin', 'dark')).toEqual({ tn: r.primary, tnOn: '#ffffff', tnC: r.shade40, tnCc: r.shade30, tnInk: r.tint40 });
    // White fails on a light marker, so its letter takes the ramp's darkest step
    expect(swatchTones('yellow', 'light').tnOn).toBe(SHARED_RAMPS.yellow.shade50);
    // A very dark marker is lifted in dark mode until it reads against the sheet
    expect(swatchTones('navy', 'dark').tn).toBe(SHARED_RAMPS.navy.tint30);
  });

  it('a derived light marker stands out from its own container', () => {
    const approved = new Set(['teal', 'lavender', 'magenta', 'lightGreen', 'berry', 'lightTeal', 'brown', 'forest', 'cyan', 'grape', 'green', 'cornflower', 'gold', 'blue', 'purple']);
    for (const key of FLUENT_COLOR_KEYS.filter((k) => !approved.has(k))) {
      const light = swatchTones(key, 'light');
      expect(contrast(light.tn, light.tnC), `${key} light marker on container`).toBeGreaterThanOrEqual(1.5);
    }
    // Yellow's marker steps down a shade
    expect(swatchTones('yellow', 'light').tn).toBe(SHARED_RAMPS.yellow.shade10);
  });

  it('every dark container is its own shade40, as the approved design has them, with shade30 as its chip', () => {
    for (const key of FLUENT_COLOR_KEYS) {
      const dark = swatchTones(key, 'dark');
      const r = SHARED_RAMPS[key];
      // Dark green takes the step above: its shade40 sits on the approved green's
      const [c, cc] = key === 'darkGreen' ? [r.shade30, r.shade20] : [r.shade40, r.shade30];
      expect(dark.tnC, `${key} container`).toBe(c);
      if (key !== 'navy') expect(dark.tnCc, `${key} chip`).toBe(cc);
    }
  });

  describe('the colours stay apart', () => {
    // A just-noticeable difference in OKLab, as CSS Color 4 uses
    const JND = 0.02;
    const lab = (hex: string) => {
      const [L, C, H] = hexToOklch(hex);
      const h = (H * Math.PI) / 180;
      return [L, C * Math.cos(h), C * Math.sin(h)];
    };
    const dE = (a: string, b: string) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
    const pairs = FLUENT_COLOR_KEYS.flatMap((a, i) => FLUENT_COLOR_KEYS.slice(i + 1).map((b) => [a, b] as const));

    it('in light, every container and chip is Fluent\'s own tint50 and tint60, so no two sit closer than Fluent has them', () => {
      for (const key of FLUENT_COLOR_KEYS) {
        expect(swatchTones(key, 'light')).toMatchObject({ tnC: SHARED_RAMPS[key].tint50, tnCc: SHARED_RAMPS[key].tint60 });
      }
    });

    it('in dark, every pair of containers and of chips is at least a JND apart, but for Fluent\'s own neighbours', () => {
      // Pairs Fluent itself has within a JND at these steps; their markers tell them apart. A new pair needs a reason here
      const neighbours: Record<'tnC' | 'tnCc', string[]> = {
        tnC: ['darkOrange/pumpkin', 'darkTeal/steel', 'cornflower/lavender', 'berry/lilac', 'beige/platinum', 'anchor/charcoal'],
        tnCc: ['beige/platinum', 'anchor/charcoal'],
      };
      for (const token of ['tnC', 'tnCc'] as const) {
        const close = pairs
          .filter(([a, b]) => dE(swatchTones(a, 'dark')[token], swatchTones(b, 'dark')[token]) < JND)
          .map(([a, b]) => `${a}/${b}`);
        expect(close, token).toEqual(neighbours[token]);
      }
    });

    it('keeps Fluent\'s darker colours a JND off their lighter neighbours', () => {
      for (const [a, b] of [['darkTeal', 'lightTeal'], ['plum', 'hotPink'], ['anchor', 'platinum'], ['navy', 'cornflower'], ['darkBlue', 'blue'], ['darkRed', 'red'], ['darkGreen', 'green']] as const) {
        expect(dE(swatchTones(a, 'dark').tnC, swatchTones(b, 'dark').tnC), `${a} / ${b}`).toBeGreaterThanOrEqual(JND);
      }
    });
  });

  it('dark navy is the deep one of the blues: its own shade40, darker than blue and cornflower, with a chip no brighter than blue\'s', () => {
    const navy = swatchTones('navy', 'dark');
    const blue = swatchTones('blue', 'dark');
    const cornflower = swatchTones('cornflower', 'dark');
    const L = (hex: string) => hexToOklch(hex)[0];
    expect(navy.tnC).toBe(SHARED_RAMPS.navy.shade40);
    expect(L(navy.tnC)).toBeLessThan(L(blue.tnC) - 0.05);
    expect(L(navy.tnC)).toBeLessThan(L(cornflower.tnC) - 0.05);
    // Its chip is shade30 held at the approved blue chip's lightness and chroma (OKLCH, to the 8-bit rounding), in navy's hue
    const [cL, cC, cH] = hexToOklch(navy.tnCc);
    const [bL, bC] = hexToOklch(blue.tnCc);
    expect(cL).toBeLessThanOrEqual(bL + 0.002);
    expect(cC).toBeLessThanOrEqual(bC + 0.002);
    expect(Math.abs(cH - hexToOklch(SHARED_RAMPS.navy.shade30)[2])).toBeLessThan(3);
    // Ink reads at AA on both; cornflower and the marker are as they were
    expect(contrast(navy.tnInk, navy.tnC)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(navy.tnInk, navy.tnCc)).toBeGreaterThanOrEqual(4.5);
    expect(cornflower).toEqual({ tn: '#4f6bed', tnOn: '#ffffff', tnC: '#182047', tnCc: '#2c3c85', tnInk: '#c8d1fa' });
    expect(navy.tn).toBe(SHARED_RAMPS.navy.tint30);
  });

  it('text on every container and chip meets AA, and the marker letter at least 3:1, in both modes', () => {
    for (const key of FLUENT_COLOR_KEYS) {
      for (const mode of ['light', 'dark'] as const) {
        const { tn, tnOn, tnC, tnCc, tnInk } = swatchTones(key, mode);
        const text = mode === 'light' ? '#242424' : '#ffffff';
        expect(contrast(tnInk, tnC), `${key} ${mode} ink on container`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tnInk, tnCc), `${key} ${mode} ink on chip`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, tnC), `${key} ${mode} title on container`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tnOn, tn), `${key} ${mode} letter on marker`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('the stylesheet has a light and a dark rule for every colour, and the neutral fallback', () => {
    const css = swatchCss();
    for (const key of FLUENT_COLOR_KEYS) {
      expect(css).toContain(`[data-tone='${key}'] {`);
      expect(css).toContain(`:root[data-mode='dark'] [data-tone='${key}'] {`);
    }
    expect(css).toContain(`[data-tone='neutral'] {`);
    expect(css).toContain(`--tn-ink: ${SHARED_RAMPS.pumpkin.shade30};`);
  });

  it('every colour key paints as itself; one this build doesn\'t know paints neutral', () => {
    for (const color of FLUENT_COLOR_KEYS) expect(toneOf(color)).toBe(color);
    expect(toneOf('ultraviolet')).toBe('neutral');
  });

  it('names each colour in words', () => {
    expect(colourName('hotPink')).toBe('Hot pink');
    expect(colourName('darkRed')).toBe('Dark red');
    expect(colourName('teal')).toBe('Teal');
    expect(new Set(FLUENT_COLOR_KEYS.map(colourName)).size).toBe(49);
  });
});
