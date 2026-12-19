/**
 * Fastify app builder
 */

import Fastify, { errorCodes, type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { ZodError } from 'zod';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UPLOAD_HEADER } from '@daedalus/shared';
import type { DatabaseSync } from '../db/db.ts';
import type { EventBus } from '../events.ts';
import type { Config, TrustProxy, Clock } from '../config.ts';
import { NotFoundError, VersionConflictError } from '../repo/rows.ts';
import { BackupError } from '../backup/backup.ts';
import * as secretsRepo from '../repo/secrets.ts';
import * as settingsRepo from '../repo/settings.ts';
import { validateSession } from './routes/auth.ts';
import { createEventStreamRegistry, type EventStreamRegistry } from './eventStreamRegistry.ts';
import { SESSION_COOKIE_NAME } from '../security/session.ts';
import { hostCheck, hostRefusal } from './hostCheck.ts';
import { isApiPath, registerStatic } from './static.ts';

// Route modules
import * as bootstrapRoute from './routes/bootstrap.ts';
import * as eventsRoute from './routes/events.ts';
import * as settingsRoute from './routes/settings.ts';
import * as authRoute from './routes/auth.ts';
import * as securityRoute from './routes/security.ts';
import * as aboutRoute from './routes/about.ts';
import * as notebooksRoute from './routes/notebooks.ts';
import * as sectionsRoute from './routes/sections.ts';
import * as pagesRoute from './routes/pages.ts';
import * as trashRoute from './routes/trash.ts';
import * as boxesRoute from './routes/boxes.ts';
import * as diagramsRoute from './routes/diagrams.ts';
import * as assetsRoute from './routes/assets.ts';
import * as searchRoute from './routes/search.ts';
import * as backupsRoute from './routes/backups.ts';

export interface AppDeps {
  db: DatabaseSync;
  bus: EventBus;
  config: Config;
  clock: Clock;
  webRoot?: string;
  /** The server zone (TZ, else the host's). */
  tz?: string;
}

/** What route modules get: the app's deps plus what buildApp creates for them. */
export interface RouteDeps extends AppDeps {
  /** The app's open event streams (created here, one per app). */
  eventStreams: EventStreamRegistry;
  /** The server zone (TZ, else the host's). */
  tz: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * The session cookie the session check verified for this request. Null
     * when no passcode is set or the route doesn't require a session.
     */
    session: string | null;
  }
}

/**
 * Fastify's `trustProxy` for a TRUST_PROXY setting. Fastify 5 trusts nothing
 * for a plain number (a hop count can't vouch for the TCP peer), so a hop
 * count becomes the function that trusts the first `hops` hops: the peer is
 * hop 0, then X-Forwarded-For from the right.
 */
function fastifyTrustProxy(trust: TrustProxy): boolean | string[] | ((address: string, hop: number) => boolean) {
  if (typeof trust === 'boolean') return trust;
  if ('hops' in trust) {
    const { hops } = trust;
    return (_address, hop) => hop < hops;
  }
  return trust.addresses;
}

/**
 * The only mutations whose body isn't JSON, as `METHOD /route`: image upload
 * and backup restore (a zip). Each must carry UPLOAD_HEADER: 1 instead (a
 * cross-site page can't send a custom header without a CORS preflight, which
 * this server never grants). The route itself checks its body type.
 */
export const RAW_BODY_ROUTES = new Set(['POST /api/assets', 'POST /api/restore']);

/** How many validation issues a 400 echoes; a huge bad array would otherwise come back issue for issue. */
export const MAX_ISSUES = 20;

