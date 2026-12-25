/**
 * Matching service route validation tests (backlog A6). No network, no DB:
 * `app.inject` against a stub broker. The service has no user-facing routes
 * yet; the only inputs are the two drain routes' query strings and the probes.
 *
 * Behavior notes (documented from running the code, not "fixed"):
 * - Query values go through `z.coerce.number()`, so an empty value (`limit=`)
 *   coerces to 0 and fails the minimum (400), rather than being treated as absent.
 * - A repeated key (`limit=1&limit=2`) arrives as an array, coerces to NaN, and is
 *   rejected with 400.
 * - Unknown query keys are silently stripped (the schema is not `.strict()`), so
 *   `foo=1` is accepted and ignored.
 * - On the drain routes the "no drainable broker" 409 is raised before the query
 *   is validated; this file always uses a drainable stub so it is not exercised here.
 * - A text/plain POST body is accepted by Fastify's default parser and ignored;
 *   see the body tests below for the malformed JSON result.
 */
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { type DrainableBroker, type DrainOptions } from '@atlas/messaging';
import { createSilentLogger } from '@atlas/utils';
import { buildApp } from '../src/app.js';
import { loadMatchingServiceEnv } from '../src/env.js';

const SECRET = 'cron-secret-for-tests-0123456789';
// Nothing listens on port 1; these routes never reach the database, and /health sees it as down.
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_route_validation';
const AUTH = { authorization: `Bearer ${SECRET}` };

type StubBroker = DrainableBroker & { calls: DrainOptions[] };

function stubBroker(healthy = true): StubBroker {
  const calls: DrainOptions[] = [];
  return {
    calls,
    publish: async () => undefined,
    subscribe: async (options) => ({ consumer: options.consumer, stop: async () => undefined }),
    isHealthy: () => healthy,
    close: async () => undefined,
    drain: async (options) => {
      calls.push(options ?? {});
      return { processed: 2, failed: 1, dead: 0, purged: 3 };
    },
  };
}

const opened: Array<{ app: FastifyInstance; handle: DatabaseHandle }> = [];

function build(
  broker: DrainableBroker,
  envOverrides: Record<string, string | undefined> = { CRON_SECRET: SECRET },
): FastifyInstance {
  const env = loadMatchingServiceEnv({
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    PORT: '4004',
    LOG_LEVEL: 'fatal',
    ...envOverrides,
  });
  const handle = createDatabase({ url: env.DATABASE_URL });
  const app = buildApp({
    db: handle.db,
    sql: handle.sql,
    env,
    logger: createSilentLogger(),
    broker,
  });
  opened.push({ app, handle });
  return app;
}

afterEach(async () => {
  for (const { app, handle } of opened.splice(0)) {
    await app.close();
    await handle.close();
  }
});

interface ErrorBody {
  error: { code: string; message: string; request_id: string; details?: Array<{ path: string; message: string }> };
}

function expectEnvelope(body: ErrorBody, code: string): void {
  expect(body.error.code).toBe(code);
  expect(typeof body.error.message).toBe('string');
  expect(body.error.message.length).toBeGreaterThan(0);
  expect(body.error.request_id).toMatch(/^[0-9a-f-]{36}$/);
}

const PATHS = ['/internal/drain', '/internal/matching/drain'] as const;
const METHODS = ['GET', 'POST'] as const;
const COMBOS = PATHS.flatMap((path) => METHODS.map((method) => [method, path] as const));

