import { describe, it, expect } from 'vitest';
import { Node } from 'prosemirror-model';
import { schema } from '../src/docSchema';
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
    const node = Node.fromJSON(schema, docWithMarks);
    expect(() => node.check()).toThrow();
  });

  it('rejects unknown node types', () => {
    const docWithUnknown = {
      type: 'doc',
      content: [{ type: 'unknown_node' }],
    };
    expect(() => Node.fromJSON(schema, docWithUnknown)).toThrow();
  });
});
