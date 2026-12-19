import { describe, it, expect } from 'vitest';
import { cubicBezier, easing, standardEase, motionLevel } from '../src/motion/tokens.ts';

describe('cubicBezier', () => {
  it('starts at 0 and ends at 1', () => {
    const ease = cubicBezier(0.2, 0, 0, 1);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
  });

  it('is the identity for a linear curve', () => {
    const linear = cubicBezier(0, 0, 1, 1);
    for (const t of [0.1, 0.25, 0.5, 0.9]) expect(linear(t)).toBeCloseTo(t, 5);
  });

  it('matches the CSS "ease" curve', () => {
    expect(cubicBezier(0.25, 0.1, 0.25, 1)(0.5)).toBeCloseTo(0.8024, 3);
  });

  it('gives the M3 standard easing as a monotonic JS function', () => {
    expect(easing.standard).toBe('cubic-bezier(0.2, 0, 0, 1)');
    let last = 0;
    for (let i = 1; i <= 20; i++) {
      const v = standardEase(i / 20);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
    expect(standardEase(0.5)).toBeGreaterThan(0.8);
  });
});

describe('motionLevel', () => {
  it('follows the OS when the setting is "system" (reduce means "reduced")', () => {
    expect(motionLevel('system', true)).toBe('reduced');
    expect(motionLevel('system', false)).toBe('full');
  });

  it('lets the setting override the OS', () => {
    expect(motionLevel('full', true)).toBe('full');
    expect(motionLevel('reduced', false)).toBe('reduced');
    expect(motionLevel('off', false)).toBe('off');
  });
});
