/**
 * Arrow keys in a grid of choices (the colour swatches, the icon picker): one
 * step left or right (wrapping to the row before or after), a row up or down
 * (stopping at the edge), Home and End to the first and last.
 */

/** The index a key moves to from `index` in a grid of `count` cells, `cols` wide; null for other keys. */
export function gridMove(key: string, index: number, count: number, cols: number): number | null {
  const last = count - 1;
  switch (key) {
    case 'ArrowRight':
      return Math.min(last, index + 1);
    case 'ArrowLeft':
      return Math.max(0, index - 1);
    case 'ArrowDown':
      return index + cols <= last ? index + cols : index;
    case 'ArrowUp':
      return index - cols >= 0 ? index - cols : index;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}
