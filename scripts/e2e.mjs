/**
 * `npm run e2e`: builds the app, runs the suite (everything but
 * perf.spec.ts), then the performance budgets on their own, on one worker
 * with nothing else running, whatever the suite's result. Fails when the
 * build, the suite or the budgets fail. Arguments go to both runs (a filter
 * that leaves one of them without tests is fine). `E2E_NO_BUILD=1` skips the
 * build, as for a plain `playwright test`.
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);

function run(command, commandArgs, env = {}) {
  const done = spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  return done.status ?? 1;
}

if (!process.env.E2E_NO_BUILD && run('npm', ['run', 'build']) !== 0) process.exit(1);

// Built once above: each run's global setup only checks the build is there
const playwright = (extra) => run('npx', ['playwright', 'test', ...extra, '--pass-with-no-tests', ...args], { E2E_NO_BUILD: '1' });
const suite = playwright(['--project=chromium']);
const perf = playwright(['--project=perf', '--no-deps', '--workers=1']);
process.exit(suite || perf);
