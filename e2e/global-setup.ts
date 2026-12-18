/**
 * Before the suite: build the app (`npm run build`, which fetches the pinned
 * draw.io bundle first when it is missing), so the specs never run against
 * a stale build. `E2E_NO_BUILD=1` skips the build for a quick re-run; the
 * suite then only checks that a build and the draw.io bundle are there, and
 * stops with a clear message when one isn't.
 */

import { execSync } from 'node:child_process';
import { missingBuild, ROOT } from './fixtures.ts';

export default function globalSetup(): void {
  if (!process.env.E2E_NO_BUILD) execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
  const missing = missingBuild();
  if (missing) throw new Error(missing);
}
