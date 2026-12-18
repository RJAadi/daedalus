/**
 * Bootstrap route: initial data load
 */

import type { FastifyInstance } from 'fastify';
import type { RouteDeps } from '../app.ts';
import type { Bootstrap } from '../../../../shared/src/types.ts';
import * as notebooksRepo from '../../repo/notebooks.ts';
import * as sectionsRepo from '../../repo/sections.ts';
import * as pagesRepo from '../../repo/pages.ts';
import * as settingsRepo from '../../repo/settings.ts';
import * as secretsRepo from '../../repo/secrets.ts';
import { isLoopbackBind } from '../hostCheck.ts';
import { getDrawioVersion } from '../static.ts';

export function register(app: FastifyInstance, deps: RouteDeps): void {
  app.get('/api/bootstrap', async () => {
    const { db, clock, config } = deps;

    // Get all live (non-deleted) items
    const notebooks = notebooksRepo.list(db);
    const sections = sectionsRepo.list(db);
    const pages = pagesRepo.list(db);

    // Determine auth status
    const passcodeHash = secretsRepo.get(db, 'passcode_hash');
    const required = passcodeHash !== null;

    // Exposed without passcode: listening beyond this machine with no passcode
    const exposedWithoutPasscode = !isLoopbackBind(config.host) && !required;

    const bootstrap: Bootstrap = {
      serverTime: new Date(clock.now()).toISOString(),
      version: deps.config.version,
      drawioVersion: getDrawioVersion(),
      notebooks,
      sections,
      pages,
      settings: settingsRepo.get(db),
      auth: {
        required,
        exposedWithoutPasscode,
      },
    };

    return bootstrap;
  });
}
