/**
 * THIRD-PARTY-LICENSES.txt, written beside index.html by the web build: every
 * npm package with code or files in the main bundle or a worker's, with its
 * version and declared licence, then the texts it ships as they are (LICENSE,
 * LICENCE, COPYING, NOTICE). A prebuilt file in a package can bundle other
 * code of its own; webpack keeps that code's licence comments beside it as
 * `<file>.LICENSE.txt`, and those go in too (TensorFlow.js's, in
 * @vscode/vscode-languagedetection). `extras` adds texts a package doesn't
 * ship, by package name.
 *
 * The packages are read from the modules each chunk holds, so a dependency's
 * own dependencies are listed as soon as they are bundled. The workers are
 * separate builds: `worker()` goes in `worker.plugins`, and the main build's
 * file includes what they hold (Vite builds a worker while the main build
 * transforms the module that starts it, before the main build's output).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin, Rollup } from 'vite';

export const LICENCE_FILE = 'THIRD-PARTY-LICENSES.txt';

/** A licence text a package doesn't ship itself. */
export interface Extra {
  title: string;
  /** Its file, read when the licence file is written. */
  file: string;
}

export interface BundledPackage {
  name: string;
  version: string;
  /** The package.json `license`, or what it says in older forms. */
  licence: string;
  dir: string;
  /** The package's files that were bundled. */
  files: string[];
}

const TEXT_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i;
const RULE = '='.repeat(80);
const THIN = '-'.repeat(80);

/** The file a module id names: no `\0` prefix (a plugin's), no query (`?url`, `?commonjs-proxy`), forward slashes. */
function fileOf(id: string): string {
  return id.replace(/^\0/, '').split('?')[0].replace(/\\/g, '/');
}

/** The package directory a module id is in: the one after its last node_modules/; null for the app's own code. */
export function packageDir(id: string): string | null {
  const file = fileOf(id);
  const at = file.lastIndexOf('/node_modules/');
  if (at === -1) return null;
  const rest = file.slice(at + '/node_modules/'.length).split('/');
  const parts = rest[0].startsWith('@') ? 2 : 1;
  if (rest.length <= parts || !rest[0]) return null;
  return file.slice(0, at) + '/node_modules/' + rest.slice(0, parts).join('/');
}

function declaredLicence(pkg: { license?: unknown; licenses?: unknown }): string {
  const { license, licenses } = pkg;
  if (typeof license === 'string') return license;
  if (license && typeof license === 'object' && 'type' in license) return String(license.type);
  if (Array.isArray(licenses)) return licenses.map((l) => (l && typeof l === 'object' && 'type' in l ? String(l.type) : String(l))).join(' OR ');
  return 'not declared';
}

/** The packages the module ids are in, by name (then version), each once per directory. */
export function bundledPackages(ids: Iterable<string>): BundledPackage[] {
  const byDir = new Map<string, BundledPackage>();
  for (const id of ids) {
    const dir = packageDir(id);
    if (dir === null) continue;
    let found = byDir.get(dir);
    if (!found) {
      const manifest = join(dir, 'package.json');
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string; version?: string; license?: unknown; licenses?: unknown };
      found = { name: pkg.name ?? relative(join(dir, '..'), dir), version: pkg.version ?? '', licence: declaredLicence(pkg), dir, files: [] };
      byDir.set(dir, found);
    }
    const file = fileOf(id);
    if (!found.files.includes(file)) found.files.push(file);
  }
  return [...byDir.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** A package's licence and notice files, then the licence comments kept beside its bundled prebuilt files, as [title, text]. */
function textsOf(pkg: BundledPackage): Array<[string, string]> {
  const own = readdirSync(pkg.dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && TEXT_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const texts: Array<[string, string]> = own.map((name) => [name, readFileSync(join(pkg.dir, name), 'utf8')]);
  for (const file of [...pkg.files].sort()) {
    const comments = `${file}.LICENSE.txt`;
    if (existsSync(comments)) texts.push([relative(pkg.dir, comments).replace(/\\/g, '/'), readFileSync(comments, 'utf8')]);
  }
  return texts;
}

/** The licence file's text. */
export function licenceText(packages: BundledPackage[], extras: Record<string, Extra[]> = {}): string {
  const out = [
    'Third-party software in the Daedalus web app',
    '',
    'The web app (index.html and assets/, its workers included) bundles the npm',
    'packages below. Each is listed with its version and the licence its',
    'package.json declares, then the licence and notice files it ships, as they',
    'are. Daedalus itself is MIT-licensed (LICENSE). draw.io, the fonts and the',
    'icons are listed in NOTICE; the full Apache License 2.0 is in',
    'LICENSES/Apache-2.0.txt. In the Docker image all of these are in',
    '/app/licenses/.',
    '',
    `Packages: ${packages.map((p) => p.name).join(', ')}.`,
  ];
  for (const pkg of packages) {
    out.push('', RULE, `${pkg.name} ${pkg.version}`, `Licence: ${pkg.licence}`, RULE);
    const texts = textsOf(pkg);
    for (const extra of extras[pkg.name] ?? []) texts.push([extra.title, readFileSync(extra.file, 'utf8')]);
    if (!texts.length) out.push('', `The package ships no licence file; its package.json declares ${pkg.licence}.`);
    for (const [title, text] of texts) out.push('', title, THIN, '', text.replace(/\r\n?/g, '\n').trimEnd());
  }
  return `${out.join('\n')}\n`;
}

/** The modules every chunk of a build's output holds. */
function moduleIds(bundle: Rollup.OutputBundle, into: Set<string>): void {
  for (const output of Object.values(bundle)) {
    if (output.type === 'chunk') for (const id of Object.keys(output.modules)) into.add(id);
  }
}

/** The plugin for the main build (`main`) and the one for each worker's build (`worker()`), sharing what the workers hold. */
export function thirdPartyLicences(extras: Record<string, Extra[]> = {}): { main: Plugin; worker: () => Plugin } {
  const inWorkers = new Set<string>();
  return {
    main: {
      name: 'daedalus:third-party-licences',
      apply: 'build',
      generateBundle(_options, bundle) {
        const ids = new Set(inWorkers);
        moduleIds(bundle, ids);
        this.emitFile({ type: 'asset', fileName: LICENCE_FILE, source: licenceText(bundledPackages(ids), extras) });
      },
    },
    worker: () => ({
      name: 'daedalus:third-party-licences:worker',
      apply: 'build',
      generateBundle(_options, bundle) {
        moduleIds(bundle, inWorkers);
      },
    }),
  };
}
