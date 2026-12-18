import { inflateSync, strFromU8 } from 'fflate';

// A start tag with its attributes; attribute values may hold '>' (XML allows it)
const ATTRS = String.raw`((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*`;
const DIAGRAM = new RegExp(String.raw`<diagram\b${ATTRS}(?:/>|>([\s\S]*?)</diagram\s*>)`, 'g');
const LABELLED = new RegExp(String.raw`<(?:mxCell|UserObject|object)\b${ATTRS}/?>`, 'g');
const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Replace character references (`&amp;`, `&#10;`, `&#xa;`); unknown named ones go. */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (_, ref: string) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return NAMED[ref.toLowerCase()] ?? '';
  });
}

// Inline HTML tags join the text around them; any other tag (div, br, li, …) separates words
const INLINE_TAG = /<\/?(?:a|b|big|code|em|font|i|mark|s|small|span|strike|strong|sub|sup|u)\b[^>]*>/gi;

/** A label as text: HTML tags and entities out, whitespace collapsed. */
function labelText(value: string): string {
  const html = decodeEntities(value); // the attribute value as draw.io stored it
  const text = decodeEntities(html.replace(INLINE_TAG, '').replace(/<[^>]*>/g, ' '));
  return text.replace(/\s+/g, ' ').trim();
}

/** The graph model XML of a `<diagram>`: inline, or base64 of raw-deflated, URI-encoded XML. */
function diagramModel(content: string): string {
  const body = content.trim();
  if (body === '' || body.startsWith('<')) return body;
  return decodeURIComponent(strFromU8(inflateSync(Buffer.from(body, 'base64'))));
}

function cellLabels(xml: string, out: string[]): void {
  for (const tag of xml.matchAll(LABELLED)) {
    for (const [, name, dq, sq] of tag[1].matchAll(ATTR)) {
      if (name !== 'value' && name !== 'label') continue;
      const text = labelText(dq ?? sq ?? '');
      if (text) out.push(text);
    }
  }
}

/**
 * The text labels of a draw.io file (`<mxfile>` with one `<diagram>` per page,
 * compressed or not) or a bare `<mxGraphModel>`: the `value`/`label` attributes
 * of `mxCell`, `UserObject` and `object`, in document order. A page that doesn't
 * decode contributes nothing; this never throws.
 */
export function labelsFromXml(xml: string): string[] {
  const out: string[] = [];
  const diagrams = [...xml.matchAll(DIAGRAM)];
  if (diagrams.length === 0) {
    cellLabels(xml, out);
    return out;
  }
  for (const d of diagrams) {
    try {
      cellLabels(diagramModel(d[2] ?? ''), out);
    } catch {
      // Not base64/deflate/URI-encoded: no labels from this page
    }
  }
  return out;
}
