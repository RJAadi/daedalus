/**
 * Graceful shutdown with a hard deadline (main.ts wires it to SIGTERM and SIGINT).
 */

export interface ShutdownDeps {
  app: { close(): Promise<void> };
  db: { close(): void };
  exit: (code: number) => void;
  log?: Pick<Console, 'log' | 'warn' | 'error'>;
  /** How long close may take before the process exits with 1. */
  deadlineMs?: number;
}

/**
 * Returns the signal handler. The first call closes the app, closes the
 * database and exits with 0 (1 if any step throws). If that hasn't finished
 * within `deadlineMs`, it exits with 1. A call while shutdown is under way
 * exits with 1 at once. `exit` is called at most once.
 */
export function createShutdownHandler({
  app,
  db,
  exit,
  log = console,
  deadlineMs = 5000,
}: ShutdownDeps): () => Promise<void> {
  let shuttingDown = false;
  let exited = false;
  const exitOnce = (code: number) => {
    if (exited) return;
    exited = true;
    exit(code);
  };

  return async function shutdown(): Promise<void> {
    if (shuttingDown) {
      log.warn('Second signal during shutdown, exiting now');
      exitOnce(1);
      return;
    }
    shuttingDown = true;
    log.log('Shutting down...');

    const deadline = setTimeout(() => {
      log.warn(`Shutdown did not finish within ${deadlineMs} ms, exiting`);
      exitOnce(1);
    }, deadlineMs);
    // A clean shutdown exits on its own; the timer must not hold the process open.
    deadline.unref();

    let code = 0;
    try {
      await app.close();
      db.close();
    } catch (error) {
      log.error('Error during shutdown:', error);
      code = 1;
    } finally {
      clearTimeout(deadline);
    }
    exitOnce(code);
  };
}
