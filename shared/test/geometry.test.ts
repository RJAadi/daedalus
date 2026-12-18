import { describe, it, expect } from 'vitest';
import {
  SNAP,
  TEXT_AUTO_MAX,
  WIDE_AUTO_MAX,
  MIN_WIDTH,
  COORD_MAX,
  CONFLICT_GAP,
  DOC_MAX_BYTES,
  DIAGRAM_MAX_BYTES,
  IMAGE_MAX_BYTES,
  snap,
  clampCoord,
} from '../src/geometry';

describe('geometry constants', () => {
  it('has the correct values', () => {
    expect(SNAP).toBe(8);
    expect(TEXT_AUTO_MAX).toBe(640);
    expect(WIDE_AUTO_MAX).toBe(1000);
    expect(MIN_WIDTH).toBe(120);
    expect(COORD_MAX).toBe(100000);
    expect(CONFLICT_GAP).toBe(24);
  });

  it('has the Global Constraints limits: doc 5 MB, diagram 10 MB, image 25 MB', () => {
    expect(DOC_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(DIAGRAM_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(IMAGE_MAX_BYTES).toBe(25 * 1024 * 1024);
  });
});

describe('snap', () => {
  it('snap(13, true) = 16', () => {
    expect(snap(13, true)).toBe(16);
  });

  it('snap(13, false) = 13', () => {
    expect(snap(13, false)).toBe(13);
  });

  it('snaps to nearest grid multiple', () => {
    expect(snap(0, true)).toBe(0);
    expect(snap(1, true)).toBe(0);
    expect(snap(4, true)).toBe(0);
    expect(snap(5, true)).toBe(8);
    expect(snap(8, true)).toBe(8);
    expect(snap(12, true)).toBe(8);
    expect(snap(100, true)).toBe(96);
  });

  it('bypasses snapping when off', () => {
    expect(snap(0, false)).toBe(0);
    expect(snap(1, false)).toBe(1);
    expect(snap(13, false)).toBe(13);
    expect(snap(100, false)).toBe(100);
  });
});

describe('clampCoord', () => {
  it('clampCoord(-5) = 0', () => {
    expect(clampCoord(-5)).toBe(0);
  });

  it('clampCoord(2e5) = 100000', () => {
    expect(clampCoord(2e5)).toBe(100000);
  });

  it('clamps coordinates to valid range', () => {
    expect(clampCoord(-100)).toBe(0);
    expect(clampCoord(0)).toBe(0);
    expect(clampCoord(50000)).toBe(50000);
    expect(clampCoord(100000)).toBe(100000);
    expect(clampCoord(150000)).toBe(100000);
  });
});
