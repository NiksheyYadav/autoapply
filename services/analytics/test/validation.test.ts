import { randomUUID } from 'node:crypto';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTokenVerifierConfig } from '@atlas/auth-kit';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { createBroker, type DrainableBroker, type DrainOptions, type EventBroker } from '@atlas/messaging';
import { createSilentLogger } from '@atlas/utils';
import { buildApp } from '../src/app.js';
import { loadAnalyticsServiceEnv } from '../src/env.js';

/**
 * Schema-validation tests for the public routes of analytics-service (backlog A6). No database:
 * nothing listens on port 1, so every request below must be answered before it needs one. A request
 * that reaches the database comes back as 503 UPSTREAM_UNAVAILABLE; the tests that expect 503 do so
 * on purpose, to prove that authentication, the role check, the organization check and the query
 * validation passed and the database was next.
 *
 * The service has one user route, GET /v1/analytics/summary, with one query parameter (`days`) and
 * no body or path parameter. The two drain routes have their own happy-path tests in
 * drain-route.test.ts; only the query validation and the order of checks are added here.
 *
 * Observed behaviour worth knowing (asserted below; none of it was changed):
 * - The Bearer scheme is matched case-sensitively: `bearer <token>` is 401 "Missing bearer token"
 *   (RFC 7235 says schemes are case-insensitive). Same gap as services/auth (A4), applications,
 *   referrals and learning.
 * - Summary check order: 401 (auth), 403 (role is not admin or owner), 400 (no organization), then
 *   the `days` query (400), then the database (503 here). The role and the organization come from
 *   the token claims (app_metadata.role and app_metadata.org_id), not from a database lookup, so a
 *   non-admin with a bad query gets 403, not 400, and the database is never touched for them.
 * - A missing role (null) is 403 like any non-admin role. An admin or owner without an organization
 *   is 400 VALIDATION_ERROR "not attached to an organization" with no `details`, even when the
 *   query is also bad (the organization check runs before the query is parsed).
 * - `days` is z.coerce.number().int().min(1).max(90).default(30): absent means 30, but an empty
 *   value ("days=") coerces to 0 and is rejected by the minimum, not treated as absent; "abc"
 *   becomes NaN and is rejected; a repeated key becomes an array, coerces to NaN, and is rejected.
 *   Unknown keys are ignored. Number() also accepts "1e1" (10 days) and "0x10" (16 days), and
 *   "007" is 7.
 * - The body of a GET is ignored (no schema). An unknown query key is ignored.
 * - The 200 response needs a database. It is only covered here with a stubbed query builder (an
 *   empty result and a two-row result). The real SQL (organization scoping, the `since` cutoff and
 *   the grouping by event type) is not exercised.
 * - The drain routes and /health and /metrics are declared outside the rate limiter; only the
 *   summary route is throttled.
 * - Drain check order: 503 (CRON_SECRET unset), 401 (bad credentials), 409 (broker not drainable),
 *   and only then query validation (400). So a bad query on a memory broker is 409, not 400.
 * - Zod paths are joined with "."; both bad drain parameters are reported, limit first.
 */

const SUPABASE_URL = 'https://test-project.supabase.co';
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_validation';
const VALIDATION_MESSAGE = 'Request failed validation';
const FORBIDDEN_MESSAGE = 'Only org admins/owners can view analytics';
const NO_ORG_MESSAGE = 'This account is not attached to an organization';
const CRON_SECRET = 'cron-secret-for-tests-0123456789';
const SUMMARY = '/v1/analytics/summary';
const DAY_MS = 24 * 60 * 60 * 1000;

interface SignOptions {
  readonly sub?: string;
  readonly issuer?: string;
  readonly audience?: string;
  readonly expiresAt?: number;
  readonly role?: unknown;
  readonly org?: unknown;
}

type StubBroker = DrainableBroker & { calls: DrainOptions[] };

function stubBroker(): StubBroker {
  const calls: DrainOptions[] = [];
  return {
    calls,
    publish: async () => undefined,
    subscribe: async (options) => ({ consumer: options.consumer, stop: async () => undefined }),
    isHealthy: () => true,
    close: async () => undefined,
    drain: async (options) => {
      calls.push(options ?? {});
      return { processed: 0, failed: 0, dead: 0, purged: 0 };
    },
  };
}

