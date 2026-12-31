import { randomUUID } from 'node:crypto';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTokenVerifierConfig } from '@atlas/auth-kit';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { createBroker, type DrainableBroker, type DrainOptions, type EventBroker } from '@atlas/messaging';
import { createSilentLogger } from '@atlas/utils';
import { buildApp } from '../src/app.js';
import { loadLearningServiceEnv } from '../src/env.js';

/**
 * Schema-validation tests for the public routes of learning-service (backlog A6). No database:
 * nothing listens on port 1, so every request below must be answered before it needs one. A request
 * that reaches the database comes back as 503 UPSTREAM_UNAVAILABLE; the tests that expect 503 do so
 * on purpose, to prove that authentication and the admin check passed and the database was next.
 *
 * The service has one user route, GET /v1/learning/metrics, with no input schema (no body, no
 * query, no path parameter). Its validation surface is therefore the check order (401, then 403,
 * then the database) and the fact that input is ignored. The two drain routes have their own
 * happy-path tests in drain-route.test.ts; only the query validation and the order of checks are
 * added here.
 *
 * Observed behaviour worth knowing (asserted below; none of it was changed):
 * - The Bearer scheme is matched case-sensitively: `bearer <token>` is 401 "Missing bearer token"
 *   (RFC 7235 says schemes are case-insensitive). Same gap as services/auth (A4), applications and
 *   referrals.
 * - Auth runs first: any request without a valid token is 401, whether or not the caller is an admin.
 * - The platform-admin allowlist is checked before any database read. A non-admin never touches the
 *   database. An empty PLATFORM_ADMIN_USER_IDS means nobody is an admin: every valid token is 403.
 * - The metrics route ignores query keys and a request body (no schema at all).
 * - The 200 response needs a database. It is only covered here with a stubbed query builder that
 *   returns no rows (see the last metrics test); the real queries are not exercised.
 * - The drain query coerces with z.coerce.number(), so an empty value ("limit=") becomes 0 and is
 *   rejected by the minimum, not accepted as "absent"; "abc" becomes NaN and is rejected too. A
 *   repeated key becomes an array, coerces to NaN, and is rejected. Unknown keys are ignored.
 * - The drain routes are declared outside the rate limiter (like /health and /metrics); only the
 *   metrics route is throttled.
 * - Drain check order: 503 (CRON_SECRET unset), 401 (bad credentials), 409 (broker not drainable),
 *   and only then query validation (400). So a bad query on a memory broker is 409, not 400.
 * - Zod paths are joined with "."; both bad drain parameters are reported, limit first.
 */

const SUPABASE_URL = 'https://test-project.supabase.co';
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_validation';
const VALIDATION_MESSAGE = 'Request failed validation';
const FORBIDDEN_MESSAGE = 'Only platform administrators can view learning metrics';
const CRON_SECRET = 'cron-secret-for-tests-0123456789';
const METRICS = '/v1/learning/metrics';

