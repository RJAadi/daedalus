/**
 * Fetches the pinned draw.io web app into server/vendor/drawio/<version>/.
 *
 * The pin lives in scripts/drawio.json. The release's draw.war is a zip; its
 * contents minus WEB-INF/ and META-INF/ are the static editor. The download
 * must match the pinned SHA-256. `--record` skips that check and writes the
 * downloaded file's hash into drawio.json instead (use it when bumping the
 * version).
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const root = fileURLToPath(new URL('..', import.meta.url));
const pinFile = join(root, 'scripts', 'drawio.json');
const record = process.argv.includes('--record');

const pin = JSON.parse(await readFile(pinFile, 'utf8'));
const target = join(root, 'server', 'vendor', 'drawio', pin.version);
const shown = relative(root, target);

if (existsSync(join(target, 'index.html'))) {
  console.log(`draw.io ${pin.version} present`);
  process.exit(0);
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

const files = unzipSync(war, {
  filter: (file) => !file.name.startsWith('WEB-INF/') && !file.name.startsWith('META-INF/'),
});

// Unpack beside the target and rename at the end, so an interrupted run never
// leaves a folder that looks complete.
const staging = `${target}.partial`;
await rm(staging, { recursive: true, force: true });
let count = 0;
for (const [name, data] of Object.entries(files)) {
  if (name.endsWith('/')) continue;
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
await rm(target, { recursive: true, force: true });
await rename(staging, target);
console.log(`draw.io ${pin.version} unpacked: ${count} files in ${shown}`);