describe('analytics-service schema validation on public routes', () => {
  const opened: Array<{ app: FastifyInstance; handle: DatabaseHandle }> = [];
  let app: FastifyInstance;
  let sign: (options?: SignOptions) => Promise<string>;
  let counter = 0;
  const orgId = randomUUID();

  /** A query builder that answers the summary select with the given rows. */
  const rowsStub = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {};
    for (const step of ['select', 'from', 'where']) chain[step] = () => chain;
    chain.groupBy = async () => rows;
    return chain;
  };

  /** A database whose every use fails the test. */
  const forbiddenDb = () => {
    const select = vi.fn(() => {
      throw new Error('database must not be used');
    });
    return { select };
  };

  function open(
    broker: EventBroker,
    envOverrides: Record<string, string | undefined> = {},
    dbOverride?: unknown,
  ): FastifyInstance {
    const env = loadAnalyticsServiceEnv({
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PORT: '4010',
      SUPABASE_URL,
      LOG_LEVEL: 'fatal',
      RATE_LIMIT_MAX: '100000',
      ...envOverrides,
    });
    const handle = createDatabase({ url: env.DATABASE_URL });
    const instance = buildApp({
      db: (dbOverride ?? handle.db) as typeof handle.db,
      sql: handle.sql,
      env,
      logger: createSilentLogger(),
      broker,
      tokenVerifier: createTokenVerifierConfig(env),
    });
    opened.push({ app: instance, handle });
    return instance;
  }

  const memoryBroker = () => createBroker({ driver: 'memory', logger: createSilentLogger() });

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'ES256';
    jwk.use = 'sig';
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    sign = (options = {}) => {
      const appMetadata: Record<string, unknown> = {};
      appMetadata.role = 'role' in options ? options.role : 'admin';
      appMetadata.org_id = 'org' in options ? options.org : orgId;
      return new SignJWT({ session_id: randomUUID(), email: 'validation@example.com', app_metadata: appMetadata })
        .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
        .setSubject(options.sub ?? randomUUID())
        .setIssuer(options.issuer ?? `${SUPABASE_URL}/auth/v1`)
        .setAudience(options.audience ?? 'authenticated')
        .setIssuedAt()
        .setExpirationTime(options.expiresAt ?? Math.floor(Date.now() / 1000) + 900)
        .sign(privateKey);
    };

    app = open(memoryBroker());
    await app.ready();
  });

  afterAll(async () => {
    for (const { app: instance, handle } of opened.splice(0)) {
      await instance.close();
      await handle.close();
    }
  });

  /** Every request gets its own client address so the rate limiter never interferes. */
  function request(options: InjectOptions & { headers?: Record<string, string> }, target: FastifyInstance = app) {
    counter += 1;
    return target.inject({
      ...options,
      headers: { 'x-forwarded-for': `10.8.${(counter >> 8) & 255}.${counter & 255}`, ...options.headers },
    });
  }

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const jsonHeaders = (token: string) => ({ ...bearer(token), 'content-type': 'application/json' });
  const summary = async (options: SignOptions, query = '', target: FastifyInstance = app) =>
    request({ method: 'GET', url: `${SUMMARY}${query === '' ? '' : `?${query}`}`, headers: bearer(await sign(options)) }, target);

  interface ErrorBody {
    error: { code: string; message: string; request_id: string; details?: Array<{ path: string; message: string }> };
  }

  /** The standard envelope, with no stack, driver or connection text in it. */
  function expectEnvelope(res: { statusCode: number; body: string; json: () => unknown }, status: number, code: string, paths?: readonly string[]) {
    expect(res.statusCode).toBe(status);
    const body = res.json() as ErrorBody;
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error).toMatchObject({ code, message: expect.any(String), request_id: expect.any(String) });
    expect(body.error.request_id.length).toBeGreaterThan(0);
    if (paths !== undefined) {
      expect((body.error.details ?? []).map((d) => d.path)).toEqual(paths);
    }
    expect(res.body).not.toMatch(/\bat \S+ \(|node_modules|postgres|ECONNREFUSED|127\.0\.0\.1|stack/i);
  }

  const detail = (res: { json: () => unknown }, index = 0) => (res.json() as ErrorBody).error.details?.[index]?.message;
  const message = (res: { json: () => unknown }) => (res.json() as ErrorBody).error.message;

  // --- GET /v1/analytics/summary: authentication ------------------------------------------------

  describe(`GET ${SUMMARY} authentication`, () => {
    const send = (authorization?: string) =>
      request({ method: 'GET', url: SUMMARY, headers: authorization === undefined ? {} : { authorization } });

    it.each([
      ['no Authorization header', undefined],
      ['a Basic scheme', 'Basic x'],
      ['"Bearer" with no token', 'Bearer'],
      ['"Bearer " with an empty token', 'Bearer '],
      ['a lowercase scheme', 'bearer abc'],
    ])('answers 401 UNAUTHENTICATED for %s', async (_what, header) => {
      const res = await send(header);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(message(res)).toBe('Missing bearer token');
    });

    it('answers 401 for a token that is not a JWT', async () => {
      const res = await send('Bearer garbage');
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(message(res)).toBe('Access token is invalid');
    });

    it('answers 401 for the wrong audience', async () => {
      const res = await send(`Bearer ${await sign({ audience: 'anon' })}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(message(res)).toBe('Access token is invalid');
    });

    it('answers 401 for the wrong issuer', async () => {
      const res = await send(`Bearer ${await sign({ issuer: 'https://other-project.supabase.co/auth/v1' })}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(message(res)).toBe('Access token is invalid');
    });

    it('answers 401 for an expired token', async () => {
      const res = await send(`Bearer ${await sign({ expiresAt: Math.floor(Date.now() / 1000) - 60 })}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(message(res)).toBe('Access token has expired');
    });

    it.each([
      ['a sub that is not a uuid', { sub: 'not-a-uuid' }],
      ['a role that is not a known role', { role: 'superuser' }],
      ['an org_id that is not a uuid', { org: 'not-a-uuid' }],
    ] as const)('answers 401 "invalid shape" for %s', async (_what, options) => {
      const res = await send(`Bearer ${await sign(options)}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(message(res)).toBe('Access token has an invalid shape');
    });

    it('answers 401, not 403 or 400, for a bad query and a body with no token', async () => {
      const res = await request({ method: 'GET', url: `${SUMMARY}?days=0`, payload: '{"x":1}', headers: { 'content-type': 'application/json' } });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });
  });

  // --- GET /v1/analytics/summary: check order -------------------------------------------------

  describe(`GET ${SUMMARY} check order`, () => {
    it.each(['member', 'student', 'recruiter', null] as const)('is 403 FORBIDDEN for role %s, with no details', async (role) => {
      const res = await summary({ role });
      expectEnvelope(res, 403, 'FORBIDDEN');
      expect(message(res)).toBe(FORBIDDEN_MESSAGE);
      expect(res.json().error.details).toBeUndefined();
    });

    it('never touches the database for a non-admin', async () => {
      const db = forbiddenDb();
      const guarded = open(memoryBroker(), {}, db);
      await guarded.ready();
      for (const role of ['member', 'student', 'recruiter', null]) {
        expectEnvelope(await summary({ role }, '', guarded), 403, 'FORBIDDEN');
      }
      expect(db.select).not.toHaveBeenCalled();
    });

    it('is 403 for a member with a bad query (the role check runs before the query)', async () => {
      const res = await summary({ role: 'member' }, 'days=0');
      expectEnvelope(res, 403, 'FORBIDDEN');
    });

    it('is 403 for a member with no organization', async () => {
      expectEnvelope(await summary({ role: 'member', org: null }), 403, 'FORBIDDEN');
    });

    it.each(['admin', 'owner'] as const)('is 400 VALIDATION_ERROR for %s with no organization, with no details', async (role) => {
      const res = await summary({ role, org: null });
      expectEnvelope(res, 400, 'VALIDATION_ERROR');
      expect(message(res)).toBe(NO_ORG_MESSAGE);
      expect(res.json().error.details).toBeUndefined();
    });

    it.each(['admin', 'owner'] as const)('is 400 not-attached for %s with no organization even with a bad query', async (role) => {
      const res = await summary({ role, org: null }, 'days=0');
      expectEnvelope(res, 400, 'VALIDATION_ERROR');
      expect(message(res)).toBe(NO_ORG_MESSAGE);
      expect(res.json().error.details).toBeUndefined();
    });

    it('never touches the database for an admin with no organization', async () => {
      const db = forbiddenDb();
      const guarded = open(memoryBroker(), {}, db);
      await guarded.ready();
      expectEnvelope(await summary({ role: 'admin', org: null }, '', guarded), 400, 'VALIDATION_ERROR');
      expect(db.select).not.toHaveBeenCalled();
    });

    it.each(['admin', 'owner'] as const)('reaches the database for %s with an organization (503 UPSTREAM_UNAVAILABLE: nothing listens on port 1)', async (role) => {
      expectEnvelope(await summary({ role }), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('answers 200 with no events for an admin when the database has no rows (stubbed query builder)', async () => {
      const stubbed = open(memoryBroker(), {}, rowsStub([]));
      await stubbed.ready();
      const before = Date.now();
      const res = await summary({ role: 'admin' }, '', stubbed);
      const after = Date.now();
      expect(res.statusCode).toBe(200);
      const body = res.json() as { organization_id: string; since: string; events: unknown[] };
      expect(Object.keys(body)).toEqual(['organization_id', 'since', 'events']);
      expect(body.organization_id).toBe(orgId);
      expect(body.events).toEqual([]);
      expect(body.since).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      const since = Date.parse(body.since);
      expect(since).toBeGreaterThanOrEqual(before - 30 * DAY_MS);
      expect(since).toBeLessThanOrEqual(after - 30 * DAY_MS);
    });

    it('maps rows to {event_type, count} for an owner (stubbed query builder)', async () => {
      const stubbed = open(
        memoryBroker(),
        {},
        rowsStub([
          { eventType: 'job_viewed', count: 7 },
          { eventType: 'application_created', count: 2 },
        ]),
      );
      await stubbed.ready();
      const res = await summary({ role: 'owner' }, 'days=7', stubbed);
      expect(res.statusCode).toBe(200);
      const body = res.json() as { organization_id: string; since: string; events: unknown[] };
      expect(body.organization_id).toBe(orgId);
      expect(body.events).toEqual([
        { event_type: 'job_viewed', count: 7 },
        { event_type: 'application_created', count: 2 },
      ]);
      const ageDays = (Date.now() - Date.parse(body.since)) / DAY_MS;
      expect(ageDays).toBeGreaterThan(6.99);
      expect(ageDays).toBeLessThan(7.01);
    });
  });

  // --- GET /v1/analytics/summary: days query --------------------------------------------------

  describe(`GET ${SUMMARY} days query`, () => {
    let guardedDb: ReturnType<typeof forbiddenDb>;
    let guarded: FastifyInstance;
    let stubbed: FastifyInstance;

    beforeAll(async () => {
      guardedDb = forbiddenDb();
      guarded = open(memoryBroker(), {}, guardedDb);
      await guarded.ready();
      stubbed = open(memoryBroker(), {}, rowsStub([]));
      await stubbed.ready();
    });

    it.each([
      ['', 30],
      ['days=1', 1],
      ['days=30', 30],
      ['days=90', 90],
      ['days=10', 10],
      ['days=007', 7],
      ['days=1e1', 10],
      ['days=0x10', 16],
      ['foo=bar', 30],
      ['foo=bar&days=5', 5],
    ])('accepts ?%s and uses %d days', async (query, days) => {
      const before = Date.now();
      const res = await summary({ role: 'admin' }, query, stubbed);
      const after = Date.now();
      expect(res.statusCode).toBe(200);
      const since = Date.parse((res.json() as { since: string }).since);
      expect(since).toBeGreaterThanOrEqual(before - days * DAY_MS);
      expect(since).toBeLessThanOrEqual(after - days * DAY_MS);
    });

    it.each([
      ['days=0', 'Too small: expected number to be >=1'],
      ['days=91', 'Too big: expected number to be <=90'],
      ['days=-1', 'Too small: expected number to be >=1'],
      ['days=1.5', 'Invalid input: expected int, received number'],
      ['days=abc', 'Invalid input: expected number, received NaN'],
      ['days=', 'Too small: expected number to be >=1'],
      ['days=1&days=2', 'Invalid input: expected number, received NaN'],
    ])('rejects ?%s with path "days"', async (query, expected) => {
      guardedDb.select.mockClear();
      const res = await summary({ role: 'admin' }, query, guarded);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['days']);
      expect(message(res)).toBe(VALIDATION_MESSAGE);
      expect(detail(res)).toBe(expected);
      expect(guardedDb.select).not.toHaveBeenCalled();
    });

    it('rejects a bad query for an owner the same way', async () => {
      expectEnvelope(await summary({ role: 'owner' }, 'days=0', guarded), 400, 'VALIDATION_ERROR', ['days']);
    });

    it('ignores a request body for an admin (the query still decides)', async () => {
      const res = await request({ method: 'GET', url: SUMMARY, payload: '{"days":500}', headers: jsonHeaders(await sign({ role: 'admin' })) }, stubbed);
      expect(res.statusCode).toBe(200);
    });

    it('ignores a body for a non-admin (403)', async () => {
      const res = await request({ method: 'GET', url: `${SUMMARY}?days=0`, payload: '{"x":1}', headers: jsonHeaders(await sign({ role: 'member' })) });
      expectEnvelope(res, 403, 'FORBIDDEN');
    });
  });

  // --- probes and unknown routes --------------------------------------------------------------

  describe('probes and unknown routes', () => {
    it('/health is 503 degraded: the database is unreachable, the memory broker is healthy', async () => {
      const res = await request({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({
        status: 'degraded',
        service: 'analytics-service',
        version: '0.1.0',
        checks: { database: 'fail', broker: 'ok' },
      });
    });

    it('/metrics is 200 without a token', async () => {
      const res = await request({ method: 'GET', url: '/metrics' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('service="analytics-service"');
    });

    it.each([
      ['POST', SUMMARY],
      ['PUT', SUMMARY],
      ['DELETE', SUMMARY],
      ['GET', '/v1/analytics'],
      ['GET', '/nope'],
      ['POST', '/health'],
      ['DELETE', '/internal/drain'],
      ['PUT', '/internal/analytics/drain'],
    ] as const)('%s %s is 404 NOT_FOUND', async (method, url) => {
      const res = await request({ method, url, headers: bearer(await sign({ role: 'admin' })) });
      expectEnvelope(res, 404, 'NOT_FOUND');
      expect(message(res)).toBe('Route not found');
    });
  });

  // --- rate limiter scope ---------------------------------------------------------------------

  describe('rate limiter scope', () => {
    it('throttles the summary route but never the drain routes, /health or /metrics', async () => {
      const limited = open(stubBroker(), { CRON_SECRET, RATE_LIMIT_MAX: '2' });
      await limited.ready();
      const headers = { 'x-forwarded-for': '10.99.0.1' };

      const codes = [];
      for (let i = 0; i < 4; i += 1) {
        codes.push((await limited.inject({ method: 'GET', url: SUMMARY, headers })).statusCode);
      }
      expect(codes).toEqual([401, 401, 429, 429]);

      for (let i = 0; i < 4; i += 1) {
        for (const url of ['/internal/drain', '/internal/analytics/drain']) {
          const res = await limited.inject({ method: 'GET', url, headers: { ...headers, authorization: `Bearer ${CRON_SECRET}` } });
          expect(res.statusCode).toBe(200);
        }
        expect((await limited.inject({ method: 'GET', url: '/metrics', headers })).statusCode).toBe(200);
        expect((await limited.inject({ method: 'GET', url: '/health', headers })).statusCode).not.toBe(429);
      }
    });
  });

  // --- drain routes: query validation and check order -----------------------------------------

  describe.each(['/internal/drain', '/internal/analytics/drain'])('%s', (path) => {
    const auth = { authorization: `Bearer ${CRON_SECRET}` };
    const drain = (target: FastifyInstance, method: 'GET' | 'POST', query = '', headers: Record<string, string> = auth) =>
      request({ method, url: `${path}${query === '' ? '' : `?${query}`}`, headers }, target);

    describe.each(['GET', 'POST'] as const)('%s query', (method) => {
      let broker: StubBroker;
      let drainApp: FastifyInstance;

      beforeAll(async () => {
        broker = stubBroker();
        drainApp = open(broker, { CRON_SECRET });
        await drainApp.ready();
      });

      it.each([
        ['', { budgetMs: 20_000, limit: undefined }],
        ['limit=1', { budgetMs: 20_000, limit: 1 }],
        ['limit=1000', { budgetMs: 20_000, limit: 1000 }],
        ['budget_ms=100', { budgetMs: 100, limit: undefined }],
        ['budget_ms=25000', { budgetMs: 25_000, limit: undefined }],
        ['limit=5&budget_ms=2500', { budgetMs: 2500, limit: 5 }],
        ['foo=1&limit=3', { budgetMs: 20_000, limit: 3 }],
      ])('accepts ?%s and passes it to the broker', async (query, expected) => {
        broker.calls.length = 0;
        const res = await drain(drainApp, method, query);
        expect(res.statusCode).toBe(200);
        expect(broker.calls).toEqual([expected]);
      });

      it.each([
        ['limit=0', 'Too small: expected number to be >=1'],
        ['limit=1001', 'Too big: expected number to be <=1000'],
        ['limit=-1', 'Too small: expected number to be >=1'],
        ['limit=1.5', 'Invalid input: expected int, received number'],
        ['limit=abc', 'Invalid input: expected number, received NaN'],
        ['limit=', 'Too small: expected number to be >=1'],
        ['limit=1&limit=2', 'Invalid input: expected number, received NaN'],
      ])('rejects ?%s with path "limit"', async (query, expected) => {
        broker.calls.length = 0;
        const res = await drain(drainApp, method, query);
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['limit']);
        expect(message(res)).toBe(VALIDATION_MESSAGE);
        expect(detail(res)).toBe(expected);
        expect(broker.calls).toHaveLength(0);
      });

      it.each([
        ['budget_ms=99', 'Too small: expected number to be >=100'],
        ['budget_ms=25001', 'Too big: expected number to be <=25000'],
        ['budget_ms=1e9', 'Too big: expected number to be <=25000'],
        ['budget_ms=abc', 'Invalid input: expected number, received NaN'],
        ['budget_ms=12.5', 'Invalid input: expected int, received number'],
        ['budget_ms=', 'Too small: expected number to be >=100'],
        ['budget_ms=100&budget_ms=200', 'Invalid input: expected number, received NaN'],
      ])('rejects ?%s with path "budget_ms"', async (query, expected) => {
        broker.calls.length = 0;
        const res = await drain(drainApp, method, query);
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['budget_ms']);
        expect(detail(res)).toBe(expected);
        expect(broker.calls).toHaveLength(0);
      });

      it('reports both bad parameters, limit first', async () => {
        broker.calls.length = 0;
        const res = await drain(drainApp, method, 'budget_ms=99&limit=0');
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['limit', 'budget_ms']);
        expect(broker.calls).toHaveLength(0);
      });

      it('checks credentials before the query: bad credentials with a bad query is 401', async () => {
        broker.calls.length = 0;
        const res = await drain(drainApp, method, 'limit=0&budget_ms=99', { authorization: 'Bearer nope' });
        expectEnvelope(res, 401, 'UNAUTHENTICATED');
        expect(res.headers['www-authenticate']).toBe('Bearer');
        expect(broker.calls).toHaveLength(0);
      });

      it('checks credentials before the query: no credentials with a bad query is 401', async () => {
        expectEnvelope(await drain(drainApp, method, 'limit=0', {}), 401, 'UNAUTHENTICATED');
      });
    });

    it('answers 503 before it looks at the credentials or the query when CRON_SECRET is unset', async () => {
      const unconfigured = open(stubBroker());
      await unconfigured.ready();
      for (const method of ['GET', 'POST'] as const) {
        expectEnvelope(await drain(unconfigured, method, 'limit=0', { authorization: 'Bearer nope' }), 503, 'UPSTREAM_UNAVAILABLE');
        expectEnvelope(await drain(unconfigured, method, 'limit=0'), 503, 'UPSTREAM_UNAVAILABLE');
      }
    });

    it('answers 409 before it validates the query when the broker cannot drain', async () => {
      const memory = open(memoryBroker(), { CRON_SECRET });
      await memory.ready();
      for (const method of ['GET', 'POST'] as const) {
        for (const query of ['', 'limit=0', 'budget_ms=99&limit=abc']) {
          expectEnvelope(await drain(memory, method, query), 409, 'CONFLICT');
        }
      }
    });
  });
});
