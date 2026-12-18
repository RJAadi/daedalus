import { describe, it, expect } from 'vitest';
import { makeApp, openStream } from './helpers.ts';
import { seed } from '../src/seed.ts';

describe('events shutdown', () => {
  it('a stream receives the shutdown frame on app close', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock);

    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    const stream = await openStream(port);
    expect(stream.text).toContain(': connected');

    // Close the app (triggers shutdown frame), then its database and data dir
    await close();

    // Stream should receive shutdown frame
    await stream.receive('event: shutdown');
    expect(stream.text).toContain('event: shutdown');
    expect(stream.text).toContain('data: {}');

    // Wait for stream to end
    await stream.ended.catch(() => {}); // May already be ended
  });
});
