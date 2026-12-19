/**
 * Settings → About's licences: the one OFL text it shows is the licence each
 * bundled font ships with (its own file, apart from the copyright line), and
 * each font's copyright row is the one its file names. The Apache text is the
 * whole licence, from the repository's LICENSES/Apache-2.0.txt, and the rows
 * NOTICE also lists carry NOTICE's copyright lines.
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
const repoFile = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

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

  it('the Apache text is the whole Apache License 2.0, as LICENSES/Apache-2.0.txt has it', () => {
    const apache = LICENCES.find((l) => l.id === 'Apache-2.0');
    expect(apache?.text).toBe(repoFile('LICENSES/Apache-2.0.txt').trimEnd());
    expect(apache!.text).toContain('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION');
    expect(apache!.text).toContain('4. Redistribution.');
    expect(apache!.text).toContain('END OF TERMS AND CONDITIONS');
  });

  it('TensorFlow.js, bundled inside the language detection package, and guesslang’s own notice are listed', () => {
    expect(COMPONENTS.find((c) => c.name.startsWith('TensorFlow.js'))).toMatchObject({ licence: 'Apache-2.0', copyright: 'Copyright 2017-2022 Google LLC' });
    const guesslang = COMPONENTS.find((c) => c.name.startsWith('guesslang'));
    expect(guesslang?.licence).toBe('MIT');
    // Quoted from guesslang's LICENSE as it is
    expect(repoFile('LICENSES/guesslang.txt').split('\n')).toContain(guesslang!.copyright);
  });

  it('draw.io, TensorFlow.js and guesslang carry the copyright lines NOTICE gives them', () => {
    const notice = repoFile('NOTICE');
    for (const name of ['draw.io', 'TensorFlow.js', 'guesslang']) {
      const row = COMPONENTS.find((c) => c.name.startsWith(name));
      expect(row, name).toBeDefined();
      expect(notice, name).toContain(row!.copyright);
    }
    expect(COMPONENTS.find((c) => c.name === 'draw.io')?.copyright).toBe('Copyright (c) JGraph Holdings Ltd, draw.io AG');
  });

  it('NOTICE names what the detection package’s prebuilt file bundles without notices, quoting node-fetch’s line from its LICENSE.md', () => {
    const notice = repoFile('NOTICE');
    const nodeFetch = repoFile('LICENSES/node-fetch.txt').split('\n').find((line) => line.startsWith('Copyright'));
    expect(nodeFetch).toBe('Copyright (c) 2016 David Frank');
    expect(notice).toContain(`node-fetch 2.6.7 (https://github.com/node-fetch/node-fetch).\n${nodeFetch}\n`);
    expect(notice).toContain('long.js 4.0.0 (https://github.com/dcodeIO/long.js).');
    for (const [heading, file] of [
      ['seedrandom 3.0.5 (https://github.com/davidbau/seedrandom).', 'seedrandom'],
      ['whatwg-url 5.0.0 (https://github.com/jsdom/whatwg-url).', 'whatwg-url'],
      ['tr46 0.0.3 (https://github.com/jsdom/tr46).', 'tr46'],
      ['webidl-conversions 3.0.1 (https://github.com/jsdom/webidl-conversions).', 'webidl-conversions'],
      ['(https://github.com/webpack/webpack).', 'webpack'],
    ] as const) {
      const copyright = repoFile(`LICENSES/${file}.txt`).split('\n').find((line) => line.startsWith('Copyright'));
      expect(notice).toContain(`${heading}\n${copyright}\n`);
      expect(notice).toContain(`LICENSES/${file}.txt`);
    }
  });
});
