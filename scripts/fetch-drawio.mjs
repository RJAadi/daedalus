/**
 * Fetches the pinned draw.io web app into server/vendor/drawio/<version>/.
 *
 * The pin lives in scripts/drawio.json. The release's draw.war is a zip; its
 * contents minus WEB-INF/ and META-INF/ are the static editor. The download
 * must match the pinned SHA-256. `--record` skips that check and writes the
 * downloaded file's hash into drawio.json instead (use it when bumping the
 * version).
 *
 * Files the embedded editor never loads are left out (TRIM below), so
 * `npm start`, the e2e suite and the image serve the same files. The list
 * applied is recorded in the folder (TRIM_MARK): a folder unpacked in full,
 * or trimmed with fewer entries, is trimmed in place; one trimmed with an
 * entry that has since left the list is fetched again, so the files come back.
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

/**
 * What the editor never asks for when Daedalus embeds it (same origin under
 * /drawio/, `embed=1&proto=json&stealth=1&plugins=0`, no network beyond the
 * app): paths in the unpacked app, `dir/` for a folder and everything in it,
 * `*` for any run of characters within one name, and a leading `**` and
 * slash for any folder. Only files with a reason they can't be reached go
 * here; the libraries the editor loads on demand (stencils, shapes, img,
 * templates, resources, math, mermaid, plantuml, elk and the rest) stay.
 */
export const TRIM = [
  // Source maps
  '**/*.map',
  // Unminified sources: bootstrap.js loads them only with dev=1, and
  // app.min.js and extensions.min.js carry them (draw.io's own service worker
  // lists them as dev-mode sources that production pages never touch)
  'js/diagramly/',
  'js/grapheditor/',
  'mxgraph/src/',
  'mxgraph/mxClient.js',
  // Confluence and Jira (Atlassian Connect): their pages and bundle
  'connect/',
  'js/integrate.min.js',
  // Microsoft Teams, OneDrive and monday.com entry pages and the OneDrive picker
  'teams.html',
  'onedrive3.html',
  'js/onedrive/',
  'monday-app-association.json',
  // The standalone viewer and the script that embeds it in other sites' pages
  'js/viewer.min.js',
  'js/viewer-static.min.js',
  'embed2.js',
  'js/embed.dev.js',
  // The hosted app's offline cache (registered only on *.diagrams.net,
  // *.draw.io or with offline=1) and the page that clears it
  'service-worker.js',
  'workbox-*.js',
  'clear.html',
  'js/clear.js',
];

/** The file in the unpacked folder that records the TRIM list applied to it. */
export const TRIM_MARK = '.daedalus-trim.json';

/** A TRIM entry as a test on a path relative to the app's root (`/`-separated). */
function entryTest(entry) {
  const anyFolder = entry.startsWith('**/');
  const body = anyFolder ? entry.slice(3) : entry;
  const folder = body.endsWith('/');
  const pattern = body.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`^${anyFolder ? '(?:.*/)?' : ''}${pattern}${folder ? '' : '$'}`);
}

const TRIM_TESTS = TRIM.map(entryTest);

/** Whether a path in the app (relative, `/`-separated) is left out. */
export const isTrimmed = (path) => TRIM_TESTS.some((test) => test.test(path));

/** The files under `dir`, relative and `/`-separated. */
async function filesUnder(dir, prefix = '') {
  const out = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await filesUnder(dir, path)));
    else out.push(path);
  }
  return out;
}

/** Removes the folders under `dir` that hold nothing (deepest first); `dir` stays. */
async function pruneEmpty(dir) {
  let empty = true;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && (await pruneEmpty(join(dir, entry.name)))) await rmdir(join(dir, entry.name));
    else empty = false;
  }
  return empty;
}

/** Deletes the trimmed files in an unpacked folder and records the list; returns how many went. */
async function trimFolder(dir) {
  let count = 0;
  for (const path of await filesUnder(dir)) {
    if (path === TRIM_MARK || !isTrimmed(path)) continue;
    await rm(join(dir, path), { force: true });
    count += 1;
  }
  await pruneEmpty(dir);
  await writeMark(dir);
  return count;
}

const writeMark = (dir) => writeFile(join(dir, TRIM_MARK), `${JSON.stringify({ trim: TRIM }, null, 2)}\n`);

/** The TRIM list recorded in an unpacked folder, or null for one unpacked in full (or unreadable). */
async function appliedTrim(dir) {
  try {
    const { trim } = JSON.parse(await readFile(join(dir, TRIM_MARK), 'utf8'));
    return Array.isArray(trim) ? trim : null;
  } catch {
    return null;
  }
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pinFile = join(root, 'scripts', 'drawio.json');
  const record = process.argv.includes('--record');

  const pin = JSON.parse(await readFile(pinFile, 'utf8'));
  const target = join(root, 'server', 'vendor', 'drawio', pin.version);
  const shown = relative(root, target);

  if (existsSync(join(target, 'index.html'))) {
    const applied = await appliedTrim(target);
    if (applied && applied.length === TRIM.length && applied.every((entry, i) => entry === TRIM[i])) {
      console.log(`draw.io ${pin.version} present`);
      return;
    }
    // Every file the list keeps is still here: trim in place
    if (!applied || applied.every((entry) => TRIM.includes(entry))) {
      const count = await trimFolder(target);
      console.log(`draw.io ${pin.version} present; trimmed ${count} files the embedded editor never loads`);
      return;
    }
    console.log(`draw.io ${pin.version} was trimmed with a list that has changed since; fetching it again`);
  }

  console.log(`Downloading draw.io ${pin.version} from ${pin.url}`);
  const response = await fetch(pin.url);
  if (!response.ok) {
    console.error(`Download failed: HTTP ${response.status} ${response.statusText}`);
    process.exit(1);
  }
  const war = new Uint8Array(await response.arrayBuffer());
  const sha256 = createHash('sha256').update(war).digest('hex');

  if (record) {
    await writeFile(pinFile, `${JSON.stringify({ ...pin, sha256 }, null, 2)}\n`);
    console.log(`Recorded sha256 ${sha256} in scripts/drawio.json`);
  } else if (sha256 !== pin.sha256) {
    console.error(
      `Checksum mismatch for ${pin.url}\n` +
        `  expected ${pin.sha256 || '(none recorded)'}\n` +
        `  actual   ${sha256}`,
    );
    process.exit(1);
  }

  let skipped = 0;
  const files = unzipSync(war, {
    filter: (file) => {
      if (file.name.startsWith('WEB-INF/') || file.name.startsWith('META-INF/') || file.name.endsWith('/')) return false;
      if (!isTrimmed(file.name)) return true;
      skipped += 1;
      return false;
    },
  });

  // Unpack beside the target and rename at the end, so an interrupted run never
  // leaves a folder that looks complete.
  const staging = `${target}.partial`;
  await rm(staging, { recursive: true, force: true });
  let count = 0;
  for (const [name, data] of Object.entries(files)) {
    const out = resolve(staging, name);
    if (!out.startsWith(staging + sep)) {
      console.error(`Refusing archive entry outside the target folder: ${name}`);
      process.exit(1);
    }
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, data);
    count += 1;
  }
  if (!existsSync(join(staging, 'index.html'))) {
    console.error('The archive has no index.html at its root; not a draw.io web app');
    process.exit(1);
  }
  await writeMark(staging);
  await rm(target, { recursive: true, force: true });
  await rename(staging, target);
  console.log(`draw.io ${pin.version} unpacked: ${count} files in ${shown} (${skipped} the embedded editor never loads left out)`);
}

// Run as a script; imported (by a test), it only defines the list
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
