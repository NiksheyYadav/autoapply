import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import { ZodError } from 'zod';
import type { TokenVerifierConfig } from '@atlas/auth-kit';
import { parseCorsOrigins } from '@atlas/config';
import type { Database } from '@atlas/db';
import type { StorageDriver } from '@atlas/storage';
import type { ErrorCode } from '@atlas/types';
import { isAppError, newUuid, toAppError, type Logger } from '@atlas/utils';
import {
  createMetricsRegistry,
  metricsRoute,
  registerHttpMetrics,
  registerIsoTimestamps,
  registerRateLimitedRoutes,
} from '@atlas/observability';
import type { AuthServiceEnv } from './env.js';
import { deleteAccountRoute } from './http/routes/delete-account.js';
import { contactRoutes } from './http/routes/contact.js';
import { earlyAccessRoutes } from './http/routes/early-access.js';
import { exportAccountRoute } from './http/routes/export-account.js';
import { healthRoute } from './http/routes/health.js';
import { meRoute } from './http/routes/me.js';
import type { OwnerNotifier } from './lib/owner-notify.js';
import type { ExportLimits } from './lib/export-budget.js';

export interface AppDeps {
  db: Database;
  sql: postgres.Sql;
  env: AuthServiceEnv;
  logger: Logger;
  tokenVerifier: TokenVerifierConfig;
  /** Where resume files live; account deletion removes the caller's. */
  storage: StorageDriver;
  /** Size bounds for the account export. Tests shrink them; production uses the defaults. */
  exportLimits?: ExportLimits;
  /**
   * Emails the owner about new early-access sign-ups and forwards contact-form messages. Absent (the
   * default) means no email is sent and the contact form answers 503.
   */
  ownerNotifier?: OwnerNotifier;
}

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  400: 'VALIDATION_ERROR',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    // Pino's Logger type and Fastify's FastifyBaseLogger disagree on a couple
    // of structural details even though pino is exactly what Fastify expects
    // here at runtime; the cast avoids that mismatch poisoning every route's
    // inferred types below.
    loggerInstance: deps.logger as unknown as FastifyBaseLogger,
    bodyLimit: deps.env.BODY_LIMIT_BYTES,
    // Deployed behind an ingress/load balancer (docs/07) — trust its forwarded IP.
    trustProxy: true,
    genReqId: () => newUuid(),
  });

  void app.register(cors, {
    origin: parseCorsOrigins(deps.env.CORS_ORIGINS),
    // The plugin's default is GET, HEAD and POST: without DELETE here a browser's preflight for
    // DELETE /v1/auth/me is refused whenever the web app and this API are on different origins.
    methods: ['GET', 'HEAD', 'POST', 'DELETE'],
  });

  const metrics = createMetricsRegistry('auth-service');
  registerHttpMetrics(app, metrics);
  registerIsoTimestamps(app);

  app.setErrorHandler((error: FastifyError | ZodError, request, reply) => {
    if (error instanceof ZodError) {
      reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request failed validation',
          request_id: request.id,
          details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        },
      });
      return;
    }

    if (isAppError(error)) {
      reply.status(error.statusCode).send(error.toResponse(request.id));
      return;
    }

    // Fastify's own request-parsing errors (malformed JSON, oversized body,
    // a tripped rate limiter) already carry the right HTTP status.
    const fastifyStatus = (error as { statusCode?: number }).statusCode;
    if (fastifyStatus !== undefined && fastifyStatus >= 400 && fastifyStatus < 500) {
      reply.status(fastifyStatus).send({
        error: {
          code: STATUS_TO_CODE[fastifyStatus] ?? 'VALIDATION_ERROR',
          message: error.message,
          request_id: request.id,
        },
      });
      return;
    }

    request.log.error({ err: error }, 'unhandled error');
    const appError = toAppError(error);
    reply.status(appError.statusCode).send(appError.toResponse(request.id));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({
      error: { code: 'NOT_FOUND', message: 'Route not found', request_id: request.id },
    });
  });

  // Probes are scraped by infrastructure and stay outside the rate limiter.
  healthRoute(app, deps);
  metricsRoute(app, metrics);

  // Everything else is declared inside the rate-limited scope: see registerRateLimitedRoutes for
  // why routes declared on `app` right after registering the plugin would not be limited.
  registerRateLimitedRoutes(
    app,
    {
      plugin: rateLimit,
      settings: { max: deps.env.RATE_LIMIT_MAX, timeWindow: deps.env.RATE_LIMIT_WINDOW },
      // The two account-privacy routes get their own, smaller budgets (the delete one the smallest).
      routeLimits: {
        'GET /v1/auth/me/export': {
          max: deps.env.PRIVACY_EXPORT_RATE_LIMIT_MAX,
          timeWindow: deps.env.PRIVACY_RATE_LIMIT_WINDOW,
        },
        'DELETE /v1/auth/me': {
          max: deps.env.PRIVACY_DELETE_RATE_LIMIT_MAX,
          timeWindow: deps.env.PRIVACY_RATE_LIMIT_WINDOW,
        },
        // The public early-access routes: anyone can call them, so each address gets a small budget.
        'POST /v1/auth/early-access': {
          max: deps.env.EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX,
          timeWindow: deps.env.EARLY_ACCESS_RATE_LIMIT_WINDOW,
        },
        'GET /v1/auth/early-access/:code': {
          max: deps.env.EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX,
          timeWindow: deps.env.EARLY_ACCESS_RATE_LIMIT_WINDOW,
        },
        // The public contact form: every message becomes an email to the owner, so the budget is small.
        'POST /v1/auth/contact': {
          max: deps.env.CONTACT_RATE_LIMIT_MAX,
          timeWindow: deps.env.CONTACT_RATE_LIMIT_WINDOW,
        },
      },
    },
    (api) => {
      meRoute(api, deps);
      exportAccountRoute(api, deps);
      deleteAccountRoute(api, deps);
      earlyAccessRoutes(api, deps);
      contactRoutes(api, deps);
    },
  );

  return app;
}
