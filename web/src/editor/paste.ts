/**
 * Pasting into a box's text.
 *
 * - HTML (from a web page, a document, another box) is first cleaned in an
 *   inert document: scripts, styles, frames, embedded objects, form controls
 *   and outside images go, with every event-handler attribute. What is left
 *   is read into the schema only: headings (h4–h6 become level 3),
 *   paragraphs, lists and checklists (also GitHub's), quotes, dividers, code
 *   blocks (their text exactly, line breaks kept), and bold, italic,
 *   underline, strikethrough, inline code, highlight and links. A table
 *   comes in as one paragraph per row, its cells separated by tabs (a
 *   cell's blocks flattened to their text on one line). A link keeps
 *   its address only when it is a safe one (http, https, mailto); otherwise
 *   just its text comes in. A highlight colour or code language the app
 *   doesn't have falls back to its default.
 * - Plain text becomes one paragraph per line, exactly as it was (tabs,
 *   spaces and empty lines kept).
 * - `onPlainPaste` hears every paste into the text that carries plain text:
 *   the clipboard's `text/plain` exactly (beside the HTML when there is
 *   HTML, which is what went in) and the range the paste went into. A paste
 *   into a code block goes in as it is and is not reported.
 */

import { DOMParser as PmDOMParser, Fragment, Slice, type Node as PmNode, type ParseRule, type ResolvedPos, type Schema } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { languageFromFence, schema as docSchema } from '@daedalus/shared';
import { isHighlightColor, safeHref } from './commands.ts';

/** Elements whose content is never wanted in a note. */
const DROP = 'script, style, template, noscript, iframe, frame, frameset, object, embed, applet, link, meta, base, title, head, svg, math, canvas, audio, video, source, track, button, input, select, textarea, option, form';

/** Clean pasted HTML in an inert document (nothing in it runs or loads): only content the schema can take is left. */
export function sanitizeHTML(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const body = parsed.body;
  // GitHub's checklist boxes say whether an item is done before the input goes
  for (const box of Array.from(body.querySelectorAll<HTMLInputElement>('li input[type="checkbox"]'))) {
    const item = box.closest('li');
    if (item && !item.hasAttribute('data-checked')) item.setAttribute('data-pasted-checked', box.hasAttribute('checked') ? 'true' : 'false');
  }
  for (const el of Array.from(body.querySelectorAll(DROP))) el.remove();
  // Images other than the app's own (an asset reference) never load or come in
  for (const img of Array.from(body.querySelectorAll('img'))) if (!img.hasAttribute('data-asset-id')) img.remove();
  for (const el of Array.from(body.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'src' || name === 'srcset' || name === 'action' || name === 'formaction' || name === 'xlink:href') {
        el.removeAttribute(attr.name);
      }
    }
    if (el.hasAttribute('href') && !safeHref(el.getAttribute('href'))) el.removeAttribute('href');
  }
  return body.innerHTML;
}

const BLOCKS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'LI', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TR', 'UL']);

/** A `<pre>`'s text as it shows: text as it is, `<br>` and block children (one per line on some sites) as newlines. */
export function preText(pre: Node): string {
  let out = '';
  const walk = (node: Node) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) out += (child as Text).data;
      else if (child.nodeType === 1) {
        const el = child as Element;
        if (el.nodeName === 'BR') out += '\n';
        else if (BLOCKS.has(el.nodeName)) {
          if (out && !out.endsWith('\n')) out += '\n';
          walk(el);
          if (!out.endsWith('\n') && el.nextSibling) out += '\n';
        } else walk(el);
      }
    }
  };
  walk(pre);
  return out.replace(/\r\n?/g, '\n');
}

const el = (node: HTMLElement | string) => node as HTMLElement;

/** A pasted code block's attributes: a language only when the app has it, and the user's choice only then. */
function codeAttrs(node: HTMLElement | string) {
  const pre = el(node);
  const language = languageFromFence(pre.getAttribute('data-language') ?? '');
  if (!language) return { language: 'plain', languageSource: 'auto', lineNumbers: null };
  const source = pre.getAttribute('data-language-source') === 'user' ? 'user' : 'auto';
  const ln = pre.getAttribute('data-line-numbers');
  return { language, languageSource: source, lineNumbers: ln === 'true' ? true : ln === 'false' ? false : null };
}

