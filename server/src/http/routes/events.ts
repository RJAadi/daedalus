/**
 * SSE events route
 *
 * Every stream is in the app's event stream registry while it is open. Closing
 * the app ends them all with a `shutdown` frame; a change to the secrets ends
 * the ones whose session no longer passes (see eventStreamRegistry.ts).
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { RouteDeps } from '../app.ts';
import type { EventStream } from '../eventStreamRegistry.ts';
import type { ServerEvent } from '../../../../shared/src/types.ts';

const PING_MS = 25_000;

export function register(app: FastifyInstance, deps: RouteDeps): void {
  const { bus, eventStreams } = deps;

  app.addHook('preClose', async () => {
    eventStreams.endAll();
  });

  app.get('/api/events', async (request: FastifyRequest, reply: FastifyReply) => {
    // The secrets may have changed since the onRequest hook checked the session:
    // check again here, where nothing can run between the check and add().
    const session = request.session;
    if (!eventStreams.allows(session)) {
      return reply.status(401).send({ error: 'unauthorized' });
    }

    // Hijack the reply to send SSE manually
    reply.hijack();
    const raw = reply.raw;

    raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      // nginx (and proxies that follow it) would otherwise buffer the stream
      'X-Accel-Buffering': 'no',
    });

    // Send initial comment to establish connection
    raw.write(': connected\n\n');

    const unsubscribe = bus.subscribe((event: ServerEvent) => {
      raw.write(`data: ${JSON.stringify(event)}\n\n`);
    });
    // Each ping checks the session again first, so a stream doesn't outlive it
    // if its expiry timer is late (the timer runs on the monotonic clock, the
    // check on wall time). A stream that fails ends without the ping.
    const ping = setInterval(() => {
      if (eventStreams.allows(session)) {
        raw.write(': ping\n\n');
        return;
      }
      eventStreams.remove(stream);
      stream.end();
    }, PING_MS);

    const stream: EventStream = {
      session,
      end(finalFrame) {
        clearInterval(ping);
        unsubscribe();
        if (finalFrame) raw.write(finalFrame);
        raw.end();
      },
    };
    eventStreams.add(stream);

    raw.on('close', () => {
      clearInterval(ping);
      unsubscribe();
      eventStreams.remove(stream);
    });
  });
}
