import { describe, it, expect } from 'vitest';
import { docText, docRefs, docSearchText } from '../src/docText';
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

describe('docSearchText', () => {
  const code = (text: string) => ({
    type: 'code_block',
    attrs: { language: 'shell', languageSource: 'user', lineNumbers: null },
    content: [{ type: 'text', text }],
  });
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

  it('splits text from code, code kept verbatim, wherever the block sits', () => {
    const doc = {
      type: 'doc',
      content: [
        p('Find the issuer'),
        code('aws eks describe-cluster \\\n  --output text'),
        { type: 'bullet_list', content: [{ type: 'list_item', content: [p('then'), code('kubectl get pods')] }] },
        p('done'),
      ],
    } as DocJSON;
    expect(docSearchText(doc)).toEqual({
      text: 'Find the issuer\nthen\ndone',
      code: 'aws eks describe-cluster \\\n  --output text\nkubectl get pods',
    });
    // docText still has both
    expect(docText(doc)).toContain('Find the issuer\naws eks describe-cluster \\\n  --output text\n');
  });

  it('a document with no code has empty code, and the reverse', () => {
    expect(docSearchText({ type: 'doc', content: [p('only words')] } as DocJSON)).toEqual({ text: 'only words', code: '' });
    expect(docSearchText({ type: 'doc', content: [code('ls -la')] } as DocJSON)).toEqual({ text: '', code: 'ls -la' });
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
