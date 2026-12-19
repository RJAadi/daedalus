/**
 * Which image type some bytes are, by their magic number: what the server
 * stores an upload as, and what the app checks a file against before it
 * sends one.
 */

import type { Asset } from './types';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, prefix: ArrayLike<number>, offset = 0) =>
  bytes.length >= offset + prefix.length && Array.prototype.every.call(prefix, (b: number, i: number) => bytes[offset + i] === b);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** How many leading bytes `sniffImage` needs. */
export const IMAGE_SNIFF_BYTES = 12;

/** The image type the bytes are, by their magic number; null for anything else (SVG included). */
export function sniffImage(bytes: Uint8Array): Asset['mime'] | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}
