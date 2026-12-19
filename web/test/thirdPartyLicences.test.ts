/**
 * The web build's THIRD-PARTY-LICENSES.txt (thirdPartyLicences.ts): each
 * bundled module's package is found from its path, listed once with its
 * version and declared licence, with the licence files it ships, the licence
 * comments beside a prebuilt file and the texts it doesn't ship (guesslang's,
 * node-fetch's and long.js's); the helpers the build writes in itself get
 * Vite's licence and @rollup/plugin-commonjs's; what the workers hold is in
 * the main build's file. The e2e suite reads the file the real build writes
 * (settings.spec.ts).
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Rollup } from 'vite';
import {
  bundledPackages,
  LICENCE_FILE,
  licenceText,
  packageDir,
  thirdPartyLicences,
  toolEntry,
  viteDirFor,
  viteLicenceSection,
} from '../thirdPartyLicences.ts';

const ROOT = join(__dirname, '../..');
const modules = join(ROOT, 'node_modules');
const file = (path: string) => join(modules, path);
const version = (name: string) => (JSON.parse(readFileSync(file(`${name}/package.json`), 'utf8')) as { version: string }).version;
const WEB = join(ROOT, 'web');
const GUESSLANG = { title: 'guesslang: LICENSE', file: join(ROOT, 'LICENSES/guesslang.txt') };
const NODE_FETCH = { title: 'node-fetch 2.6.7: LICENSE.md', file: join(ROOT, 'LICENSES/node-fetch.txt') };
const LONG = { title: 'long.js 4.0.0: LICENSE', file: join(ROOT, 'LICENSES/Apache-2.0.txt') };
const licence = (name: string, file: string, copyright: string) => ({ title: `${name}: ${file}`, file: join(ROOT, `LICENSES/${name}.txt`), copyright });
/** The rest of what the prebuilt file bundles without notices, each with the copyright line its upstream text has. */
const BUNDLED = [
  licence('seedrandom', 'the header of seedrandom.js at 3.0.5', 'Copyright 2019 David Bau.'),
  licence('whatwg-url', 'LICENSE.txt at v5.0.0', 'Copyright (c) 2015–2016 Sebastian Mayr'),
  licence('tr46', 'LICENSE.md of the default branch', 'Copyright (c) Sebastian Mayr'),
  licence('webidl-conversions', 'LICENSE.md at v3.0.1', 'Copyright (c) 2014, Domenic Denicola'),
  licence('webpack', 'LICENSE on main', 'Copyright JS Foundation and other contributors'),
];
const DETECTION_EXTRAS = [GUESSLANG, NODE_FETCH, LONG, ...BUNDLED];

/** An output bundle of one chunk holding these modules. */
const bundleOf = (ids: string[]) =>
  ({ 'chunk.js': { type: 'chunk', modules: Object.fromEntries(ids.map((id) => [id, {}])) } }) as unknown as Rollup.OutputBundle;

