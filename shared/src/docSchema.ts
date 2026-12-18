/**
 * ProseMirror schema for Daedalus documents.
 */

import { Schema } from 'prosemirror-model';
import type { LanguageId } from './types';

// Type for DOM nodes in parseDOM (string or any element-like object)
type DOMNode = string | any;

function isValidHref(href: string): boolean {
  return (
    href.startsWith('http://') ||
    href.startsWith('https://') ||
    href.startsWith('mailto:')
  );
}

/** ProseMirror schema for Daedalus documents */
export const schema = new Schema({
  nodes: {
    doc: {
      content: 'block+',
    },

    paragraph: {
      content: 'inline*',
      group: 'block',
      parseDOM: [{ tag: 'p' }],
      toDOM() {
        return ['p', 0];
      },
    },

    heading: {
      attrs: { level: { default: 1 } },
      content: 'inline*',
      group: 'block',
      defining: true,
      parseDOM: [
        { tag: 'h1', attrs: { level: 1 } },
        { tag: 'h2', attrs: { level: 2 } },
        { tag: 'h3', attrs: { level: 3 } },
      ],
      toDOM(node) {
        return [`h${node.attrs.level}`, 0];
      },
    },

    blockquote: {
      content: 'block+',
      group: 'block',
      parseDOM: [{ tag: 'blockquote' }],
      toDOM() {
        return ['blockquote', 0];
      },
    },

    horizontal_rule: {
      group: 'block',
      parseDOM: [{ tag: 'hr' }],
      toDOM() {
        return ['hr'];
      },
    },

    code_block: {
      attrs: {
        language: { default: 'plain' as LanguageId },
        languageSource: { default: 'auto' as 'auto' | 'user' },
        lineNumbers: { default: null as boolean | null },
      },
      content: 'text*',
      marks: '',
      code: true,
      defining: true,
      group: 'block',
      parseDOM: [
        {
          tag: 'pre',
          preserveWhitespace: 'full',
          getAttrs(dom: DOMNode) {
            if (typeof dom === 'string') return {};
            const el = dom as any;
            return {
              language: el.getAttribute?.('data-language') || 'plain',
              languageSource:
                el.getAttribute?.('data-language-source') || 'auto',
              lineNumbers:
                el.getAttribute?.('data-line-numbers') === 'true'
                  ? true
                  : el.getAttribute?.('data-line-numbers') === 'false'
                    ? false
                    : null,
            };
          },
        },
      ],
      toDOM(node) {
        return [
          'pre',
          {
            'data-language': node.attrs.language,
            'data-language-source': node.attrs.languageSource,
            'data-line-numbers':
              node.attrs.lineNumbers === null
                ? null
                : String(node.attrs.lineNumbers),
          },
          ['code', 0],
        ];
      },
    },

    bullet_list: {
      content: 'list_item+',
      group: 'block',
      parseDOM: [{ tag: 'ul' }],
      toDOM() {
        return ['ul', 0];
      },
    },

    ordered_list: {
      attrs: { order: { default: 1 } },
      content: 'list_item+',
      group: 'block',
      parseDOM: [
        {
          tag: 'ol',
          getAttrs(dom: DOMNode) {
            if (typeof dom === 'string') return {};
            const el = dom as any;
            return { order: el.hasAttribute?.('start') ? +el.getAttribute('start')! : 1 };
          },
        },
      ],
      toDOM(node) {
        return node.attrs.order === 1
          ? ['ol', 0]
          : ['ol', { start: node.attrs.order }, 0];
      },
    },

    list_item: {
      content: 'paragraph block*',
      parseDOM: [{ tag: 'li' }],
      toDOM() {
        return ['li', 0];
      },
      defining: true,
    },

    task_list: {
      content: 'task_item+',
      group: 'block',
      parseDOM: [{ tag: 'ul[data-task-list]' }],
      toDOM() {
        return ['ul', { 'data-task-list': 'true' }, 0];
      },
    },

    task_item: {
      attrs: { checked: { default: false } },
      content: 'paragraph block*',
      parseDOM: [
        {
          tag: 'li[data-task-item]',
          getAttrs(dom: DOMNode) {
            if (typeof dom === 'string') return {};
            const el = dom as any;
            return { checked: el.getAttribute?.('data-checked') === 'true' };
          },
        },
      ],
      toDOM(node) {
        return [
          'li',
          {
            'data-task-item': 'true',
            'data-checked': String(node.attrs.checked),
          },
          0,
        ];
      },
      defining: true,
    },

    diagram: {
      attrs: {
        diagramId: {},
        displayWidth: { default: null as number | null },
      },
      group: 'block',
      atom: true,
      parseDOM: [
        {
          tag: 'div[data-diagram-id]',
          getAttrs(dom: DOMNode) {
            if (typeof dom === 'string') return false;
            const el = dom as any;
            const diagramId = el.getAttribute?.('data-diagram-id');
            if (!diagramId) return false;
            const displayWidth = el.getAttribute?.('data-display-width');
            return {
              diagramId,
              displayWidth: displayWidth ? Number(displayWidth) : null,
            };
          },
        },
      ],
      toDOM(node) {
        return [
          'div',
          {
            'data-diagram-id': node.attrs.diagramId,
            'data-display-width':
              node.attrs.displayWidth === null
                ? null
                : String(node.attrs.displayWidth),
          },
        ];
      },
    },

    image: {
      attrs: {
        assetId: {},
        displayWidth: { default: null as number | null },
        alt: { default: '' },
      },
      group: 'block',
      atom: true,
      parseDOM: [
        {
          tag: 'img[data-asset-id]',
          getAttrs(dom: DOMNode) {
            if (typeof dom === 'string') return false;
            const el = dom as any;
            const assetId = el.getAttribute?.('data-asset-id');
            if (!assetId) return false;
            const displayWidth = el.getAttribute?.('data-display-width');
            const alt = el.getAttribute?.('alt') || '';
            return {
              assetId,
              displayWidth: displayWidth ? Number(displayWidth) : null,
              alt,
            };
          },
        },
      ],
      toDOM(node) {
        return [
          'img',
          {
            'data-asset-id': node.attrs.assetId,
            'data-display-width':
              node.attrs.displayWidth === null
                ? null
                : String(node.attrs.displayWidth),
            alt: node.attrs.alt,
          },
        ];
      },
    },

    text: {
      group: 'inline',
    },

    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      parseDOM: [{ tag: 'br' }],
      toDOM() {
        return ['br'];
      },
    },
  },

  marks: {
    bold: {
      parseDOM: [{ tag: 'strong' }, { tag: 'b' }],
      toDOM() {
        return ['strong', 0];
      },
    },

    italic: {
      parseDOM: [{ tag: 'em' }, { tag: 'i' }],
      toDOM() {
        return ['em', 0];
      },
    },

    underline: {
      parseDOM: [{ tag: 'u' }],
      toDOM() {
        return ['u', 0];
      },
    },

    strike: {
      parseDOM: [{ tag: 's' }, { tag: 'strike' }, { tag: 'del' }],
      toDOM() {
        return ['s', 0];
      },
    },

    code: {
      parseDOM: [{ tag: 'code' }],
      toDOM() {
        return ['code', 0];
      },
    },

    link: {
      attrs: { href: {} },
      inclusive: false,
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs(dom: DOMNode) {
            if (typeof dom === 'string') return false;
            const el = dom as any;
            const href = el.getAttribute?.('href');
            if (!href || !isValidHref(href)) return false;
            return { href };
          },
        },
      ],
      toDOM(node) {
        return ['a', { href: node.attrs.href }, 0];
      },
    },

    highlight: {
      attrs: {
        color: {
          default: 'yellow' as 'yellow' | 'lightGreen' | 'lightBlue' | 'pink' | 'peach',
        },
      },
      parseDOM: [
        {
          tag: 'mark',
          getAttrs(dom: DOMNode) {
            if (typeof dom === 'string') return {};
            const el = dom as any;
            return { color: el.getAttribute?.('data-color') || 'yellow' };
          },
        },
      ],
      toDOM(node) {
        return ['mark', { 'data-color': node.attrs.color }, 0];
      },
    },
  },
});
