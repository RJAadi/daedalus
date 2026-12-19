import { describe, expect, it } from 'vitest';
import { imageDisplayWidth } from '../src/images';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: number[]): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

/** A PNG chunk: its length, type, data and CRC. */
function chunk(type: string, data: number[]): number[] {
  const body = [...type].map((ch) => ch.charCodeAt(0)).concat(data);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

const ihdr = (width: number, height: number) => chunk('IHDR', [...u32(width), ...u32(height), 8, 6, 0, 0, 0]);
const phys = (x: number, y = x, unit = 1) => chunk('pHYs', [...u32(x), ...u32(y), unit]);
const IDAT = chunk('IDAT', [0x78, 0x9c, 0x63, 0, 0, 0, 0, 1]);
const IEND = chunk('IEND', []);

/** A PNG's bytes: the signature, then these chunks. */
const png = (...chunks: number[][]) => new Uint8Array([...SIGNATURE, ...chunks.flat()]);

/** Pixels per metre for a DPI, as an encoder writes them (rounded). */
const perMetre = (dpi: number) => Math.round(dpi / 0.0254);

describe('imageDisplayWidth', () => {
  it('a 144 DPI PNG (a Mac Retina screenshot: 5669 px/m) goes in at half its pixels', () => {
    expect(perMetre(144)).toBe(5669);
    expect(imageDisplayWidth(png(ihdr(2880, 1800), phys(5669), IDAT, IEND))).toBe(1440);
    // An odd width rounds
    expect(imageDisplayWidth(png(ihdr(1441, 900), phys(5669), IDAT, IEND))).toBe(721);
  });

  it('a 216 DPI PNG goes in at a third', () => {
    expect(imageDisplayWidth(png(ihdr(1500, 900), phys(perMetre(216)), IDAT, IEND))).toBe(500);
  });

  it('a 72 or 96 DPI PNG, or one with no pHYs, keeps its own width', () => {
    expect(imageDisplayWidth(png(ihdr(800, 600), phys(perMetre(72)), IDAT, IEND))).toBeNull();
    expect(imageDisplayWidth(png(ihdr(800, 600), phys(perMetre(96)), IDAT, IEND))).toBeNull();
    expect(imageDisplayWidth(png(ihdr(800, 600), IDAT, IEND))).toBeNull();
  });

  it('counts 1 % either way of 144 DPI, and nothing further off', () => {
    expect(imageDisplayWidth(png(ihdr(1000, 10), phys(perMetre(144 * 1.009)), IDAT))).toBe(500);
    expect(imageDisplayWidth(png(ihdr(1000, 10), phys(perMetre(144 * 0.991)), IDAT))).toBe(500);
    expect(imageDisplayWidth(png(ihdr(1000, 10), phys(perMetre(144 * 1.02)), IDAT))).toBeNull();
    expect(imageDisplayWidth(png(ihdr(1000, 10), phys(perMetre(120)), IDAT))).toBeNull();
  });

  it('needs the unit to be metres, and both directions at the same density', () => {
    expect(imageDisplayWidth(png(ihdr(1000, 10), phys(5669, 5669, 0), IDAT))).toBeNull();
    expect(imageDisplayWidth(png(ihdr(1000, 10), phys(5669, perMetre(72)), IDAT))).toBeNull();
  });

  it('finds pHYs after other chunks before the pixels, and none after them', () => {
    const profile = chunk('iCCP', [...'Display P3'].map((c) => c.charCodeAt(0)).concat([0, 0], new Array(3000).fill(7)));
    const text = chunk('iTXt', [...'XML:com.adobe.xmp'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0, 0], new Array(400).fill(65)));
    expect(imageDisplayWidth(png(ihdr(3024, 1964), profile, phys(5669), text, IDAT, IEND))).toBe(1512);
    expect(imageDisplayWidth(png(ihdr(3024, 1964), IDAT, phys(5669), IEND))).toBeNull();
  });

  it('reads only as far as the bytes go: a cut-off or oversized chunk, or a missing header, is no density', () => {
    const whole = png(ihdr(2880, 1800), phys(5669), IDAT, IEND);
    // Cut inside pHYs
    expect(imageDisplayWidth(whole.subarray(0, 8 + 25 + 12))).toBeNull();
    // Cut inside the header
    expect(imageDisplayWidth(whole.subarray(0, 20))).toBeNull();
    // A chunk claiming more bytes than there are
    const huge = png(ihdr(2880, 1800), [...u32(0xffffffff), ...[...'pHYs'].map((c) => c.charCodeAt(0)), ...u32(5669), ...u32(5669), 1]);
    expect(imageDisplayWidth(huge)).toBeNull();
    // A pHYs of the wrong length
    expect(imageDisplayWidth(png(ihdr(2880, 1800), chunk('pHYs', [...u32(5669), ...u32(5669)]), IDAT))).toBeNull();
    // The header not first
    expect(imageDisplayWidth(png(phys(5669), ihdr(2880, 1800), IDAT))).toBeNull();
  });

  it('is null for a JPEG, GIF or WebP, and for bytes that are no image', () => {
    expect(imageDisplayWidth(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0, 144, 0, 144]))).toBeNull();
    expect(imageDisplayWidth(new TextEncoder().encode('GIF89a\x10\x00\x10\x00'))).toBeNull();
    expect(imageDisplayWidth(new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBPVP8 '))).toBeNull();
    expect(imageDisplayWidth(new TextEncoder().encode('just some notes'))).toBeNull();
    expect(imageDisplayWidth(new Uint8Array())).toBeNull();
  });
});
