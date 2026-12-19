/**
 * M3 motion tokens
 */

import type { Settings } from '@daedalus/shared';

export const duration = {
  short1: 50,
  short2: 100,
  short3: 150,
  short4: 200,
  medium1: 250,
  medium2: 300,
  medium3: 350,
  medium4: 400,
  long1: 450,
  long2: 500,
  long3: 550,
  long4: 600,
  extraLong1: 700,
  extraLong2: 800,
  extraLong3: 900,
  extraLong4: 1000,
};

export const easing = {
  emphasized: 'cubic-bezier(0.2, 0, 0, 1)',
  emphasizedDecelerate: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
  emphasizedAccelerate: 'cubic-bezier(0.3, 0, 0.8, 0.15)',
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  standardDecelerate: 'cubic-bezier(0, 0, 0, 1)',
  standardAccelerate: 'cubic-bezier(0.3, 0, 1, 1)',
  linear: 'linear',
};

/**
 * A CSS cubic-bezier() timing function as a JS easing (progress → eased progress),
 * for APIs that take a function, such as Svelte's animate: directive.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  // Polynomial coefficients for x(s) and y(s), with P0 = (0,0) and P3 = (1,1)
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const x = (s: number) => ((ax * s + bx) * s + cx) * s;
  const y = (s: number) => ((ay * s + by) * s + cy) * s;
  const dx = (s: number) => (3 * ax * s + 2 * bx) * s + cx;

  // Find s with x(s) = t: Newton first, bisection when the slope is too flat
  function solve(t: number): number {
    let s = t;
    for (let i = 0; i < 8; i++) {
      const err = x(s) - t;
      if (Math.abs(err) < 1e-6) return s;
      const d = dx(s);
      if (Math.abs(d) < 1e-6) break;
      s -= err / d;
    }
    let lo = 0;
    let hi = 1;
    s = t;
    while (hi - lo > 1e-6) {
      if (x(s) < t) lo = s;
      else hi = s;
      s = (lo + hi) / 2;
    }
    return s;
  }

  return (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : y(solve(t)));
}

/** M3 standard easing as a JS function. */
export const standardEase = cubicBezier(0.2, 0, 0, 1);

/** M3 emphasized decelerate as a JS function (things appearing). */
export const decelerateEase = cubicBezier(0.05, 0.7, 0.1, 1);

/**
 * How much the page moves: "full" animates; "reduced" keeps short fades (150 ms
 * at most) and drops movement and scaling; "off" changes at once.
 */
export type MotionLevel = 'full' | 'reduced' | 'off';

/**
 * The level for a Settings → Motion choice: the setting wins, and "system"
 * follows the OS setting (`osPrefersReduced` means "reduced"). The page
 * applies it once, in motion.svelte.ts.
 */
export function motionLevel(setting: Settings['display']['motion'], osPrefersReduced: boolean): MotionLevel {
  if (setting === 'system') return osPrefersReduced ? 'reduced' : 'full';
  return setting;
}

/**
 * M3 Expressive spatial spring, sampled into a CSS linear() easing
 * Damping 0.72, natural frequency 15 rad/s (~4% overshoot)
 * Settles in ~600ms
 */
export function springEasing(durationMs = 600): string {
  // Check for linear() support
  if (!(CSS && CSS.supports && CSS.supports('animation-timing-function', 'linear(0, 1)'))) {
    return easing.emphasized;
  }

  const zeta = 0.72; // damping ratio
  const w0 = 15; // natural frequency (rad/s)
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  const N = 48;
  const points: string[] = [];

  for (let i = 0; i <= N; i++) {
    const t = (i / N) * (durationMs / 1000);
    const value =
      1 -
      Math.exp(-zeta * w0 * t) *
        (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t));
    points.push(value.toFixed(4));
  }

  points[N] = '1'; // Ensure it ends at exactly 1

  return `linear(${points.join(', ')})`;
}