describe.each(COMBOS)('%s %s query validation', (method, path) => {
  const call = (app: FastifyInstance, query: string) =>
    app.inject({ method, url: query === '' ? path : `${path}?${query}`, headers: AUTH });

  it('uses a 20s budget and no limit by default', async () => {
    const broker = stubBroker();
    const response = await call(build(broker), '');
    expect(response.statusCode).toBe(200);
    expect(broker.calls).toEqual([{ budgetMs: 20_000, limit: undefined }]);
  });

  it.each([
    ['limit=1', { budgetMs: 20_000, limit: 1 }],
    ['limit=1000', { budgetMs: 20_000, limit: 1000 }],
    ['budget_ms=100', { budgetMs: 100, limit: undefined }],
    ['budget_ms=25000', { budgetMs: 25_000, limit: undefined }],
    ['limit=1000&budget_ms=25000', { budgetMs: 25_000, limit: 1000 }],
  ])('passes the boundary %s through exactly', async (query, expected) => {
    const broker = stubBroker();
    const response = await call(build(broker), query);
    expect(response.statusCode).toBe(200);
    expect(broker.calls).toEqual([expected]);
  });

  it.each([
    'limit=0',
    'limit=1001',
    'limit=-1',
    'limit=1.5',
    'limit=abc',
    'limit=',
  ])('rejects %s with a VALIDATION_ERROR on limit', async (query) => {
    const broker = stubBroker();
    const response = await call(build(broker), query);
    expect(response.statusCode).toBe(400);
    const body = response.json<ErrorBody>();
    expectEnvelope(body, 'VALIDATION_ERROR');
    expect(body.error.details?.map((d) => d.path)).toEqual(['limit']);
    expect(broker.calls).toHaveLength(0);
  });

  it.each([
    'budget_ms=99',
    'budget_ms=25001',
    'budget_ms=1e9',
    'budget_ms=abc',
    'budget_ms=12.5',
  ])('rejects %s with a VALIDATION_ERROR on budget_ms', async (query) => {
    const broker = stubBroker();
    const response = await call(build(broker), query);
    expect(response.statusCode).toBe(400);
    const body = response.json<ErrorBody>();
    expectEnvelope(body, 'VALIDATION_ERROR');
    expect(body.error.details?.map((d) => d.path)).toEqual(['budget_ms']);
    expect(broker.calls).toHaveLength(0);
  });

  it('reports both fields when both are invalid', async () => {
    const broker = stubBroker();
    const response = await call(build(broker), 'limit=0&budget_ms=99');
    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error.details?.map((d) => d.path).sort()).toEqual(['budget_ms', 'limit']);
    expect(broker.calls).toHaveLength(0);
  });

  it('rejects a repeated key (it arrives as an array)', async () => {
    const broker = stubBroker();
    const response = await call(build(broker), 'limit=1&limit=2');
    expect(response.statusCode).toBe(400);
    const body = response.json<ErrorBody>();
    expectEnvelope(body, 'VALIDATION_ERROR');
    expect(body.error.details?.map((d) => d.path)).toEqual(['limit']);
    expect(broker.calls).toHaveLength(0);
  });

  it('ignores unknown query keys', async () => {
    const broker = stubBroker();
    const response = await call(build(broker), 'foo=1');
    expect(response.statusCode).toBe(200);
    expect(broker.calls).toEqual([{ budgetMs: 20_000, limit: undefined }]);
  });

  it('checks auth before validation: missing and invalid bearer give 401 with an invalid query', async () => {
    const broker = stubBroker();
    const app = build(broker);
    for (const headers of [undefined, { authorization: 'Bearer wrong' }, { authorization: `Basic ${SECRET}` }]) {
      const response = await app.inject({
        method,
        url: `${path}?limit=0&budget_ms=1`,
        ...(headers === undefined ? {} : { headers }),
      });
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expectEnvelope(response.json<ErrorBody>(), 'UNAUTHENTICATED');
    }
    expect(broker.calls).toHaveLength(0);
  });

  it('answers 503 before validating when CRON_SECRET is not configured', async () => {
    const broker = stubBroker();
    const app = build(broker, {});
    for (const headers of [undefined, AUTH]) {
      const response = await app.inject({
        method,
        url: `${path}?limit=0`,
        ...(headers === undefined ? {} : { headers }),
      });
      expect(response.statusCode).toBe(503);
      expectEnvelope(response.json<ErrorBody>(), 'UPSTREAM_UNAVAILABLE');
    }
    expect(broker.calls).toHaveLength(0);
  });
});

describe('POST body handling on the drain routes', () => {
  it('rejects malformed JSON with a 400 in the standard envelope', async () => {
    const broker = stubBroker();
    const response = await build(broker).inject({
      method: 'POST',
      url: '/internal/drain',
      headers: { ...AUTH, 'content-type': 'application/json' },
      payload: '{"limit": ',
    });
    expect(response.statusCode).toBe(400);
    expectEnvelope(response.json<ErrorBody>(), 'VALIDATION_ERROR');
    expect(broker.calls).toHaveLength(0);
  });

  it('accepts a text/plain body and ignores it', async () => {
    const broker = stubBroker();
    const response = await build(broker).inject({
      method: 'POST',
      url: '/internal/drain',
      headers: { ...AUTH, 'content-type': 'text/plain' },
      payload: 'limit=1',
    });
    expect(response.statusCode).toBe(200);
    expect(broker.calls).toEqual([{ budgetMs: 20_000, limit: undefined }]);
  });
});

describe('probes and unknown routes', () => {
  it('/health reports degraded with 503 when the database is unreachable', async () => {
    const response = await build(stubBroker()).inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: 'degraded',
      service: 'matching-service',
      checks: { database: 'fail', broker: 'ok' },
    });
  });

  it('/health marks an unhealthy broker as failed', async () => {
    const response = await build(stubBroker(false)).inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: 'degraded',
      checks: { database: 'fail', broker: 'fail' },
    });
  });

  it('/metrics serves text', async () => {
    const response = await build(stubBroker()).inject({ method: 'GET', url: '/metrics' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/plain/);
    expect(response.body.length).toBeGreaterThan(0);
  });

  it.each([
    ['GET', '/nope'],
    ['GET', '/internal/other/drain'],
    ['DELETE', '/internal/drain'],
    ['DELETE', '/internal/matching/drain'],
    ['POST', '/health'],
  ])('%s %s answers 404 NOT_FOUND in the standard envelope', async (method, url) => {
    const response = await build(stubBroker()).inject({
      method: method as 'GET' | 'POST' | 'DELETE',
      url,
      headers: AUTH,
    });
    expect(response.statusCode).toBe(404);
    expectEnvelope(response.json<ErrorBody>(), 'NOT_FOUND');
  });
});
