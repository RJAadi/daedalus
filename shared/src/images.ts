/**
 * What an image file's first bytes say about it:
 * - `sniffImage`: its type, by its magic number. The server stores an
 *   upload as this type, and the app checks a file against it before it
 *   sends one.
 * - `imageDisplayWidth`: the width it goes in at. A PNG that says it was
 *   made for a 2× or 3× screen goes in at half or a third of its pixels. A
 *   Mac's Retina screenshot says so with a pHYs chunk of 144 or 216 DPI.
 */

import type { Asset } from './types';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, prefix: ArrayLike<number>, offset = 0) =>
  bytes.length >= offset + prefix.length && Array.prototype.every.call(prefix, (b: number, i: number) => bytes[offset + i] === b);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/**
 * How many leading bytes the app reads of an image file: its type needs 12,
 * and a PNG's pHYs chunk comes before the pixels, after the header and any
 * colour profile.
 */
export const IMAGE_HEAD_BYTES = 64 * 1024;

/** The image type the bytes are, by their magic number; null for anything else (SVG included). */
export function sniffImage(bytes: Uint8Array): Asset['mime'] | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}

/** The screen densities a PNG can say it was made for, as pixels per point (1 % either way still counts). */
const DENSITIES = [
  { dpi: 144, ratio: 2 },
  { dpi: 216, ratio: 3 },
];
const TOLERANCE = 0.01;
const INCHES_PER_METRE = 0.0254;
/** pHYs unit 1: pixels per metre (0 is an aspect ratio only). */
const UNIT_METRE = 1;

/** The pixels per point that pixels per metre make, when they are a 2× or 3× screen's; null otherwise. */
function ratioOf(perMetre: number): number | null {
  const dpi = perMetre * INCHES_PER_METRE;
  return DENSITIES.find((d) => Math.abs(dpi - d.dpi) <= d.dpi * TOLERANCE)?.ratio ?? null;
}

/**
 * A PNG's width in pixels (IHDR) and its pixels per point (pHYs, read in
 * the chunks before its pixels): null when the bytes aren't a PNG's, or end
 * before its header.
 */
function pngDensity(bytes: Uint8Array): { width: number; ratio: number } | null {
  if (!startsWith(bytes, PNG_SIGNATURE)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width: number | null = null;
  let ratio = 1;
  let at = PNG_SIGNATURE.length;
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const start = at + 8;
    // A chunk cut off where the bytes end: as far as they go
    if (start + length > bytes.length) break;
    if (width === null) {
      // The header comes first, or this isn't a PNG to trust
      if (type !== 'IHDR' || length !== 13) return null;
      width = view.getUint32(start);
    } else if (type === 'pHYs' && length === 9 && bytes[start + 8] === UNIT_METRE) {
      const x = ratioOf(view.getUint32(start));
      const y = ratioOf(view.getUint32(start + 4));
      if (x !== null && x === y) ratio = x;
    } else if (type === 'IDAT' || type === 'IEND') break;
    at = start + length + 4;
  }
  return width === null ? null : { width, ratio };
}

/**
 * The width an image goes in at, from its first bytes. A PNG made for a 2×
 * screen (144 DPI, as a Mac's Retina screenshot) gets half its pixels, and
 * one made for 3× (216 DPI) a third. Anything else is null: its own width.
 * That covers no pHYs, 72 or 96 DPI, and every JPEG, GIF and WebP.
 */
export function imageDisplayWidth(bytes: Uint8Array): number | null {
  const png = pngDensity(bytes);
  if (!png || png.ratio === 1) return null;
  return Math.max(1, Math.round(png.width / png.ratio));
}
