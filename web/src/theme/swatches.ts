/**
 * Notebook and section colours: each Fluent 2 shared colour as the five
 * tokens the navigation paints a notebook or section with (the design's
 * secondary colours), on any element with `data-tone='<key>'`.
 *
 * - `--tn` the marker (the notebook's disc, the section's dot): the colour's
 *   primary (a derived one within 1.5:1 of its container, yellow, takes
 *   shade10). In dark mode a marker too dark to hold on dark grey moves up its
 *   tints (brown, forest, grape and green as the approved design lifted them,
 *   blue and purple as Slipstream's did; any other colour to the first of
 *   primary … tint30 that reaches 3:1 on the dark sheet).
 * - `--tn-on` the initial on the marker: white, or the ramp's shade50 where
 *   white is under AA (4.5:1) — the marker is never text, its letter is.
 * - `--tn-c` the current section's container: tint50, dark shade40. Fluent's
 *   darker colours (dark teal, dark blue, navy, plum …) keep their own deep
 *   shade40; dark green, whose shade40 sits on green's, takes the step above.
 * - `--tn-cc` a lighter chip: tint60, dark the step above the container
 *   (navy's held no more colourful than blue's).
 * - `--tn-ink` text on the container or chip: shade30, dark tint40, one step
 *   further out where that is under AA.
 *
 * The sets are built from the ramps in fluent.ts and installed as one
 * stylesheet, so every one of the 49 colours renders as itself.
 */

import { FLUENT_COLOR_KEYS, type FluentColorKey } from '@daedalus/shared';
import { SHARED_RAMPS, type SharedStep } from './fluent.ts';
import { contrast, hexToOklch, oklchToHex } from './ramp.ts';

export interface SwatchTones {
  tn: string;
  tnOn: string;
  tnC: string;
  tnCc: string;
  tnInk: string;
}

const WHITE = '#ffffff';
/** The dark sheet a marker sits beside, before its trace of the theme primary. */
const DARK_SHEET = '#1c1c1c';
const AA = 4.5;
const GRAPHIC = 3;

/** The sets the approved designs define, with the dark markers they lifted by eye. */
const APPROVED_DARK_MARKER: Partial<Record<FluentColorKey, SharedStep>> = {
  teal: 'primary',
  lavender: 'primary',
  magenta: 'primary',
  lightGreen: 'primary',
  berry: 'primary',
  lightTeal: 'primary',
  brown: 'tint20',
  forest: 'tint10',
  cyan: 'primary',
  grape: 'tint20',
  green: 'tint20',
  cornflower: 'primary',
  gold: 'primary',
  blue: 'primary',
  purple: 'tint20',
};

const LIFTS: SharedStep[] = ['primary', 'tint10', 'tint20', 'tint30'];

function darkMarker(key: FluentColorKey): string {
  const ramp = SHARED_RAMPS[key];
  const step = APPROVED_DARK_MARKER[key] ?? LIFTS.find((s) => contrast(ramp[s], DARK_SHEET) >= GRAPHIC) ?? 'tint30';
  return ramp[step];
}

/** The letter on a marker: white when it reads at AA, else whichever of white and shade50 reads better. */
function onMarker(marker: string, shade50: string): string {
  const white = contrast(WHITE, marker);
  return white >= AA || white >= contrast(shade50, marker) ? WHITE : shade50;
}

/** The first colour that reaches AA on every background, else the last one tried. */
function readable(candidates: string[], backgrounds: string[]): string {
  return candidates.find((c) => backgrounds.every((bg) => contrast(c, bg) >= AA)) ?? candidates[candidates.length - 1];
}

/** A light marker this close to its own container loses its edge (yellow): it steps down a shade. */
const MARKER_EDGE = 1.5;

/**
 * A dark chip that would glow on its container: navy's shade30 is the most
 * colourful dark step (OKLCH chroma 0.139, the largest Helmholtz–Kohlrausch
 * boost of any), on navy's near-black shade40. It is held no lighter and no
 * more colourful than the approved blue's chip, in its own hue; in effect its
 * chroma is trimmed to blue's 0.107, so navy stays the deep one of the blues.
 */
