import { describe, expect, it } from 'vitest';
import { detectIndent } from '../src/code/indent.ts';

describe('detectIndent', () => {
  it('tabs: most indented lines start with a tab', () => {
    const go = 'func main() {\n\tif true {\n\t\tfmt.Println("hi")\n\t}\n}';
    expect(detectIndent(go, 'go', 4)).toEqual({ unit: '\t' });
  });

  it('2-space', () => {
    const yaml = 'services:\n  web:\n    image: nginx\n    ports:\n      - "80:80"';
    expect(detectIndent(yaml, 'yaml', 4)).toEqual({ unit: '  ' });
    expect(detectIndent('if x:\n  y()\n  if z:\n    w()', 'python', 8)).toEqual({ unit: '  ' });
  });

  it('4-space', () => {
    const py = 'def f():\n    if x:\n        return 1\n    return 2';
    expect(detectIndent(py, 'python', 2)).toEqual({ unit: '    ' });
    // The JSON default gives way to what the content uses
    const json = '{\n    "a": {\n        "b": 1\n    }\n}';
    expect(detectIndent(json, 'json', 2)).toEqual({ unit: '    ' });
    // 8-space too, when every indent is a multiple of it
    expect(detectIndent('a\n        b\n                c', 'plain', 4)).toEqual({ unit: '        ' });
  });

  it('mixed', () => {
    // Mostly tabs, one space-indented line (a Makefile): tabs win
    const make = 'all:\n\t@echo "Building..."\n        gcc -o app main.c\nclean:\n\trm -f app';
    expect(detectIndent(make, 'shell', 4)).toEqual({ unit: '\t' });
    // Mostly spaces, one tab: the spaces decide
    expect(detectIndent('a\n    b\n    c\n\td', 'plain', 2)).toEqual({ unit: '    ' });
    // Spaces that no unit divides (3, 4): the fallback
    expect(detectIndent('a\n   b\n    c', 'plain', 8)).toEqual({ unit: '        ' });
    // Blank and whitespace-only lines don't count
    expect(detectIndent('a\n  \n\t\n    b\n', 'plain', 2)).toEqual({ unit: '    ' });
  });

  it('none (fallback)', () => {
    expect(detectIndent('ls -la\ncd /tmp', 'shell', 4)).toEqual({ unit: '    ' });
    expect(detectIndent('', 'plain', 8)).toEqual({ unit: '        ' });
    expect(detectIndent('x', 'python', 2)).toEqual({ unit: '  ' });
  });

  it('JSON default 2', () => {
    expect(detectIndent('{"a":1}', 'json', 4)).toEqual({ unit: '  ' });
    expect(detectIndent('key: value', 'yaml', 8)).toEqual({ unit: '  ' });
    expect(detectIndent('', 'json', 8)).toEqual({ unit: '  ' });
  });
});
