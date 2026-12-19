/**
 * Whether a file or a piece of text is a draw.io diagram, from what it
 * holds rather than its name alone:
 * - `xml`: a `.drawio` or `.xml` file with `<mxfile` or `<mxGraphModel` in it;
 * - `svg`: an SVG whose root carries the diagram in its `content` attribute
 *   (draw.io's `.drawio.svg`);
 * - `png`: a PNG with an `mxfile` text chunk (`tEXt`, `zTXt` or `iTXt`;
 *   draw.io's `.drawio.png`).
 * Anything else is null (a plain PNG is an image, not a diagram).
 */

export type DiagramFileKind = 'xml' | 'svg' | 'png';

/** Larger than any diagram the server keeps (10 MB of XML), with room for a PNG around it. */
const MAX_BYTES = 40 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const TEXT_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt']);

function readBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

const latin1 = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/** A PNG's text chunks, by keyword: whether one is draw.io's `mxfile`. */
function pngHasDiagram(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = PNG_SIGNATURE.length;
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at);
    const type = latin1(bytes, at + 4, at + 8);
    const start = at + 8;
    if (start + length > bytes.length) return false;
    if (TEXT_CHUNKS.has(type)) {
      const end = bytes.indexOf(0, start);
      if (end > start && end < start + length && latin1(bytes, start, end) === 'mxfile') return true;
    }
    if (type === 'IEND') return false;
    at = start + length + 4;
  }
  return false;
}

/**
 * Text from its root on: without a byte-order mark, leading space, an XML
 * declaration, comments or a DOCTYPE (draw.io saves a .drawio.svg with all
 * three before its <svg>).
 */
function rootOf(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/^(\s+|<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)+/i, '');
}

/** draw.io XML as copied or saved: an `mxfile` or a bare `mxGraphModel` at its root. */
export function isDiagramText(text: string): boolean {
  return /^<(mxfile|mxGraphModel)[\s>/]/.test(rootOf(text));
}

/** An SVG whose root carries the diagram (`content="&lt;mxfile …"`). */
function svgHasDiagram(text: string): boolean {
  const root = rootOf(text);
  if (!/^<svg[\s>]/.test(root)) return false;
  const tag = root.slice(0, root.indexOf('>') + 1);
  return /\scontent\s*=\s*(["'])\s*(&lt;|<)(mxfile|mxGraphModel)/.test(tag);
}

async function kindOf(file: File): Promise<{ kind: DiagramFileKind; bytes: Uint8Array } | null> {
  if (file.size === 0 || file.size > MAX_BYTES) return null;
  const bytes = await readBytes(file);
  if (isPng(bytes)) return pngHasDiagram(bytes) ? { kind: 'png', bytes } : null;
  const text = new TextDecoder().decode(bytes);
  if (svgHasDiagram(text)) return { kind: 'svg', bytes };
  if (/\.(drawio|xml)$/i.test(file.name) && /<(mxfile|mxGraphModel)[\s>/]/.test(text)) return { kind: 'xml', bytes };
  return null;
}

export async function sniffDiagramFile(file: File): Promise<DiagramFileKind | null> {
  return (await kindOf(file))?.kind ?? null;
}

function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

/** A diagram file as the editor loads it: its text, or a PNG as a data URI; null when it isn't one. */
export async function readDiagramFile(file: File): Promise<string | null> {
  const found = await kindOf(file);
  if (!found) return null;
  if (found.kind === 'png') return `data:image/png;base64,${base64(found.bytes)}`;
  return new TextDecoder().decode(found.bytes);
}
