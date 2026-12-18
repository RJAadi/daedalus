/**
 * The Daedalus mark: a rounded square in the theme's primary holding three
 * blocks in on-primary, a page's boxes laid out on its grid: a title block,
 * a lower block at 72 % and a small one at 50 %. The top bar and the login page
 * draw it from here, on a 36-unit grid (index.html's tab icon is the same
 * drawing in the default theme's colours).
 */

export interface MarkBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  opacity: number;
}

export const MARK = {
  size: 36,
  radius: 12,
  blocks: [
    { x: 7, y: 8, w: 15, h: 8, r: 3, opacity: 1 },
    { x: 14, y: 19, w: 15, h: 9, r: 3, opacity: 0.72 },
    { x: 7, y: 20, w: 4, h: 4, r: 1.5, opacity: 0.5 },
  ] as readonly MarkBlock[],
} as const;
