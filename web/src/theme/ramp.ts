/**
 * OKLCH ramp generator for Fluent → M3 theme system
 * Generates perceptually uniform color ramps by varying lightness in OKLCH space
 */

/** Parse hex color to RGB */
function hexToRgb(hex: string): [number, number, number] {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) throw new Error(`Invalid hex color: ${hex}`);
  return [
    parseInt(result[1], 16) / 255,
    parseInt(result[2], 16) / 255,
    parseInt(result[3], 16) / 255,
  ];
}

/** Convert RGB to hex */
function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => {
    const clamped = Math.max(0, Math.min(255, Math.round(n * 255)));
    return clamped.toString(16).padStart(2, '0');
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** RGB to linear RGB (remove gamma correction) */
function rgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear RGB to RGB (apply gamma correction) */
function linearToRgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** RGB to XYZ (D65 illuminant) */
function rgbToXyz(r: number, g: number, b: number): [number, number, number] {
  const rl = rgbToLinear(r);
  const gl = rgbToLinear(g);
  const bl = rgbToLinear(b);

  return [
    rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375,
    rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175,
    rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041,
  ];
}

/** XYZ to RGB (D65 illuminant) */
function xyzToRgb(x: number, y: number, z: number): [number, number, number] {
  const r = linearToRgb(x * 3.2404542 + y * -1.5371385 + z * -0.4985314);
  const g = linearToRgb(x * -0.969266 + y * 1.8760108 + z * 0.041556);
  const b = linearToRgb(x * 0.0556434 + y * -0.2040259 + z * 1.0572252);
  return [r, g, b];
}

/** XYZ to OKLab */
function xyzToOklab(x: number, y: number, z: number): [number, number, number] {
  const l = Math.cbrt(0.8189330101 * x + 0.3618667424 * y - 0.1288597137 * z);
  const m = Math.cbrt(0.0329845436 * x + 0.9293118715 * y + 0.0361456387 * z);
  const s = Math.cbrt(0.0482003018 * x + 0.2643662691 * y + 0.6338517070 * z);

  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

/** OKLab to XYZ */
function oklabToXyz(L: number, a: number, b: number): [number, number, number] {
  const l = L + 0.3963377774 * a + 0.2158037573 * b;
  const m = L - 0.1055613458 * a - 0.0638541728 * b;
  const s = L - 0.0894841775 * a - 1.2914855480 * b;

  const l3 = l * l * l;
  const m3 = m * m * m;
  const s3 = s * s * s;

  return [
    1.2270138511 * l3 - 0.5577999807 * m3 + 0.2812561490 * s3,
    -0.0405801784 * l3 + 1.1122568696 * m3 - 0.0716766787 * s3,
    -0.0763812845 * l3 - 0.4214819784 * m3 + 1.5861632204 * s3,
  ];
}

/** Convert RGB to OKLCH */
export function rgbToOklch(r: number, g: number, b: number): [number, number, number] {
  const [x, y, z] = rgbToXyz(r, g, b);
  const [L, a, bVal] = xyzToOklab(x, y, z);

  const C = Math.sqrt(a * a + bVal * bVal);
  let H = Math.atan2(bVal, a) * (180 / Math.PI);
  if (H < 0) H += 360;

  return [L, C, H];
}

/** Convert OKLCH to RGB */
export function oklchToRgb(L: number, C: number, H: number): [number, number, number] {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const [x, y, z] = oklabToXyz(L, a, b);
  return xyzToRgb(x, y, z);
}

/** Convert hex to OKLCH */
export function hexToOklch(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex);
  return rgbToOklch(r, g, b);
}

/** Convert OKLCH to hex */
export function oklchToHex(L: number, C: number, H: number): string {
  const [r, g, b] = oklchToRgb(L, C, H);
  return rgbToHex(r, g, b);
}

/**
 * Generate a 16-step ramp from a key color (placed at step 80)
 * Steps: 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160
 */
export function rampFromKey(keyHex: string): Record<number, string> {
  const [keyL, keyC, keyH] = hexToOklch(keyHex);

  // Lightness mapping: step 80 = keyL, step 160 = ~0.98, step 10 = ~0.18
  // For steps below 80, interpolate from 0.18 to keyL
  // For steps above 80, interpolate from keyL to 0.98
  const baseLightnesses = [0.18, 0.25, 0.32, 0.39, 0.46, 0.53, 0.60];
  const lowSteps = [10, 20, 30, 40, 50, 60, 70];
  const highSteps = [90, 100, 110, 120, 130, 140, 150];

  const lightnesses: Record<number, number> = { 80: keyL, 160: 0.98 };

  // Steps below 80: interpolate from 0.18 to keyL
  for (let i = 0; i < lowSteps.length; i++) {
    const step = lowSteps[i];
    const t = i / 7; // 0 to 6/7
    lightnesses[step] = 0.18 + (keyL - 0.18) * t;
  }

  // Steps above 80: interpolate from keyL to 0.98
  const fractions = [0.15, 0.30, 0.45, 0.60, 0.75, 0.85, 0.93];
  for (let i = 0; i < highSteps.length; i++) {
    lightnesses[highSteps[i]] = keyL + (0.98 - keyL) * fractions[i];
  }

  // Chroma decreases slightly toward light end
  const chroma = (step: number) => keyC * (step > 80 ? 1 - ((step - 80) / 160) * 0.3 : 1);

  // Dark mode's primary is step 100: text on the dark surfaces and under step 10's text. Where the key
  // is too dark for that to read at AA, step 100 is lifted just enough, and 90 and 110–150 are spaced
  // again around it, so the steps stay in order.
  const floor = darkPrimaryFloor(lightnesses[100], chroma(100), keyH, oklchToHex(lightnesses[10], chroma(10), keyH));
  if (floor > lightnesses[100]) {
    lightnesses[100] = floor;
    lightnesses[90] = (keyL + floor) / 2;
    for (let i = 2; i < highSteps.length; i++) {
      lightnesses[highSteps[i]] = floor + (0.98 - floor) * ((fractions[i] - fractions[1]) / (1 - fractions[1]));
    }
  }

  const ramp: Record<number, string> = {};
  const steps = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160];

  for (const step of steps) {
    ramp[step] = oklchToHex(lightnesses[step], chroma(step), keyH);
  }

  return ramp;
}