const DARK_CHIP_CAP: Partial<Record<FluentColorKey, FluentColorKey>> = { navy: 'blue' };

/**
 * Derived colours whose shade40 sits within a just-noticeable difference of an
 * approved set's container take the step above instead: dark green's shade40 is
 * OKLab 0.019 from the approved green's, its shade30 0.08.
 */
const DARK_STEP_UP = new Set<FluentColorKey>(['darkGreen']);

/** `hex` no lighter and no more colourful (OKLCH) than `ceiling`, in its own hue. */
function capTo(hex: string, ceiling: string): string {
  const [L, C, H] = hexToOklch(hex);
  const [cL, cC] = hexToOklch(ceiling);
  return L <= cL && C <= cC ? hex : oklchToHex(Math.min(L, cL), Math.min(C, cC), H);
}

/** A shared colour's tonal set in light or dark mode. */
export function swatchTones(key: FluentColorKey, mode: 'light' | 'dark'): SwatchTones {
  const r = SHARED_RAMPS[key];
  const approved = key in APPROVED_DARK_MARKER;
  if (mode === 'light') {
    const tn = !approved && contrast(r.primary, r.tint50) < MARKER_EDGE ? r.shade10 : r.primary;
    return { tn, tnOn: onMarker(tn, r.shade50), tnC: r.tint50, tnCc: r.tint60, tnInk: readable([r.shade30, r.shade40, r.shade50], [r.tint50, r.tint60]) };
  }
  const tn = darkMarker(key);
  const [tnC, chip] = DARK_STEP_UP.has(key) ? [r.shade30, r.shade20] : [r.shade40, r.shade30];
  const cap = DARK_CHIP_CAP[key];
  const tnCc = cap ? capTo(chip, swatchTones(cap, 'dark').tnCc) : chip;
  return { tn, tnOn: onMarker(tn, r.shade50), tnC, tnCc, tnInk: readable([r.tint40, r.tint50, r.tint60], [tnC, tnCc]) };
}

function rule(selector: string, t: SwatchTones): string {
  return `${selector} {\n  --tn: ${t.tn};\n  --tn-on: ${t.tnOn};\n  --tn-c: ${t.tnC};\n  --tn-cc: ${t.tnCc};\n  --tn-ink: ${t.tnInk};\n}\n`;
}

/**
 * The stylesheet: a light and a dark rule per colour, and `neutral`, the
 * Fluent greys a colour key this build doesn't know falls back to.
 */
export function swatchCss(): string {
  let css = '';
  for (const key of FLUENT_COLOR_KEYS) css += rule(`[data-tone='${key}']`, swatchTones(key, 'light'));
  for (const key of FLUENT_COLOR_KEYS) css += rule(`:root[data-mode='dark'] [data-tone='${key}']`, swatchTones(key, 'dark'));
  css +=
    `[data-tone='neutral'] {\n  --tn: #616161;\n  --tn-on: ${WHITE};\n  --tn-c: var(--md-sys-color-surface-container);\n` +
    `  --tn-cc: var(--md-sys-color-surface-lowest);\n  --tn-ink: var(--md-sys-color-on-surface-variant);\n}\n` +
    `:root[data-mode='dark'] [data-tone='neutral'] {\n  --tn: #8a8a8a;\n}\n`;
  return css;
}

/** The tone a colour key paints with: itself, or `neutral` for a key this build doesn't know. */
export function toneOf(key: string): FluentColorKey | 'neutral' {
  return (FLUENT_COLOR_KEYS as readonly string[]).includes(key) ? (key as FluentColorKey) : 'neutral';
}

/** Put the swatch stylesheet in the document's head (once). */
export function installSwatches(doc: Document = document): void {
  if (doc.getElementById('swatch-tones')) return;
  const style = doc.createElement('style');
  style.id = 'swatch-tones';
  style.textContent = swatchCss();
  doc.head.appendChild(style);
}