/** The first MAX_ISSUES issues, with `truncated: true` when there were more. */
export function cappedIssues(issues: readonly unknown[]): { issues: unknown[]; truncated?: true } {
  return issues.length > MAX_ISSUES
    ? { issues: issues.slice(0, MAX_ISSUES), truncated: true }
    : { issues: [...issues] };
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: false,
    bodyLimit: 6 * 1024 * 1024, // 6 MB
    trustProxy: fastifyTrustProxy(deps.config.trustProxy),
  });

  const tz = deps.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const routeDeps: RouteDeps = {
    ...deps,
    tz,
    eventStreams: createEventStreamRegistry(deps),
  };

  app.decorateRequest('session', null);

  // Cookie support
  app.register(fastifyCookie);

  // Override JSON parser to treat empty body as {}, while preserving prototype-poisoning protection
  const defaultParser = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') {
      done(null, {});
    } else {
      defaultParser(request, body as string, done);
    }
  });

  // No page of another site may frame the app or the API (click-jacking), errors included
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', "frame-ancestors 'none'");
  });

  // Host check (DNS rebinding), before anything else runs: every route, the page and the 404s. Whether a passcode
  // is set is read when a request needs it, since Settings → Security sets and removes it while the server runs.
  // A refused navigation gets the reason as plain text, which the browser shows as it is.
  const allowHost = hostCheck(deps.config, () => secretsRepo.get(deps.db, 'passcode_hash') !== null);
  const refusal = hostRefusal(deps.config);
  app.addHook('onRequest', async (request, reply) => {
    if (allowHost(request.headers.host)) return;
    reply.status(403);
    if (isApiPath(request.url.split('?')[0])) return reply.send({ error: 'invalid_host', message: refusal });
    return reply.type('text/plain; charset=utf-8').header('X-Content-Type-Options', 'nosniff').send(`${refusal}\n`);
  });

  // Add hooks after cookie plugin is ready
  app.after(() => {
    // Auth hook: check session for protected routes when passcode is set
    app.addHook('onRequest', async (request, reply) => {
      const { db, clock } = deps;

      // Read passcode hash once
      const passcodeHash = secretsRepo.get(db, 'passcode_hash');

      // If no passcode, skip auth
      if (!passcodeHash) return;

      // Decide on the matched route pattern, not the raw URL
      const routeUrl = request.routeOptions.url;

      // undefined (404) or static /* is unprotected
      if (!routeUrl || routeUrl === '/*') return;

      // Exempt specific routes
      const exemptRoutes = new Set([
        '/api/health',
        '/api/auth/status',
        '/api/auth/login',
        '/api/auth/logout',
        '/drawio/*',
      ]);

      if (exemptRoutes.has(routeUrl)) return;

      // Require session for all other /api* routes
      if (!routeUrl.startsWith('/api')) return;

      // Validate session
      const cookie = request.cookies[SESSION_COOKIE_NAME];
      const settings = settingsRepo.get(db);
      const isValid =
        cookie !== undefined && validateSession(db, cookie, clock.now(), settings.security.sessionDays);

      if (!isValid) {
        return reply.status(401).send({ error: 'unauthorized' });
      }

      // Routes that outlive the request (event streams) check it again later
      request.session = cookie;
    });

    // CSRF guard: mutations require application/json content-type (always),
    // except the raw-body routes, which require the upload header instead
    app.addHook('onRequest', async (request, reply) => {
      const method = request.method;
      const isMutation = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);

      if (!isMutation) return;

      if (request.routeOptions.url !== undefined && RAW_BODY_ROUTES.has(`${method} ${request.routeOptions.url}`)) {
        if (request.headers[UPLOAD_HEADER.toLowerCase()] !== '1') {
          return reply.status(403).send({ error: 'upload_header_required' });
        }
        return;
      }

      // Check content-type for mutations (exact match)
      const contentType = request.headers['content-type'];
      if (!contentType) {
        return reply.status(415).send({ error: 'unsupported_media_type' });
      }

      const essence = contentType.split(';')[0].trim().toLowerCase();
      if (essence !== 'application/json') {
        return reply.status(415).send({ error: 'unsupported_media_type' });
      }
    });
  });

  // Error handler
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof NotFoundError) {
      reply.status(404).send({ error: 'not_found', message: error.message });
    } else if (error instanceof BackupError) {
      reply
        .status(error.statusCode)
        .send({ error: error.code, message: error.message, ...(error.issues ? cappedIssues(error.issues) : {}) });
    } else if (error instanceof VersionConflictError) {
      reply.status(409).send({ error: 'stale', current: error.current });
    } else if (error instanceof errorCodes.FST_ERR_CTP_BODY_TOO_LARGE) {
      // Over the route's request limit: the same answer as a document or file over its own limit
      reply.status(413).send({ error: 'too_large' });
    } else if (error instanceof ZodError) {
      reply.status(400).send({ error: 'invalid', ...cappedIssues(error.issues) });
    } else if (
      error &&
      typeof error === 'object' &&
      'validation' in error
    ) {
      // Fastify validation error
      reply
        .status(400)
        .send({ error: 'invalid', message: error instanceof Error ? error.message : 'Validation failed' });
    } else if (
      error &&
      typeof error === 'object' &&
      'statusCode' in error &&
      typeof (error as any).statusCode === 'number'
    ) {
      // Error with custom status code: service errors with stable codes send only the code
      const code = stableCode(error);
      if (code) {
        reply.status((error as any).statusCode).send({ error: code });
      } else {
        reply.status((error as any).statusCode).send({
          error: 'error',
          message: error instanceof Error ? error.message : 'An error occurred',
        });
      }
    } else {
      console.error('Unhandled error:', error);
      reply.status(500).send({ error: 'internal_error' });
    }
  });

  // Health check
  app.get('/api/health', async () => {
    return { ok: true, version: deps.config.version };
  });

  // Register route modules
  authRoute.register(app, routeDeps);
  securityRoute.register(app, routeDeps);
  bootstrapRoute.register(app, routeDeps);
  eventsRoute.register(app, routeDeps);
  settingsRoute.register(app, routeDeps);
  aboutRoute.register(app, routeDeps);
  notebooksRoute.register(app, routeDeps);
  sectionsRoute.register(app, routeDeps);
  pagesRoute.register(app, routeDeps);
  trashRoute.register(app, routeDeps);
  boxesRoute.register(app, routeDeps);
  diagramsRoute.register(app, routeDeps);
  assetsRoute.register(app, routeDeps);
  searchRoute.register(app, routeDeps);
  backupsRoute.register(app, routeDeps);

  // Static file serving (SPA and draw.io)
  const webRoot = deps.webRoot || getDefaultWebRoot();
  registerStatic(app, webRoot);

  return app;
}

/**
 * The error's own code when it is one of ours (lowercase snake case, such as
 * `hold_in_past`). Node and Fastify codes (`ERR_…`, `FST_…`, `ENOENT`) are
 * upper case, so they never reach the client as a code.
 */
function stableCode(error: object): string | null {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[a-z][a-z0-9_]*$/.test(code) ? code : null;
}

/**
 * The built web app beside this file's directory. From the bundle in
 * server/dist that is server/public, where the build puts it. Under tsx (npm
 * run dev) this file is in server/src/http, so it is server/src/public, which
 * doesn't exist: static serving is skipped, and Vite's dev server serves the app.
 */
function getDefaultWebRoot(): string {
  const thisFile = fileURLToPath(import.meta.url);
  const thisDir = dirname(thisFile);
  return join(thisDir, '..', 'public');
}