const checked = (node: HTMLElement | string) => {
  const li = el(node);
  return { checked: (li.getAttribute('data-checked') ?? li.getAttribute('data-pasted-checked')) === 'true' };
};

/** A table cell's content on one line: its blocks' text, a space between them, inline marks kept. */
function cellContent(cell: Element, s: Schema): PmNode[] {
  const out: PmNode[] = [];
  /** A block ended: what comes next is on the same line, after a space. */
  let apart = false;
  const add = (node: PmNode) => {
    if (node.isInline) {
      const text = node.isText ? node.text!.replace(/[\t\r\n]+/g, ' ') : node.type.name === 'hard_break' ? ' ' : '';
      if (!text) return;
      if (apart && out.length) out.push(s.text(' '));
      apart = false;
      // A code block's line breaks and tabs become spaces, so the row's tabs stay the only ones
      out.push(s.text(text, node.isText ? node.marks : undefined));
      return;
    }
    apart = true;
    node.forEach(add);
    apart = true;
  };
  // A cell of inline content parses to inline nodes; one with blocks, to blocks
  clipboardParser.parseSlice(cell).content.forEach(add);
  return out;
}

/** A table row as one line: each cell's content, a tab between cells (header rows too). */
function rowContent(row: Node, s: Schema): Fragment {
  const out: PmNode[] = [];
  const cells = Array.from((row as Element).children).filter((c) => c.nodeName === 'TD' || c.nodeName === 'TH');
  cells.forEach((cell, i) => {
    if (i) out.push(s.text('\t'));
    out.push(...cellContent(cell, s));
  });
  return Fragment.fromArray(out);
}

const BOLD_WEIGHT = /^(bold|bolder|[6-9]\d\d)$/;

/** How pasted HTML maps onto the schema (the order matters: the first rule that matches an element wins). */
function rules(s: Schema): ParseRule[] {
  return [
    { tag: DROP, ignore: true },
    { tag: 'h1', node: 'heading', attrs: { level: 1 } },
    { tag: 'h2', node: 'heading', attrs: { level: 2 } },
    { tag: 'h3, h4, h5, h6', node: 'heading', attrs: { level: 3 } },
    { tag: 'blockquote', node: 'blockquote' },
    { tag: 'hr', node: 'horizontal_rule' },
    {
      tag: 'pre',
      node: 'code_block',
      preserveWhitespace: 'full',
      getAttrs: codeAttrs,
      getContent: (node) => {
        const text = preText(node);
        return text ? Fragment.from(s.text(text)) : Fragment.empty;
      },
    },
    { tag: 'ul[data-task-list], ul.contains-task-list', node: 'task_list' },
    { tag: 'li[data-task-item], li.task-list-item', node: 'task_item', getAttrs: checked },
    { tag: 'ul', node: 'bullet_list' },
    {
      tag: 'ol',
      node: 'ordered_list',
      getAttrs: (node) => {
        const start = Number(el(node).getAttribute('start') ?? 1);
        return { order: Number.isInteger(start) && start >= 0 && start < 1e6 ? start : 1 };
      },
    },
    { tag: 'li', node: 'list_item' },
    {
      tag: 'img[data-asset-id]',
      node: 'image',
      getAttrs: (node) => {
        const img = el(node);
        const width = Number(img.getAttribute('data-display-width'));
        return { assetId: img.getAttribute('data-asset-id'), displayWidth: width > 0 ? width : null, alt: img.getAttribute('alt') ?? '' };
      },
    },
    {
      tag: 'div[data-diagram-id]',
      node: 'diagram',
      getAttrs: (node) => {
        const div = el(node);
        const width = Number(div.getAttribute('data-display-width'));
        return { diagramId: div.getAttribute('data-diagram-id'), displayWidth: width > 0 ? width : null };
      },
    },
    { tag: 'br', node: 'hard_break' },
    { tag: 'p', node: 'paragraph' },
    // The schema has no tables: a row is a paragraph, its cells tab-separated
    { tag: 'tr', node: 'paragraph', getContent: rowContent },

    { tag: 'strong', mark: 'bold' },
    // Google Docs wraps a whole copy in <b style="font-weight:normal">
    { tag: 'b', mark: 'bold', getAttrs: (node) => (/^(normal|[1-5]00)$/.test(el(node).style.fontWeight) ? false : null) },
    { style: 'font-weight', mark: 'bold', getAttrs: (value) => (BOLD_WEIGHT.test(value.trim()) ? null : false) },
    { tag: 'em, i', mark: 'italic' },
    { style: 'font-style=italic', mark: 'italic' },
    { tag: 'u, ins', mark: 'underline' },
    { tag: 's, strike, del', mark: 'strike' },
    { style: 'text-decoration', mark: 'underline', getAttrs: (value) => (/\bunderline\b/.test(value) ? null : false), consuming: false },
    { style: 'text-decoration', mark: 'strike', getAttrs: (value) => (/\bline-through\b/.test(value) ? null : false), consuming: false },
    { style: 'text-decoration-line', mark: 'underline', getAttrs: (value) => (/\bunderline\b/.test(value) ? null : false), consuming: false },
    { style: 'text-decoration-line', mark: 'strike', getAttrs: (value) => (/\bline-through\b/.test(value) ? null : false), consuming: false },
    { tag: 'code, kbd, samp, tt', mark: 'code' },
    {
      tag: 'a[href]',
      mark: 'link',
      getAttrs: (node) => {
        const href = safeHref(el(node).getAttribute('href'));
        return href ? { href } : false;
      },
    },
    {
      tag: 'mark',
      mark: 'highlight',
      getAttrs: (node) => {
        const color = el(node).getAttribute('data-color');
        return { color: isHighlightColor(color) ? color : 'yellow' };
      },
    },
  ];
}

