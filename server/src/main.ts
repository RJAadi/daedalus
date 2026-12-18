/**
 * Server entry point
 */

import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigError, loadConfig, serverTimeZone, systemClock } from './config.ts';
import { openDb, migrate, SchemaTooNewError } from './db/db.ts';
import { seed } from './seed.ts';
import { buildApp } from './http/app.ts';
import { EventBus } from './events.ts';
import { createShutdownHandler } from './shutdown.ts';
import { startScheduler } from './scheduler.ts';

async function main() {
  // Load configuration
  const config = loadConfig(process.env);

  // Ensure data directory exists
  if (!existsSync(config.dataDir)) {
    mkdirSync(config.dataDir, { recursive: true });
  }

  // Open and migrate database
  const dbPath = join(config.dataDir, 'daedalus.db');
  const db = openDb(dbPath);
  migrate(db);

  // Seed initial data (including env passcode if provided)
  await seed(db, systemClock, config.passcode);

  // Event bus
  const bus = new EventBus();

  // Build app; backups and the daily cleanup run at fixed times in the server zone
  const tz = serverTimeZone(config.tz);
  const app = buildApp({ db, bus, config, clock: systemClock, tz });
  const scheduler = startScheduler({ db, dataDir: config.dataDir, clock: systemClock, tz, bus });
  // Before the database closes (shutdown.ts closes the app first)
  app.addHook('onClose', async () => scheduler.stop());

  // Graceful shutdown
  const shutdown = createShutdownHandler({
    app,
    db,
    exit: (code: number) => process.exit(code),
  });

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  // Start listening
  try {
    await app.listen({ port: config.port, host: config.host });
    console.log(`Daedalus listening on http://${config.host}:${config.port}`);
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

main().catch((error) => {
  // A bad setting or a database from a newer version is reported as its one-line message, without a stack trace
  if (error instanceof ConfigError || error instanceof SchemaTooNewError)
    console.error(`Fatal error: ${error.message}`);
  else console.error('Fatal error:', error);
  process.exit(1);
});