/** A little over AA, so rounding to hex never takes a pair under 4.5:1. */
const AA_WITH_MARGIN = 4.55;

/**
 * The lightness, at least `from`, at which a dark-mode primary of this chroma
 * and hue reads at AA on the lightest dark surface (menus: 8% of it over
 * #2e2e2e; the sheet, the code surface and the frame are darker) and under
 * `onPrimary`: `from` itself when it already does, else the least
 * lightness that does, found by halving.
 */
function darkPrimaryFloor(from: number, chroma: number, hue: number, onPrimary: string): number {
  const reads = (L: number) => {
    const hex = oklchToHex(L, chroma, hue);
    return contrast(hex, mixHex(hex, 0.08, '#2e2e2e')) >= AA_WITH_MARGIN && contrast(onPrimary, hex) >= AA_WITH_MARGIN;
  };
  if (reads(from)) return from;
  let lo = from;
  let hi = 0.95;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (reads(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Calculate relative luminance from RGB
 */
function relativeLuminance(r: number, g: number, b: number): number {
  const [rl, gl, bl] = [r, g, b].map(rgbToLinear);
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

/**
 * Calculate WCAG contrast ratio between two colors
 */
export function contrast(hexA: string, hexB: string): number {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);

  const l1 = relativeLuminance(r1, g1, b1);
  const l2 = relativeLuminance(r2, g2, b2);

  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);

  return (lighter + 0.05) / (darker + 0.05);
}

/** `color-mix(in srgb, a share, b)` as a hex colour (share 0–1 of `a`). */
export function mixHex(a: string, share: number, b: string): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const at = (x: number, y: number) => x * share + y * (1 - share);
  return rgbToHex(at(ar, br), at(ag, bg), at(ab, bb));
}
