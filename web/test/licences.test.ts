/**
 * Settings → About's licences: the one OFL text it shows is the licence each
 * bundled font ships with (its own file, apart from the copyright line), and
 * each font's copyright row is the one its file names.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPONENTS, LICENCES } from '../src/settings/licences.ts';

const FONTS = [
  { name: 'Google Sans Flex', file: 'LICENSE-google-sans-flex.txt' },
  { name: 'Google Sans Code', file: 'LICENSE-google-sans-code.txt' },
];

const fontLicence = (file: string) => readFileSync(join(__dirname, '../src/assets/fonts', file), 'utf8');

describe('licences', () => {
  it('the OFL text is each bundled font’s own licence, without its copyright line', () => {
    const ofl = LICENCES.find((l) => l.id === 'OFL-1.1');
    expect(ofl).toBeDefined();
    for (const { file } of FONTS) {
      expect(fontLicence(file).replace(/^Copyright[^\n]*\n+/, '').trim(), file).toBe(ofl!.text);
    }
  });

  it('each font’s copyright row is the line its licence file starts with', () => {
    for (const { name, file } of FONTS) {
      const row = COMPONENTS.find((c) => c.name === name);
      expect(row?.licence, name).toBe('OFL-1.1');
      expect(fontLicence(file).startsWith(row!.copyright), name).toBe(true);
    }
  });
});