/** The parser for pasted HTML: the schema's nodes and marks, from what other apps put on the clipboard. */
export const clipboardParser = new PmDOMParser(docSchema, rules(docSchema));

/** Plain text as paragraphs, one per line, exactly (in the marks at the caret). */
export function plainTextSlice(text: string, $context: ResolvedPos): Slice {
  const s = $context.doc.type.schema;
  const marks = $context.marks();
  const lines = text.split(/\r\n|\r|\n/);
  const paras: PmNode[] = lines.map((line) => s.nodes.paragraph.create(null, line ? s.text(line, marks) : null));
  return new Slice(Fragment.fromArray(paras), 1, 1);
}

export interface PasteOptions {
  /** A paste went into the text (not a code block): its plain text as the clipboard had it, and where it went. */
  onPlainPaste(text: string, from: number, to: number): void;
}

const pasteKey = new PluginKey('daedalus-paste');

/** Paste handling for a box: cleaned HTML, schema-only parsing, plain text as paragraphs. */
export function pastePlugin(opts: PasteOptions): Plugin {
  /** The plain text being pasted, from the text parser until the slice is final. */
  let plain: string | null = null;
  const plainSlices = new WeakMap<Slice, string>();
  const htmlSlices = new WeakSet<Slice>();

  return new Plugin({
    key: pasteKey,
    props: {
      transformPastedHTML(html) {
        plain = null;
        return sanitizeHTML(html);
      },
      clipboardParser,
      clipboardTextParser(text, $context) {
        plain = text;
        return plainTextSlice(text, $context);
      },
      transformPasted(slice) {
        if (plain !== null) plainSlices.set(slice, plain);
        else htmlSlices.add(slice);
        plain = null;
        return slice;
      },
      handlePaste(view, event, slice) {
        const asText = plainSlices.get(slice);
        const text = asText ?? (htmlSlices.has(slice) ? (event.clipboardData?.getData('text/plain') ?? '') : '');
        if (!text) return false;
        const { state } = view;
        const { from: start, to: end } = state.selection;
        // As ProseMirror puts a paste in: one closed node on its own (a code block, say) as that node
        const single = asText === undefined && slice.openStart === 0 && slice.openEnd === 0 && slice.content.childCount === 1 ? slice.content.firstChild : null;
        const tr = single ? state.tr.replaceSelectionWith(single, false) : state.tr.replaceSelection(slice);
        tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste');
        const from = tr.mapping.map(start, -1);
        const to = tr.mapping.map(end, 1);
        view.dispatch(tr);
        opts.onPlainPaste(text, from, to);
        return true;
      },
    },
  });
}
