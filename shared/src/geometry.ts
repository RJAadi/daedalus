/**
 * Geometry constants and utilities for box positioning and sizing.
 */

/** Snap grid size in pixels */
export const SNAP = 8;

/** Maximum automatic width for text boxes */
export const TEXT_AUTO_MAX = 640;

/** Maximum automatic width for boxes with code blocks or diagrams */
export const WIDE_AUTO_MAX = 1000;

/** Minimum set width for boxes */
export const MIN_WIDTH = 120;

/** Maximum coordinate value (x or y) */
export const COORD_MAX = 100000;

/** Gap for conflict copies (pixels to the right) */
export const CONFLICT_GAP = 24;

const MB = 1024 * 1024;

/** Largest box document, as JSON (bytes) */
export const DOC_MAX_BYTES = 5 * MB;

/** Largest diagram XML, and largest diagram SVG preview (bytes, each) */
export const DIAGRAM_MAX_BYTES = 10 * MB;

/** Largest image upload (bytes) */
export const IMAGE_MAX_BYTES = 25 * MB;

/** Largest backup upload to restore (bytes) */
export const BACKUP_MAX_BYTES = 1024 * MB;

/**
 * Snap a number to the grid if snapping is enabled.
 * Rounds to the nearest grid multiple, with exact midpoints rounding down.
 * @param n - The number to snap
 * @param on - Whether snapping is enabled
 * @returns The snapped value (or original if snapping is off)
 */
export function snap(n: number, on: boolean): number {
  if (!on) return n;
  // Round to nearest with ties breaking down (subtract small epsilon before rounding)
  const result = Math.round((n - 0.00001) / SNAP) * SNAP;
  // Avoid negative zero
  return result === 0 ? 0 : result;
}

/**
 * Clamp a coordinate to the valid range [0, COORD_MAX].
 * @param n - The coordinate to clamp
 * @returns The clamped value
 */
export function clampCoord(n: number): number {
  return Math.max(0, Math.min(COORD_MAX, n));
}
