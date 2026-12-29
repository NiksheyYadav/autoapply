import { randomUUID } from 'node:crypto';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTokenVerifierConfig } from '@atlas/auth-kit';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { createBroker, type DrainableBroker, type DrainOptions, type EventBroker } from '@atlas/messaging';
import { createSilentLogger } from '@atlas/utils';
import { buildApp } from '../src/app.js';
import { loadReferralsServiceEnv } from '../src/env.js';

/**
 * Schema-validation tests for the public routes of referrals-service (backlog A6). No database:
 * nothing listens on port 1, so every request below must be answered before it needs one. A request
 * that reaches the database comes back as 503 UPSTREAM_UNAVAILABLE; the tests that expect 503 do so
 * on purpose, to prove that validation passed and the database was the next step.
 *
 * Each case pins the exact status, `error.code` and `error.details[].path`. The two drain routes
 * have their own happy-path tests in drain-route.test.ts; only the query validation and the order of
 * checks are added here.
 *
 * Observed behaviour worth knowing (asserted below; none of it was changed):
 * - The Bearer scheme is matched case-sensitively: `bearer <token>` is 401 "Missing bearer token"
 *   (RFC 7235 says schemes are case-insensitive). Same gap as services/auth (A4) and applications.
 * - Auth runs first on the three user routes: a bad body or bad id with no valid token is 401.
 * - POST /v1/contacts checks the platform-admin allowlist BEFORE it parses the body. A non-admin
 *   with an invalid body gets 403, never 400, so the body shape is not revealed to non-admins.
 * - GET /v1/companies/:company_id/contacts parses the query AFTER the "have you applied to this
 *   company" database lookup. A bad query with a valid company id therefore reaches the database
 *   (503 here), and is only rejected (400) once the lookup has passed. A bad company_id is 400 first.
 * - GET /v1/referrals has no schema at all: unknown query keys and a body are ignored.
 * - The drain query coerces with z.coerce.number(), so an empty value ("limit=") becomes 0 and is
 *   rejected by the minimum, not accepted as "absent"; "abc" becomes NaN and is rejected too. A
 *   repeated key becomes an array, coerces to NaN, and is rejected. Unknown keys are ignored.
 * - The drain routes are declared outside the rate limiter (like /health and /metrics); only the
 *   three /v1 routes are throttled.
 * - Drain check order: 503 (CRON_SECRET unset), 401 (bad credentials), 409 (broker not drainable),
 *   and only then query validation (400). So a bad query on a memory broker is 409, not 400.
 * - Zod paths are joined with "."; an error on the whole body (null, an array, a string) has path "".
 * - Malformed JSON and an empty body with a JSON content type are Fastify's own 400s: code
 *   VALIDATION_ERROR with no `details`. A body with no content type is 415.
 */

const SUPABASE_URL = 'https://test-project.supabase.co';
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_validation';
const VALIDATION_MESSAGE = 'Request failed validation';
const CRON_SECRET = 'cron-secret-for-tests-0123456789';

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