describe('the third-party licence file', () => {
  it('finds the package a module is in, scoped or not, nested or not; the app’s own code and plugin modules are in none', () => {
    expect(packageDir('/r/node_modules/@codemirror/state/dist/index.js')).toBe('/r/node_modules/@codemirror/state');
    expect(packageDir('/r/node_modules/svelte/src/internal/client/index.js')).toBe('/r/node_modules/svelte');
    expect(packageDir('\0/r/node_modules/crelt/index.js?commonjs-proxy')).toBe('/r/node_modules/crelt');
    expect(packageDir('/r/node_modules/a/node_modules/@b/c/lib/x.js')).toBe('/r/node_modules/a/node_modules/@b/c');
    expect(packageDir('/r/node_modules/@vscode/vscode-languagedetection/model/model.json?url')).toBe('/r/node_modules/@vscode/vscode-languagedetection');
    expect(packageDir('C:\\r\\node_modules\\ulid\\dist\\index.esm.js')).toBe('C:/r/node_modules/ulid');
    expect(packageDir('/r/web/src/main.ts')).toBeNull();
    expect(packageDir('\0daedalus-node-only')).toBeNull();
    expect(packageDir('\0vite/preload-helper.js')).toBeNull();
  });

  it('lists each package once, by name, with its version, declared licence and the licence files it ships', () => {
    const packages = bundledPackages([
      file('svelte/src/index-client.js'),
      file('svelte/src/internal/client/index.js'),
      file('prosemirror-model/dist/index.js'),
      file('@codemirror/state/dist/index.js'),
      file('@lezer/common/dist/index.js'),
      '/r/web/src/main.ts',
    ]);
    expect(packages.map((p) => p.name)).toEqual(['@codemirror/state', '@lezer/common', 'prosemirror-model', 'svelte']);
    expect(packages.find((p) => p.name === 'svelte')?.files).toHaveLength(2);

    const text = licenceText(packages);
    expect(text.startsWith('Third-party software in the Daedalus web app\n')).toBe(true);
    expect(text).toContain('Packages: @codemirror/state, @lezer/common, prosemirror-model, svelte.');
    for (const name of ['svelte', 'prosemirror-model', '@codemirror/state', '@lezer/common']) {
      expect(text, name).toContain(`\n${name} ${version(name)}\nLicence: MIT\n`);
    }
    // The files as they are
    expect(text).toContain(readFileSync(file('svelte/LICENSE.md'), 'utf8').trimEnd());
    expect(text).toContain(readFileSync(file('prosemirror-model/LICENSE'), 'utf8').trimEnd());
  });

  it('carries the licence comments beside a prebuilt file (TensorFlow.js’s, in the detection package) and guesslang’s licence', () => {
    const detection = '@vscode/vscode-languagedetection';
    const text = licenceText(
      bundledPackages([file(`${detection}/dist/lib/index.js`), file(`${detection}/dist/lib/979.js`), `${file(`${detection}/model/model.json`)}?url`]),
      { [detection]: DETECTION_EXTRAS }
    );
    expect(text).toContain(`\n${detection} 1.0.23\nLicence: MIT\n`);
    expect(text).toContain('Copyright (c) Microsoft Corporation.');
    for (const comments of ['dist/lib/index.js.LICENSE.txt', 'dist/lib/979.js.LICENSE.txt']) {
      expect(text).toContain(`\n${comments}\n`);
      expect(text).toContain(readFileSync(file(`${detection}/${comments}`), 'utf8').trimEnd());
    }
    expect(text).toContain('Copyright 2017 Google LLC. All Rights Reserved.');
    expect(text).toContain('Licensed under the Apache License, Version 2.0');
    expect(text).toContain('\nguesslang: LICENSE\n');
    expect(text).toContain('Copyright (c) 2021 Y. SOMDA');
    // What its prebuilt file bundles without their notices
    expect(text).toContain('\nnode-fetch 2.6.7: LICENSE.md\n');
    expect(text).toContain('Copyright (c) 2016 David Frank');
    expect(text).toContain('\nlong.js 4.0.0: LICENSE\n');
    expect(text).toContain('END OF TERMS AND CONDITIONS');
    for (const { title, file, copyright } of BUNDLED) {
      const body = readFileSync(file, 'utf8').trimEnd();
      expect(body.split('\n'), title).toContain(copyright);
      const at = text.indexOf(`\n${title}\n`);
      expect(at, title).toBeGreaterThan(-1);
      expect(text.slice(at, at + title.length + body.length + 200), title).toContain(`\n\n${body}\n`);
    }
  });

  it('the helpers the build writes in itself get Vite’s own licence and the commonjs plugin’s, from the build’s Vite', () => {
    const viteDir = viteDirFor(WEB);
    expect(viteDir).toBe(join(WEB, 'node_modules/vite'));
    const markdown = readFileSync(join(viteDir, 'LICENSE.md'), 'utf8');
    const own = viteLicenceSection(markdown)!;
    expect(own.startsWith('# Vite core license')).toBe(true);
    expect(own).toContain('Copyright (c) 2019-present, VoidZero Inc. and Vite contributors');
    expect(own).not.toContain('bundled dependencies');
    const commonjs = viteLicenceSection(markdown, '@rollup/plugin-commonjs')!;
    expect(commonjs).toContain('Copyright (c) 2019 RollupJS Plugin Contributors');
    expect(commonjs).not.toMatch(/^>/m);
    expect(viteLicenceSection(markdown, 'no-such-dependency')).toBeNull();

    expect(toolEntry(['/r/web/src/main.ts', file('svelte/src/index-client.js')], viteDir)).toBeNull();
    const helpers = toolEntry(['\0vite/preload-helper.js', '\0vite/modulepreload-polyfill.js'], viteDir)!;
    expect(helpers).toMatchObject({ name: 'vite', version: (JSON.parse(readFileSync(join(viteDir, 'package.json'), 'utf8')) as { version: string }).version, licence: 'MIT' });
    expect(helpers.texts).toHaveLength(1);
    const both = toolEntry(['\0vite/preload-helper.js', '\0commonjsHelpers.js'], viteDir)!;
    expect(both.texts!.map(([title]) => title)).toEqual([
      'LICENSE.md, Vite’s own licence: the module preload helper and polyfill it writes into the output',
      'LICENSE.md, @rollup/plugin-commonjs (bundled in Vite): the commonjs helpers it writes into the output',
    ]);
    const text = licenceText([both]);
    expect(text).toContain(`\nvite ${both.version}\nLicence: MIT\n`);
    expect(text).toContain(own);
    expect(text).toContain(commonjs);
  });

  it('the main build’s file includes what each worker’s build held', () => {
    const { main, worker } = thirdPartyLicences({ '@vscode/vscode-languagedetection': DETECTION_EXTRAS });
    (main.configResolved as (config: { root: string }) => void)({ root: WEB });
    const call = (plugin: typeof main, bundle: Rollup.OutputBundle, emitted: Rollup.EmittedAsset[] = []) =>
      (plugin.generateBundle as (this: unknown, o: unknown, b: Rollup.OutputBundle) => void).call(
        { emitFile: (asset: Rollup.EmittedAsset) => emitted.push(asset) },
        {},
        bundle
      );
    call(worker(), bundleOf([file('@vscode/vscode-languagedetection/dist/lib/index.js')]));
    call(worker(), bundleOf([file('fractional-indexing/src/index.js')]));
    const emitted: Rollup.EmittedAsset[] = [];
    call(main, bundleOf([file('svelte/src/index-client.js'), '\0vite/preload-helper.js']), emitted);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].fileName).toBe(LICENCE_FILE);
    const text = String(emitted[0].source);
    expect(text).toContain('Packages: @vscode/vscode-languagedetection, fractional-indexing, svelte, vite.');
    expect(text).toContain('Copyright (c) 2021 Y. SOMDA');
    expect(text).toContain('Copyright (c) 2016 David Frank');
    expect(text).toContain('VoidZero Inc. and Vite contributors');
  });
});
