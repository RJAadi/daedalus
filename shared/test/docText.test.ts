import { describe, it, expect } from 'vitest';
import { docText, docRefs } from '../src/docText';
import type { DocJSON } from '../src/types';

describe('docText', () => {
  it('includes code verbatim and puts list items on their own lines', () => {
    const doc: DocJSON = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'First paragraph' }],
        },
        {
          type: 'code_block',
          attrs: { language: 'plain', languageSource: 'auto', lineNumbers: null },
          content: [{ type: 'text', text: 'line 1\nline 2\t\tindented' }],
        },
        {
          type: 'bullet_list',
          content: [
            {
              type: 'list_item',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Item one' }],
                },
              ],
            },
            {
              type: 'list_item',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Item two' }],
                },
              ],
            },
          ],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Last paragraph' }],
        },
      ],
    };

    const text = docText(doc);
    expect(text).toBe(
      'First paragraph\nline 1\nline 2\t\tindented\nItem one\nItem two\nLast paragraph'
    );
  });

  it('diagram and image nodes contribute nothing', () => {
    const doc: DocJSON = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Before' }],
        },
        {
          type: 'diagram',
          attrs: { diagramId: 'diag-1', displayWidth: null },
        },
        {
          type: 'image',
          attrs: { assetId: 'img-1', displayWidth: null, alt: 'some alt text' },
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'After' }],
        },
      ],
    };

    const text = docText(doc);
    expect(text).toBe('Before\n\n\nAfter');
  });
});

describe('docRefs', () => {
  it('lists diagram and asset ids once each', () => {
    const doc: DocJSON = {
      type: 'doc',
      content: [
        {
          type: 'diagram',
          attrs: { diagramId: 'diag-1', displayWidth: 800 },
        },
        {
          type: 'image',
          attrs: { assetId: 'img-1', displayWidth: 600, alt: '' },
        },
        {
          type: 'diagram',
          attrs: { diagramId: 'diag-1', displayWidth: null },
        },
        {
          type: 'image',
          attrs: { assetId: 'img-2', displayWidth: null, alt: 'test' },
        },
        {
          type: 'image',
          attrs: { assetId: 'img-1', displayWidth: 400, alt: '' },
        },
      ],
    };

    const refs = docRefs(doc);
    expect(refs.diagramIds).toEqual(['diag-1']);
    expect(refs.assetIds).toEqual(['img-1', 'img-2']);
  });
});
