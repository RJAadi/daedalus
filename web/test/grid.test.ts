import { describe, it, expect } from 'vitest';
import { gridMove } from '../src/ui/grid.ts';

describe('gridMove', () => {
  // 49 swatches, 7 to a row
  it('steps across rows with the side arrows and stops at either end', () => {
    expect(gridMove('ArrowRight', 6, 49, 7)).toBe(7);
    expect(gridMove('ArrowLeft', 7, 49, 7)).toBe(6);
    expect(gridMove('ArrowLeft', 0, 49, 7)).toBe(0);
    expect(gridMove('ArrowRight', 48, 49, 7)).toBe(48);
  });

  it('moves a row up or down, staying put at the top and bottom', () => {
    expect(gridMove('ArrowDown', 3, 49, 7)).toBe(10);
    expect(gridMove('ArrowUp', 10, 49, 7)).toBe(3);
    expect(gridMove('ArrowUp', 3, 49, 7)).toBe(3);
    expect(gridMove('ArrowDown', 45, 49, 7)).toBe(45);
    // A short last row: down from above an empty cell stays
    expect(gridMove('ArrowDown', 33, 36, 6)).toBe(33);
  });

  it('Home and End go to the first and last; other keys are not its', () => {
    expect(gridMove('Home', 20, 49, 7)).toBe(0);
    expect(gridMove('End', 20, 49, 7)).toBe(48);
    expect(gridMove('Enter', 20, 49, 7)).toBeNull();
  });
});
