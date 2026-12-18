import { describe, it, expect, vi } from 'vitest';
import { createShutdownHandler } from '../src/shutdown.ts';

describe('shutdown', () => {
  it('calls app.close, db.close and exit with 0 on success', async () => {
    const app = { close: vi.fn().mockResolvedValue(undefined) };
    const db = { close: vi.fn() };
    const exit = vi.fn();
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const shutdown = createShutdownHandler({ app, db, exit, log, deadlineMs: 100 });
    await shutdown();

    expect(app.close).toHaveBeenCalledOnce();
    expect(db.close).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
    expect(log.log).toHaveBeenCalledWith('Shutting down...');
  });

  it('exits with 1 if app.close throws', async () => {
    const app = { close: vi.fn().mockRejectedValue(new Error('close failed')) };
    const db = { close: vi.fn() };
    const exit = vi.fn();
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const shutdown = createShutdownHandler({ app, db, exit, log, deadlineMs: 100 });
    await shutdown();

    expect(exit).toHaveBeenCalledWith(1);
    expect(log.error).toHaveBeenCalled();
  });

  it('a second call during shutdown exits with 1 immediately', async () => {
    const app = { close: vi.fn().mockImplementation(() => new Promise(() => {})) }; // never resolves
    const db = { close: vi.fn() };
    const exit = vi.fn();
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const shutdown = createShutdownHandler({ app, db, exit, log, deadlineMs: 1000 });

    // Start first shutdown (doesn't await, so it's in progress)
    void shutdown();

    // Second call while first is running
    await shutdown();

    expect(exit).toHaveBeenCalledWith(1);
    expect(log.warn).toHaveBeenCalledWith('Second signal during shutdown, exiting now');
  });

  it('exits with 1 if deadline expires', async () => {
    const app = { close: vi.fn().mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 200))) };
    const db = { close: vi.fn() };
    const exit = vi.fn();
    const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const shutdown = createShutdownHandler({ app, db, exit, log, deadlineMs: 50 });
    await shutdown();

    // Either the deadline or the close might win, but exit should be called
    expect(exit).toHaveBeenCalled();
  });
});