interface SignOptions {
  readonly sub?: string;
  readonly issuer?: string;
  readonly audience?: string;
  readonly expiresAt?: number;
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

describe('learning-service schema validation on public routes', () => {
  const opened: Array<{ app: FastifyInstance; handle: DatabaseHandle }> = [];
  let app: FastifyInstance;
  let sign: (options?: SignOptions) => Promise<string>;
  let userToken: string;
  let adminToken: string;
  let counter = 0;
  const adminId = randomUUID();

  /** A query builder that answers every select with no rows, to reach the 200 response. */
  const emptyStub = (): unknown => {
    const chain: Record<string, unknown> = {};
    for (const step of ['select', 'from', 'orderBy']) chain[step] = () => chain;
    chain.limit = async () => [];
    return chain;
  };

  function open(
    broker: EventBroker,
    envOverrides: Record<string, string | undefined> = {},
    dbOverride?: unknown,
  ): FastifyInstance {
    const env = loadLearningServiceEnv({
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PORT: '4007',
      SUPABASE_URL,
      LOG_LEVEL: 'fatal',
      RATE_LIMIT_MAX: '100000',
      PLATFORM_ADMIN_USER_IDS: adminId,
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

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'ES256';
    jwk.use = 'sig';
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    sign = (options = {}) =>
      new SignJWT({ session_id: randomUUID(), email: 'validation@example.com', app_metadata: {} })
        .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
        .setSubject(options.sub ?? randomUUID())
        .setIssuer(options.issuer ?? `${SUPABASE_URL}/auth/v1`)
        .setAudience(options.audience ?? 'authenticated')
        .setIssuedAt()
        .setExpirationTime(options.expiresAt ?? Math.floor(Date.now() / 1000) + 900)
        .sign(privateKey);
    userToken = await sign();
    adminToken = await sign({ sub: adminId });

    app = open(createBroker({ driver: 'memory', logger: createSilentLogger() }));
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
      headers: { 'x-forwarded-for': `10.7.${(counter >> 8) & 255}.${counter & 255}`, ...options.headers },
    });
  }

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const jsonHeaders = (token: string) => ({ ...bearer(token), 'content-type': 'application/json' });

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

  // --- GET /v1/learning/metrics ---------------------------------------------------------------

  describe(`GET ${METRICS} authentication`, () => {
    const send = (authorization?: string) =>
      request({ method: 'GET', url: METRICS, headers: authorization === undefined ? {} : { authorization } });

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

    it('answers 401 for an admin id with an expired token (401 beats everything)', async () => {
      const res = await send(`Bearer ${await sign({ sub: adminId, expiresAt: Math.floor(Date.now() / 1000) - 60 })}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });

    it('answers 401, not 403 or 400, for a bad query and a body with no token', async () => {
      const res = await request({ method: 'GET', url: `${METRICS}?limit=0`, payload: '{"x":1}', headers: { 'content-type': 'application/json' } });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });
  });

  describe(`GET ${METRICS} check order`, () => {
    it('is 403 FORBIDDEN for a valid non-admin token, before any database read', async () => {
      const res = await request({ method: 'GET', url: METRICS, headers: bearer(userToken) });
      expectEnvelope(res, 403, 'FORBIDDEN');
      expect(message(res)).toBe(FORBIDDEN_MESSAGE);
      expect(res.json().error.details).toBeUndefined();
    });

    it('never touches the database for a non-admin', async () => {
      const select = vi.fn(() => {
        throw new Error('database must not be used');
      });
      const guarded = open(createBroker({ driver: 'memory', logger: createSilentLogger() }), {}, { select });
      await guarded.ready();
      const res = await request({ method: 'GET', url: METRICS, headers: bearer(userToken) }, guarded);
      expectEnvelope(res, 403, 'FORBIDDEN');
      expect(select).not.toHaveBeenCalled();
    });

    it('reaches the database for a platform admin (503 UPSTREAM_UNAVAILABLE: nothing listens on port 1)', async () => {
      const res = await request({ method: 'GET', url: METRICS, headers: bearer(adminToken) });
      expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('treats an empty PLATFORM_ADMIN_USER_IDS as nobody: even the former admin is 403', async () => {
      const nobody = open(createBroker({ driver: 'memory', logger: createSilentLogger() }), { PLATFORM_ADMIN_USER_IDS: '' });
      await nobody.ready();
      for (const token of [adminToken, userToken]) {
        const res = await request({ method: 'GET', url: METRICS, headers: bearer(token) }, nobody);
        expectEnvelope(res, 403, 'FORBIDDEN');
        expect(message(res)).toBe(FORBIDDEN_MESSAGE);
      }
    });

    it('answers 200 {models: []} for an admin when the database has no rows (stubbed query builder)', async () => {
      const stubbed = open(createBroker({ driver: 'memory', logger: createSilentLogger() }), {}, emptyStub());
      await stubbed.ready();
      const res = await request({ method: 'GET', url: METRICS, headers: bearer(adminToken) }, stubbed);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ models: [] });
    });
  });

  describe(`GET ${METRICS} ignores query and body`, () => {
    it('ignores unknown and bad-looking query keys for an admin (503)', async () => {
      const res = await request({ method: 'GET', url: `${METRICS}?foo=1&limit=0&cursor=`, headers: bearer(adminToken) });
      expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('ignores a request body for an admin (503)', async () => {
      const res = await request({ method: 'GET', url: METRICS, payload: '{"model_version":5}', headers: jsonHeaders(adminToken) });
      expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('ignores query and body for a non-admin (403)', async () => {
      const res = await request({ method: 'GET', url: `${METRICS}?limit=0`, payload: '{"x":1}', headers: jsonHeaders(userToken) });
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
        service: 'learning-service',
        version: '0.1.0',
        checks: { database: 'fail', broker: 'ok' },
      });
    });

    it('/metrics is 200 without a token', async () => {
      const res = await request({ method: 'GET', url: '/metrics' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('service="learning-service"');
    });

    it.each([
      ['POST', METRICS],
      ['PUT', METRICS],
      ['DELETE', METRICS],
      ['GET', '/v1/learning'],
      ['GET', '/nope'],
      ['POST', '/health'],
      ['DELETE', '/internal/drain'],
      ['PUT', '/internal/learning/drain'],
    ] as const)('%s %s is 404 NOT_FOUND', async (method, url) => {
      const res = await request({ method, url, headers: bearer(adminToken) });
      expectEnvelope(res, 404, 'NOT_FOUND');
      expect(message(res)).toBe('Route not found');
    });
  });

  // --- rate limiter scope ---------------------------------------------------------------------

  describe('rate limiter scope', () => {
    it('throttles the metrics route but never the drain routes, /health or /metrics', async () => {
      const limited = open(stubBroker(), { CRON_SECRET, RATE_LIMIT_MAX: '2' });
      await limited.ready();
      const headers = { 'x-forwarded-for': '10.99.0.1' };

      const codes = [];
      for (let i = 0; i < 4; i += 1) {
        codes.push((await limited.inject({ method: 'GET', url: METRICS, headers })).statusCode);
      }
      expect(codes.slice(2)).toEqual([429, 429]);

      for (let i = 0; i < 4; i += 1) {
        for (const url of ['/internal/drain', '/internal/learning/drain']) {
          const res = await limited.inject({ method: 'GET', url, headers: { ...headers, authorization: `Bearer ${CRON_SECRET}` } });
          expect(res.statusCode).toBe(200);
        }
        expect((await limited.inject({ method: 'GET', url: '/metrics', headers })).statusCode).toBe(200);
        expect((await limited.inject({ method: 'GET', url: '/health', headers })).statusCode).not.toBe(429);
      }
    });
  });

  // --- drain routes: query validation and check order -----------------------------------------

  describe.each(['/internal/drain', '/internal/learning/drain'])('%s', (path) => {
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
      const memory = open(createBroker({ driver: 'memory', logger: createSilentLogger() }), { CRON_SECRET });
      await memory.ready();
      for (const method of ['GET', 'POST'] as const) {
        for (const query of ['', 'limit=0', 'budget_ms=99&limit=abc']) {
          expectEnvelope(await drain(memory, method, query), 409, 'CONFLICT');
        }
      }
    });
  });
});
