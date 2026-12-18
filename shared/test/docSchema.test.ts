import { describe, it, expect } from 'vitest';
import { Node } from 'prosemirror-model';
import { schema } from '../src/docSchema';
import { validateDoc, DocError } from '../src/docText';
import { CODE_CORPUS } from './fixtures/code-corpus';

function docWithCode(code: string) {
  return {
    type: 'doc',
    content: [
      {
        type: 'code_block',
        attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null },
        content: [{ type: 'text', text: code }],
      },
    ],
  };
}

describe('docSchema', () => {
  it('round-trips the corpus unchanged', () => {
    for (const code of CODE_CORPUS) {
      const docJSON = docWithCode(code);
      const node = Node.fromJSON(schema, docJSON);
      const result = node.toJSON();
      const resultText = result.content?.[0]?.content?.[0]?.text;
      expect(resultText).toBe(code);
    }
  });

  it('rejects marks inside code_block', () => {
    const docWithMarks = {
      type: 'doc',
      content: [
        {
          type: 'code_block',
          attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null },
          content: [
            {
              type: 'text',
              text: 'code',
              marks: [{ type: 'bold' }],
            },
          ],
        },
      ],
    };
    expect(() => validateDoc(docWithMarks)).toThrow(DocError);
  });

  it('rejects unknown node types', () => {
    const docWithUnknown = {
      type: 'doc',
      content: [{ type: 'unknown_node' }],
    };
    expect(() => validateDoc(docWithUnknown)).toThrow(DocError);
  });

  it('rejects javascript: links', () => {
    const docWithJsLink = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'link',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
            },
          ],
        },
      ],
    };
    expect(() => validateDoc(docWithJsLink)).toThrow(DocError);
  });

  it('rejects data: links', () => {
    const docWithDataLink = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'link',
              marks: [
                {
                  type: 'link',
                  attrs: { href: 'data:text/html,<script>alert(1)</script>' },
                },
              ],
            },
          ],
        },
      ],
    };
    expect(() => validateDoc(docWithDataLink)).toThrow(DocError);
  });

  it('rejects links with leading space and mixed case', () => {
    const docWithSpaceLink = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'link',
              marks: [{ type: 'link', attrs: { href: ' JavaScript:alert(1)' } }],
            },
          ],
        },
      ],
    };
    expect(() => validateDoc(docWithSpaceLink)).toThrow(DocError);
  });

  it('accepts valid https links', () => {
    const docWithValidLink = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'link',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
            },
          ],
        },
      ],
    };
    expect(() => validateDoc(docWithValidLink)).not.toThrow();
  });

  it('accepts a valid doc with all node types', () => {
    const validDoc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Plain text' }] },
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Heading 1' }],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Heading 2' }],
        },
        {
          type: 'heading',
          attrs: { level: 3 },
          content: [{ type: 'text', text: 'Heading 3' }],
        },
        {
          type: 'blockquote',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Quote' }] },
          ],
        },
        { type: 'horizontal_rule' },
        {
          type: 'code_block',
          attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null },
          content: [{ type: 'text', text: 'code' }],
        },
        {
          type: 'bullet_list',
          content: [
            {
              type: 'list_item',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Item' }] },
              ],
            },
          ],
        },
        {
          type: 'ordered_list',
          attrs: { order: 1 },
          content: [
            {
              type: 'list_item',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Item' }] },
              ],
            },
          ],
        },
        {
          type: 'task_list',
          content: [
            {
              type: 'task_item',
              attrs: { checked: false },
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Task' }] },
              ],
            },
          ],
        },
        {
          type: 'diagram',
          attrs: { diagramId: '01ARZ3NDEKTSV4RRFFQ69G5FAV', displayWidth: null },
        },
        {
          type: 'image',
          attrs: {
            assetId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
            displayWidth: null,
            alt: '',
          },
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Text with ' },
            { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
            { type: 'text', text: ', ' },
            { type: 'text', text: 'italic', marks: [{ type: 'italic' }] },
            { type: 'text', text: ', ' },
            { type: 'text', text: 'underline', marks: [{ type: 'underline' }] },
            { type: 'text', text: ', ' },
            { type: 'text', text: 'strike', marks: [{ type: 'strike' }] },
            { type: 'text', text: ', ' },
            { type: 'text', text: 'code', marks: [{ type: 'code' }] },
            { type: 'text', text: ', ' },
            {
              type: 'text',
              text: 'link',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
            },
            { type: 'text', text: ', and ' },
            {
              type: 'text',
              text: 'highlight',
              marks: [{ type: 'highlight', attrs: { color: 'yellow' } }],
            },
            { type: 'hard_break' },
            { type: 'text', text: 'after break' },
          ],
        },
      ],
    };
    const result = validateDoc(validDoc);
    expect(result).toEqual(validDoc);
  });
});
