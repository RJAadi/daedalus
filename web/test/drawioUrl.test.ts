import { describe, expect, it } from 'vitest';
import { editorUrl } from '../src/diagram/drawioUrl.ts';

const paramsOf = (url: string) => new URL(url, 'http://127.0.0.1').searchParams;

describe('editorUrl', () => {
  it('light and dark URLs carry stealth=1, plugins=0, embed=1, proto=json', () => {
    for (const mode of ['light', 'dark'] as const) {
      const url = editorUrl(mode);
      expect(url.startsWith('/drawio/index.html?')).toBe(true);
      const params = paramsOf(url);
      expect(params.get('stealth')).toBe('1');
      expect(params.get('plugins')).toBe('0');
      expect(params.get('embed')).toBe('1');
      expect(params.get('proto')).toBe('json');
      expect(params.get('configure')).toBe('1');
      expect(params.get('saveAndExit')).toBe('1');
      expect(params.get('spin')).toBe('1');
      expect(params.get('lang')).toBe('en');
      expect(params.get('ui')).toBe('kennedy');
      expect(params.get('dark')).toBe(mode === 'dark' ? '1' : '0');
      expect(params.get('autosave')).toBe('1');
    }
  });

  it('the hidden editor has the same parameters, without autosave', () => {
    const params = paramsOf(editorUrl('light', { hidden: true }));
    expect(params.get('stealth')).toBe('1');
    expect(params.get('plugins')).toBe('0');
    expect(params.get('embed')).toBe('1');
    expect(params.get('proto')).toBe('json');
    expect(params.get('dark')).toBe('0');
    expect(params.has('autosave')).toBe(false);
  });

  it('stays on the app’s own origin', () => {
    expect(editorUrl('dark')).toMatch(/^\/drawio\//);
  });
});
