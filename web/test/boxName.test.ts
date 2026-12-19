import { describe, expect, it } from 'vitest';
import type { DocJSON } from '@daedalus/shared';
import { boxName, BOX_NAME_MAX } from '../src/page/boxName.ts';

const doc = (...content: unknown[]): DocJSON => ({ type: 'doc', content: content as DocJSON['content'] });
const p = (text?: string) => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' });

describe('a box’s name', () => {
  it('is its first line of text, with its spaces tidied', () => {
    expect(boxName(doc(p('Rotate the SA keys'), p('Second line')))).toBe('Rotate the SA keys');
    expect(boxName(doc(p(), { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '  EKS   upgrade ' }] }))).toBe('EKS upgrade');
    expect(boxName(doc({ type: 'bullet_list', content: [{ type: 'list_item', content: [p('First item')] }] }))).toBe('First item');
  });

  it('stops at a line break, and a long line is cut with an ellipsis', () => {
    expect(boxName(doc({ type: 'paragraph', content: [{ type: 'text', text: 'One' }, { type: 'hard_break' }, { type: 'text', text: 'Two' }] }))).toBe('One');
    const long = 'word '.repeat(40).trim();
    const name = boxName(doc(p(long)));
    expect(name.length).toBeLessThanOrEqual(BOX_NAME_MAX);
    expect(name.endsWith('…')).toBe(true);
  });

  it('names code by its first line, and pictures by what they are', () => {
    expect(boxName(doc({ type: 'code_block', attrs: { language: 'shell' }, content: [{ type: 'text', text: '\n  kubectl get pods\nls' }] }))).toBe('Code: kubectl get pods');
    expect(boxName(doc({ type: 'diagram', attrs: { diagramId: 'x', displayWidth: null } }))).toBe('Diagram');
    expect(boxName(doc({ type: 'image', attrs: { assetId: 'x', displayWidth: null, alt: 'Rack photo' } }))).toBe('Image: Rack photo');
    expect(boxName(doc({ type: 'image', attrs: { assetId: 'x', displayWidth: null, alt: '' } }))).toBe('Image');
  });

  it('says when it is empty', () => {
    expect(boxName(doc(p()))).toBe('Empty box');
    expect(boxName(doc())).toBe('Empty box');
  });
});