describe('referrals-service schema validation on public routes', () => {
  const opened: Array<{ app: FastifyInstance; handle: DatabaseHandle }> = [];
  let app: FastifyInstance;
  let sign: (options?: SignOptions) => Promise<string>;
  let userToken: string;
  let adminToken: string;
  let counter = 0;
  const adminId = randomUUID();
  const someId = randomUUID();

  /**
   * A stand-in for the query builder that answers "yes, this user has applied to
   * the company" to any select. It lets a request get past the authorization
   * lookup so the query validation behind it can run without a live database.
   */
  const appliedStub = (): unknown => {
    const chain: Record<string, unknown> = {};
    for (const step of ['select', 'from', 'innerJoin', 'where']) chain[step] = () => chain;
    chain.limit = async () => [{ applicationId: randomUUID() }];
    return chain;
  };

  function open(
    broker: EventBroker,
    envOverrides: Record<string, string | undefined> = {},
    dbOverride?: unknown,
  ): FastifyInstance {
    const env = loadReferralsServiceEnv({
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PORT: '4006',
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
      headers: { 'x-forwarded-for': `10.6.${(counter >> 8) & 255}.${counter & 255}`, ...options.headers },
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

  // --- authentication: the same on all three user routes --------------------------------------

  const ROUTES: ReadonlyArray<readonly [string, 'POST' | 'GET', string, string | undefined]> = [
    ['POST /v1/contacts', 'POST', '/v1/contacts', JSON.stringify({ company_id: someId })],
    ['GET /v1/referrals', 'GET', '/v1/referrals', undefined],
    ['GET /v1/companies/:id/contacts', 'GET', `/v1/companies/${someId}/contacts`, undefined],
  ];

  describe.each(ROUTES)('%s authentication', (_label, method, url, payload) => {
    const send = (authorization?: string) =>
      request({
        method,
        url,
        payload,
        headers: {
          ...(authorization === undefined ? {} : { authorization }),
          ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        },
      });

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
  });

  describe('an invalid request without a valid token is 401, not 400 or 403', () => {
    it('POST /v1/contacts with a body that would fail validation', async () => {
      const res = await request({
        method: 'POST',
        url: '/v1/contacts',
        payload: '{"company_id":5,"email":"x"}',
        headers: { 'content-type': 'application/json' },
      });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });

    it('GET /v1/companies/:company_id/contacts with a bad id and a bad query', async () => {
      expectEnvelope(await request({ method: 'GET', url: '/v1/companies/not-a-uuid/contacts?limit=0' }), 401, 'UNAUTHENTICATED');
    });

    it('GET /v1/companies/:company_id/contacts with a bad id and an expired token', async () => {
      const res = await request({
        method: 'GET',
        url: '/v1/companies/not-a-uuid/contacts',
        headers: bearer(await sign({ expiresAt: Math.floor(Date.now() / 1000) - 60 })),
      });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });
  });

  // --- POST /v1/contacts ----------------------------------------------------------------------

  describe('POST /v1/contacts', () => {
    const post = (body: unknown, token: string = adminToken) =>
      request({ method: 'POST', url: '/v1/contacts', payload: JSON.stringify(body), headers: jsonHeaders(token) });

    describe('platform-admin check comes before the body', () => {
      it('is 403 FORBIDDEN for a non-admin with a valid body', async () => {
        const res = await post({ company_id: someId }, userToken);
        expectEnvelope(res, 403, 'FORBIDDEN');
        expect(message(res)).toBe('Only platform administrators can add contacts');
        expect(res.json().error.details).toBeUndefined();
      });

      it('is 403 FORBIDDEN, not 400, for a non-admin with an invalid body', async () => {
        const res = await post({ company_id: 5, email: 'x' }, userToken);
        expectEnvelope(res, 403, 'FORBIDDEN');
        expect(message(res)).toBe('Only platform administrators can add contacts');
      });

      it('is 403 FORBIDDEN for a non-admin with an empty object', async () => {
        expectEnvelope(await post({}, userToken), 403, 'FORBIDDEN');
      });
    });

    describe('body parsing (admin)', () => {
      it('reports a missing company_id for an empty object', async () => {
        const res = await post({});
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['company_id']);
        expect(message(res)).toBe(VALIDATION_MESSAGE);
        expect(detail(res)).toBe('Invalid input: expected string, received undefined');
      });

      it.each([
        ['a non-uuid string', 'not-a-uuid', 'Invalid UUID'],
        ['an empty string', '', 'Invalid UUID'],
        ['a number', 5, 'Invalid input: expected string, received number'],
        ['null', null, 'Invalid input: expected string, received null'],
      ])('rejects company_id as %s', async (_what, company_id, expected) => {
        const res = await post({ company_id });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['company_id']);
        expect(detail(res)).toBe(expected);
      });

      it.each([['full_name'], ['title']])('rejects an empty %s', async (field) => {
        const res = await post({ company_id: someId, [field]: '' });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', [field]);
        expect(detail(res)).toBe('Too small: expected string to have >=1 characters');
      });

      it.each([['full_name'], ['title']])('rejects a %s of 201 characters', async (field) => {
        const res = await post({ company_id: someId, [field]: 'a'.repeat(201) });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', [field]);
        expect(detail(res)).toBe('Too big: expected string to have <=200 characters');
      });

      it.each([['full_name'], ['title']])('lets a %s of 200 characters through (it then needs the database)', async (field) => {
        expectEnvelope(await post({ company_id: someId, [field]: 'a'.repeat(200) }), 503, 'UPSTREAM_UNAVAILABLE');
      });

      it('rejects a numeric full_name', async () => {
        const res = await post({ company_id: someId, full_name: 5 });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['full_name']);
        expect(detail(res)).toBe('Invalid input: expected string, received number');
      });

      it.each([
        ['an invalid address', 'bad', 'Invalid email address'],
        ['an empty string', '', 'Invalid email address'],
        ['null (the field is optional, not nullable)', null, 'Invalid input: expected string, received null'],
      ])('rejects email as %s', async (_what, email, expected) => {
        const res = await post({ company_id: someId, email });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['email']);
        expect(detail(res)).toBe(expected);
      });

      it.each([
        ['an invalid URL', 'bad', 'Invalid URL'],
        ['an empty string', '', 'Invalid URL'],
        ['null (the field is optional, not nullable)', null, 'Invalid input: expected string, received null'],
      ])('rejects linkedin_url as %s', async (_what, linkedin_url, expected) => {
        const res = await post({ company_id: someId, linkedin_url });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['linkedin_url']);
        expect(detail(res)).toBe(expected);
      });

      it('reports every bad field once, in schema order', async () => {
        const res = await post({ company_id: 'x', full_name: '', title: '', email: 'x', linkedin_url: 'y' });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['company_id', 'full_name', 'title', 'email', 'linkedin_url']);
      });

      it('reports only the bad fields when some are valid', async () => {
        expectEnvelope(await post({ company_id: someId, full_name: 'Ada', email: 'x', title: 7 }), 400, 'VALIDATION_ERROR', ['title', 'email']);
      });

      it('passes a valid body on to the database (503 UPSTREAM_UNAVAILABLE)', async () => {
        const res = await post({
          company_id: someId,
          full_name: 'Ada Example',
          title: 'Recruiter',
          email: 'ada@example.com',
          linkedin_url: 'https://www.linkedin.com/in/ada-example',
        });
        expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
      });

      it('passes a body with only company_id on to the database', async () => {
        expectEnvelope(await post({ company_id: someId }), 503, 'UPSTREAM_UNAVAILABLE');
      });
    });

    describe('malformed bodies (admin)', () => {
      it('rejects an empty payload with a JSON content type: 400, no details', async () => {
        const res = await request({ method: 'POST', url: '/v1/contacts', headers: jsonHeaders(adminToken) });
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(message(res)).toBe("Body cannot be empty when content-type is set to 'application/json'");
        expect(res.json().error.details).toBeUndefined();
      });

      it('rejects malformed JSON: 400, no details', async () => {
        const res = await request({ method: 'POST', url: '/v1/contacts', payload: '{bad', headers: jsonHeaders(adminToken) });
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(message(res)).toBe("Body is not valid JSON but content-type is set to 'application/json'");
        expect(res.json().error.details).toBeUndefined();
      });

      it.each([
        ['null', 'null', 'Invalid input: expected object, received null'],
        ['an array', '[]', 'Invalid input: expected object, received array'],
        ['a string', '"x"', 'Invalid input: expected object, received string'],
      ])('rejects %s as the whole body with path ""', async (_what, payload, expected) => {
        const res = await request({ method: 'POST', url: '/v1/contacts', payload, headers: jsonHeaders(adminToken) });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
        expect(detail(res)).toBe(expected);
      });

      it('rejects a body with no content type as 415', async () => {
        const res = await request({ method: 'POST', url: '/v1/contacts', payload: '{}', headers: bearer(adminToken) });
        expectEnvelope(res, 415, 'UNSUPPORTED_MEDIA_TYPE');
      });
    });
  });

  // --- GET /v1/companies/:company_id/contacts -------------------------------------------------

  describe('GET /v1/companies/:company_id/contacts', () => {
    const list = (id: string, query = '') =>
      request({ method: 'GET', url: `/v1/companies/${id}/contacts${query === '' ? '' : `?${query}`}`, headers: bearer(userToken) });

    it.each([['not-a-uuid'], ['123'], ['00000000-0000-0000-0000-00000000000']])('rejects the id "%s" with path "company_id"', async (id) => {
      const res = await list(id);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['company_id']);
      expect(message(res)).toBe(VALIDATION_MESSAGE);
      expect(detail(res)).toBe('Invalid UUID');
    });

    it('passes a valid id on to the database lookup (503 UPSTREAM_UNAVAILABLE)', async () => {
      expectEnvelope(await list(someId), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('QUIRK: a bad query with a valid id is 503, because the query is parsed after the database lookup', async () => {
      expectEnvelope(await list(someId, 'limit=0'), 503, 'UPSTREAM_UNAVAILABLE');
      expectEnvelope(await list(someId, 'limit=abc&cursor='), 503, 'UPSTREAM_UNAVAILABLE');
    });

    describe('query validation, once the authorization lookup succeeds (stubbed database)', () => {
      let authorizedApp: FastifyInstance;
      const asAuthorized = (query: string) =>
        request(
          { method: 'GET', url: `/v1/companies/${someId}/contacts?${query}`, headers: bearer(userToken) },
          authorizedApp,
        );

      beforeAll(async () => {
        authorizedApp = open(createBroker({ driver: 'memory', logger: createSilentLogger() }), {}, appliedStub());
        await authorizedApp.ready();
      });

      it.each([['limit=0'], ['limit=101'], ['limit=-5'], ['limit=1.5'], ['limit=abc']])('rejects "%s" with path "limit"', async (query) => {
        expectEnvelope(await asAuthorized(query), 400, 'VALIDATION_ERROR', ['limit']);
      });

      it('rejects an empty cursor with path "cursor"', async () => {
        expectEnvelope(await asAuthorized('cursor='), 400, 'VALIDATION_ERROR', ['cursor']);
      });

      it('reports both fields when limit and cursor are bad', async () => {
        expectEnvelope(await asAuthorized('limit=0&cursor='), 400, 'VALIDATION_ERROR', ['limit', 'cursor']);
      });
    });

    it('checks the id before the query: a bad id plus a bad query is 400 for company_id only', async () => {
      expectEnvelope(await list('not-a-uuid', 'limit=0&cursor='), 400, 'VALIDATION_ERROR', ['company_id']);
    });
  });

  // --- GET /v1/referrals ----------------------------------------------------------------------

  describe('GET /v1/referrals', () => {
    it('passes a valid token on to the database (503 UPSTREAM_UNAVAILABLE)', async () => {
      expectEnvelope(await request({ method: 'GET', url: '/v1/referrals', headers: bearer(userToken) }), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('ignores unknown query keys and a bad-looking limit', async () => {
      const res = await request({ method: 'GET', url: '/v1/referrals?foo=1&limit=0&cursor=', headers: bearer(userToken) });
      expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('ignores a request body', async () => {
      const res = await request({ method: 'GET', url: '/v1/referrals', payload: '{"company_id":5}', headers: jsonHeaders(userToken) });
      expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
    });
  });

  // --- probes and unknown routes --------------------------------------------------------------

  describe('probes and unknown routes', () => {
    it('/health is 503 degraded: the database is unreachable, the memory broker is healthy', async () => {
      const res = await request({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({
        status: 'degraded',
        service: 'referrals-service',
        version: '0.1.0',
        checks: { database: 'fail', broker: 'ok' },
      });
    });

    it('/metrics is 200 without a token', async () => {
      const res = await request({ method: 'GET', url: '/metrics' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('service="referrals-service"');
    });

    it.each([
      ['GET', '/nope'],
      ['DELETE', '/v1/contacts'],
      ['PUT', '/v1/referrals'],
      ['POST', '/health'],
      ['GET', '/v1/contacts'],
    ] as const)('%s %s is 404 NOT_FOUND', async (method, url) => {
      const res = await request({ method, url });
      expectEnvelope(res, 404, 'NOT_FOUND');
      expect(message(res)).toBe('Route not found');
    });
  });

  // --- rate limiter scope ---------------------------------------------------------------------

  describe('rate limiter scope', () => {
    it('throttles the /v1 routes but never the drain routes', async () => {
      const limited = open(stubBroker(), { CRON_SECRET, RATE_LIMIT_MAX: '2' });
      await limited.ready();
      const headers = { 'x-forwarded-for': '10.99.0.1' };

      const v1 = [];
      for (let i = 0; i < 4; i += 1) {
        v1.push((await limited.inject({ method: 'GET', url: '/v1/referrals', headers })).statusCode);
      }
      expect(v1.slice(2)).toEqual([429, 429]);

      for (let i = 0; i < 4; i += 1) {
        const res = await limited.inject({ method: 'GET', url: '/internal/drain', headers: { ...headers, authorization: `Bearer ${CRON_SECRET}` } });
        expect(res.statusCode).toBe(200);
      }
    });
  });

  // --- drain routes: query validation and check order -----------------------------------------

  describe.each(['/internal/drain', '/internal/referrals/drain'])('%s', (path) => {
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
        const res = await drain(drainApp, method, 'budget_ms=99&limit=0');
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['limit', 'budget_ms']);
        expect(broker.calls).toHaveLength(0);
      });

      it('checks credentials before the query: bad credentials with a bad query is 401', async () => {
        const res = await drain(drainApp, method, 'limit=0&budget_ms=99', { authorization: 'Bearer nope' });
        expectEnvelope(res, 401, 'UNAUTHENTICATED');
        expect(res.headers['www-authenticate']).toBe('Bearer');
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
