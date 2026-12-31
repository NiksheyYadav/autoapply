import { randomUUID } from 'node:crypto';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTokenVerifierConfig } from '@atlas/auth-kit';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { createBroker } from '@atlas/messaging';
import { createSilentLogger, encodeCursor } from '@atlas/utils';
import { buildApp } from '../src/app.js';
import { loadOutreachServiceEnv } from '../src/env.js';

/**
 * Schema-validation tests for the public routes of outreach-service (backlog A6). No database:
 * nothing listens on port 1, so every request below must be answered before it needs one. A request
 * that reaches the database comes back as 503 UPSTREAM_UNAVAILABLE; the tests that expect 503 do so
 * on purpose, to prove that validation passed and the database was the next step.
 *
 * Each case pins the exact status, `error.code` and `error.details[].path`. OUTREACH_DELIVERY_ENABLED
 * is left unset throughout. Rate limiting is covered in ratelimit.test.ts, so RATE_LIMIT_MAX is high
 * and every request has its own client address.
 *
 * Observed behaviour worth knowing (asserted below; none of it was changed):
 * - QUIRK: schedule and send validation is unreachable. Both routes run a delivery guard as a
 *   preHandler right after auth, and with delivery disabled (the only supported configuration) it
 *   answers 503 UPSTREAM_UNAVAILABLE with details.reason "delivery_disabled" for ANY valid token,
 *   even with a bad id or a bad body. No 400 can be reached, so the id and body rules of
 *   POST /v1/messages/:id/schedule and /send are NOT covered here. GAP: cover them once a test can
 *   enable delivery (a separate change; the flag was deliberately not turned on in this one).
 * - The Bearer scheme is matched case-sensitively: `bearer <token>` is 401 "Missing bearer token"
 *   (RFC 7235 says schemes are case-insensitive). Same gap as services/auth, applications, referrals.
 * - Auth runs first on every route: a bad id, body or Idempotency-Key with no valid token is 401,
 *   and 401 also comes before the delivery guard.
 * - POST /v1/messages order of checks: auth, Idempotency-Key header, body, then the "at least one of
 *   application_id or contact_id" rule, then the database. A bad key therefore hides body errors.
 *   A key shorter than 8 or longer than 200 is VALIDATION_ERROR with path "" (the key is parsed
 *   without a field name), not IDEMPOTENCY_KEY_REQUIRED.
 * - The "at least one id" rule is an AppError, so its 400 has no `details`.
 * - Unknown body keys are stripped, not rejected. application_id and contact_id are nullable and
 *   default to null; subject and body are optional but not nullable.
 * - QUIRK: POST mark-sent with a JSON null body passes validation (the handler does
 *   `request.body ?? {}`), so it reaches the database (503). [] and "x" are 400 with path "".
 * - GET /v1/messages uses the shared pagination schema: limit is coerced and must be an integer
 *   from 1 to 100; an empty cursor is rejected. A repeated key becomes an array and is rejected.
 *   Unknown keys are ignored. A junk cursor is 400 (message "Invalid cursor", path "cursor") and is
 *   rejected before any query runs, because the cursor is decoded at the start of the repo call.
 * - Body parsing runs before the delivery guard: malformed JSON on schedule or send is still 400.
 * - mark-sent: text/plain is parsed by Fastify as a string (400 path ""); an unsupported type such
 *   as application/xml is 415.
 * - Zod paths are joined with "."; an error on the whole body (null, an array, a string) has path "".
 * - Malformed JSON and an empty body with a JSON content type are Fastify's own 400s: code
 *   VALIDATION_ERROR with no `details`. A body with no content type is 415.
 */

const SUPABASE_URL = 'https://test-project.supabase.co';
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_validation';
const VALIDATION_MESSAGE = 'Request failed validation';
const KEY = 'idem-key-12345';

interface SignOptions {
  readonly sub?: string;
  readonly issuer?: string;
  readonly audience?: string;
  readonly expiresAt?: number;
}

describe('outreach-service schema validation on public routes', () => {
  let handle: DatabaseHandle;
  let app: FastifyInstance;
  let sign: (options?: SignOptions) => Promise<string>;
  let userToken: string;
  let counter = 0;
  const someId = randomUUID();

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

    const env = loadOutreachServiceEnv({
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PORT: '4007',
      SUPABASE_URL,
      LOG_LEVEL: 'fatal',
      RATE_LIMIT_MAX: '100000',
    });
    expect(env.OUTREACH_DELIVERY_ENABLED).toBe(false);
    handle = createDatabase({ url: env.DATABASE_URL });
    app = buildApp({
      db: handle.db,
      sql: handle.sql,
      env,
      logger: createSilentLogger(),
      broker: createBroker({ driver: 'memory', logger: createSilentLogger() }),
      tokenVerifier: createTokenVerifierConfig(env),
      transport: { send: async () => undefined },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await handle.close();
  });

  /** Every request gets its own client address so the rate limiter never interferes. */
  function request(options: InjectOptions & { headers?: Record<string, string> }) {
    counter += 1;
    return app.inject({
      ...options,
      headers: { 'x-forwarded-for': `10.7.${(counter >> 8) & 255}.${counter & 255}`, ...options.headers },
    });
  }

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const jsonHeaders = (token: string) => ({ ...bearer(token), 'content-type': 'application/json' });

  interface ErrorBody {
    error: { code: string; message: string; request_id: string; details?: unknown };
  }
  interface DetailBody {
    error: { details?: Array<{ path: string; message: string }> };
  }

  /** The standard envelope, with no stack, driver or connection text in it. */
  function expectEnvelope(res: { statusCode: number; body: string; json: () => unknown }, status: number, code: string, paths?: readonly string[]) {
    expect(res.statusCode).toBe(status);
    const body = res.json() as ErrorBody;
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error).toMatchObject({ code, message: expect.any(String), request_id: expect.any(String) });
    expect(body.error.request_id.length).toBeGreaterThan(0);
    if (paths !== undefined) {
      expect(((body.error.details ?? []) as Array<{ path: string }>).map((d) => d.path)).toEqual(paths);
    }
    expect(res.body).not.toMatch(/\bat \S+ \(|node_modules|postgres|ECONNREFUSED|127\.0\.0\.1|stack/i);
  }

  const detail = (res: { json: () => unknown }, index = 0) => (res.json() as DetailBody).error.details?.[index]?.message;
  const message = (res: { json: () => unknown }) => (res.json() as ErrorBody).error.message;

  // --- authentication: the same on all six routes ---------------------------------------------

  const ROUTES: ReadonlyArray<readonly [string, 'POST' | 'GET', string, string | undefined]> = [
    ['POST /v1/messages', 'POST', '/v1/messages', JSON.stringify({ channel: 'email', contact_id: someId })],
    ['GET /v1/messages', 'GET', '/v1/messages', undefined],
    ['GET /v1/messages/:id', 'GET', `/v1/messages/${someId}`, undefined],
    ['POST /v1/messages/:id/schedule', 'POST', `/v1/messages/${someId}/schedule`, JSON.stringify({ scheduled_for: '2999-01-01T00:00:00Z' })],
    ['POST /v1/messages/:id/send', 'POST', `/v1/messages/${someId}/send`, '{}'],
    ['POST /v1/messages/:id/mark-sent', 'POST', `/v1/messages/${someId}/mark-sent`, '{}'],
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

  describe('an invalid request without a valid token is 401, not 400 or 503', () => {
    it('POST /v1/messages with no key and a bad body', async () => {
      const res = await request({ method: 'POST', url: '/v1/messages', payload: '{"channel":5}', headers: { 'content-type': 'application/json' } });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });

    it('POST /v1/messages with a bad key, a bad body and a garbage token', async () => {
      const res = await request({
        method: 'POST',
        url: '/v1/messages',
        payload: '{"channel":5}',
        headers: { ...jsonHeaders('garbage'), 'idempotency-key': 'x' },
      });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });

    it.each([['GET', 'not-a-uuid', ''], ['GET', 'x', '?limit=0'], ['POST', 'not-a-uuid/mark-sent', ''], ['POST', 'not-a-uuid/schedule', ''], ['POST', 'not-a-uuid/send', '']] as const)(
      '%s /v1/messages/%s%s with no token',
      async (method, tail, query) => {
        expectEnvelope(await request({ method, url: `/v1/messages/${tail}${query}` }), 401, 'UNAUTHENTICATED');
      },
    );

    it('GET /v1/messages with a bad query', async () => {
      expectEnvelope(await request({ method: 'GET', url: '/v1/messages?limit=0&cursor=' }), 401, 'UNAUTHENTICATED');
    });

    it.each(['schedule', 'send'])('%s: 401 comes before the delivery guard', async (action) => {
      const res = await request({ method: 'POST', url: `/v1/messages/${someId}/${action}` });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect((res.json() as ErrorBody).error.details).toBeUndefined();
    });

    it('an expired token with a bad id is 401', async () => {
      const res = await request({
        method: 'GET',
        url: '/v1/messages/not-a-uuid',
        headers: bearer(await sign({ expiresAt: Math.floor(Date.now() / 1000) - 60 })),
      });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });
  });

  // --- POST /v1/messages ----------------------------------------------------------------------

  describe('POST /v1/messages', () => {
    const post = (body: unknown, key: string | null = KEY) =>
      request({
        method: 'POST',
        url: '/v1/messages',
        payload: JSON.stringify(body),
        headers: { ...jsonHeaders(userToken), ...(key === null ? {} : { 'idempotency-key': key }) },
      });
    const valid = { channel: 'email', contact_id: someId };

    describe('Idempotency-Key header', () => {
      it('is required: a missing header is 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
        const res = await post(valid, null);
        expectEnvelope(res, 400, 'IDEMPOTENCY_KEY_REQUIRED');
        expect(message(res)).toBe('idempotency-key header is required');
        expect((res.json() as ErrorBody).error.details).toBeUndefined();
      });

      it('is required: an empty header is 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
        expectEnvelope(await post(valid, ''), 400, 'IDEMPOTENCY_KEY_REQUIRED');
      });

      it.each([
        ['1 character', 'a', 'Too small: expected string to have >=8 characters'],
        ['7 characters', 'a'.repeat(7), 'Too small: expected string to have >=8 characters'],
        ['201 characters', 'a'.repeat(201), 'Too big: expected string to have <=200 characters'],
      ])('rejects a key of %s with path ""', async (_what, key, expected) => {
        const res = await post(valid, key);
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
        expect(message(res)).toBe(VALIDATION_MESSAGE);
        expect(detail(res)).toBe(expected);
      });

      it.each([['8', 8], ['200', 200]])('lets a key of %s characters through (it then needs the database)', async (_what, length) => {
        expectEnvelope(await post(valid, 'k'.repeat(length)), 503, 'UPSTREAM_UNAVAILABLE');
      });

      it('is checked before the body: a bad key hides body errors', async () => {
        expectEnvelope(await post({}, 'short'), 400, 'VALIDATION_ERROR', ['']);
        expectEnvelope(await post({}, null), 400, 'IDEMPOTENCY_KEY_REQUIRED');
      });

      it('is not reached for malformed JSON: Fastify rejects it first, with no details', async () => {
        const res = await request({
          method: 'POST',
          url: '/v1/messages',
          payload: '{bad',
          headers: jsonHeaders(userToken),
        });
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect((res.json() as ErrorBody).error.details).toBeUndefined();
      });
    });

    describe('body parsing', () => {
      it('reports a missing channel for an empty object', async () => {
        const res = await post({});
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['channel']);
        expect(message(res)).toBe(VALIDATION_MESSAGE);
        expect(detail(res)).toBe('Invalid option: expected one of "email"|"linkedin"|"sms"|"in_app"');
      });

      it.each([
        ['an unknown channel', 'fax'],
        ['an empty string', ''],
        ['an uppercase channel', 'EMAIL'],
        ['null', null],
        ['a number', 5],
      ])('rejects channel as %s', async (_what, channel) => {
        expectEnvelope(await post({ ...valid, channel }), 400, 'VALIDATION_ERROR', ['channel']);
      });

      it.each(['email', 'linkedin', 'sms', 'in_app'])('accepts channel %s', async (channel) => {
        expectEnvelope(await post({ channel, contact_id: someId }), 503, 'UPSTREAM_UNAVAILABLE');
      });

      it.each(['application_id', 'contact_id'])('rejects a non-uuid %s', async (field) => {
        const res = await post({ channel: 'email', [field]: 'not-a-uuid' });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', [field]);
        expect(detail(res)).toBe('Invalid UUID');
      });

      it.each(['application_id', 'contact_id'])('rejects an empty and a numeric %s', async (field) => {
        expectEnvelope(await post({ channel: 'email', [field]: '' }), 400, 'VALIDATION_ERROR', [field]);
        expectEnvelope(await post({ channel: 'email', [field]: 5 }), 400, 'VALIDATION_ERROR', [field]);
      });

      it('rejects a subject of 401 characters and accepts 400', async () => {
        const res = await post({ ...valid, subject: 'a'.repeat(401) });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['subject']);
        expect(detail(res)).toBe('Too big: expected string to have <=400 characters');
        expectEnvelope(await post({ ...valid, subject: 'a'.repeat(400) }), 503, 'UPSTREAM_UNAVAILABLE');
      });

      it('rejects a numeric and a null subject', async () => {
        const res = await post({ ...valid, subject: 5 });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['subject']);
        expect(detail(res)).toBe('Invalid input: expected string, received number');
        expectEnvelope(await post({ ...valid, subject: null }), 400, 'VALIDATION_ERROR', ['subject']);
      });

      it('rejects an empty body text', async () => {
        const res = await post({ ...valid, body: '' });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['body']);
        expect(detail(res)).toBe('Too small: expected string to have >=1 characters');
      });

      it('rejects a body text of 10001 characters and accepts 10000', async () => {
        const res = await post({ ...valid, body: 'a'.repeat(10_001) });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['body']);
        expect(detail(res)).toBe('Too big: expected string to have <=10000 characters');
        expectEnvelope(await post({ ...valid, body: 'a'.repeat(10_000) }), 503, 'UPSTREAM_UNAVAILABLE');
      });

      it('rejects a numeric body text', async () => {
        expectEnvelope(await post({ ...valid, body: 5 }), 400, 'VALIDATION_ERROR', ['body']);
      });

      it('reports every bad field once, in schema order', async () => {
        const res = await post({ application_id: 'x', contact_id: 'y', channel: 'z', subject: 1, body: '' });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['application_id', 'contact_id', 'channel', 'subject', 'body']);
      });

      it('strips unknown keys instead of rejecting them', async () => {
        expectEnvelope(await post({ ...valid, user_id: randomUUID(), status: 'sent', extra: 1 }), 503, 'UPSTREAM_UNAVAILABLE');
      });

      it('requires at least one of application_id or contact_id: 400 with no details', async () => {
        const res = await post({ channel: 'email' });
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(message(res)).toBe('At least one of application_id or contact_id is required');
        expect((res.json() as ErrorBody).error.details).toBeUndefined();
      });

      it('treats null ids like missing ones', async () => {
        const res = await post({ channel: 'email', application_id: null, contact_id: null });
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(message(res)).toBe('At least one of application_id or contact_id is required');
      });

      it('checks field errors before the "at least one id" rule', async () => {
        expectEnvelope(await post({ channel: 'fax' }), 400, 'VALIDATION_ERROR', ['channel']);
      });

      it.each([
        ['an application_id', { channel: 'email', application_id: someId }],
        ['a contact_id', { channel: 'sms', contact_id: someId }],
        ['both ids', { channel: 'linkedin', application_id: someId, contact_id: randomUUID() }],
      ])('passes a valid body with %s on to the database (503 UPSTREAM_UNAVAILABLE)', async (_what, body) => {
        expectEnvelope(await post(body), 503, 'UPSTREAM_UNAVAILABLE');
      });
    });

    describe('malformed bodies', () => {
      const raw = (payload: string | undefined, headers: Record<string, string>) =>
        request({ method: 'POST', url: '/v1/messages', payload, headers: { ...headers, 'idempotency-key': KEY } });

      it('rejects an empty payload with a JSON content type: 400, no details', async () => {
        const res = await raw(undefined, jsonHeaders(userToken));
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(message(res)).toBe("Body cannot be empty when content-type is set to 'application/json'");
        expect((res.json() as ErrorBody).error.details).toBeUndefined();
      });

      it('rejects malformed JSON: 400, no details', async () => {
        const res = await raw('{bad', jsonHeaders(userToken));
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(message(res)).toBe("Body is not valid JSON but content-type is set to 'application/json'");
        expect((res.json() as ErrorBody).error.details).toBeUndefined();
      });

      it.each([
        ['null', 'null', 'Invalid input: expected object, received null'],
        ['an array', '[]', 'Invalid input: expected object, received array'],
        ['a string', '"x"', 'Invalid input: expected object, received string'],
      ])('rejects %s as the whole body with path ""', async (_what, payload, expected) => {
        const res = await raw(payload, jsonHeaders(userToken));
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
        expect(detail(res)).toBe(expected);
      });

      it('rejects a body with no content type as 415', async () => {
        expectEnvelope(await raw('{}', bearer(userToken)), 415, 'UNSUPPORTED_MEDIA_TYPE');
      });
    });
  });

  // --- GET /v1/messages -----------------------------------------------------------------------

  describe('GET /v1/messages', () => {
    const list = (query = '') => request({ method: 'GET', url: `/v1/messages${query === '' ? '' : `?${query}`}`, headers: bearer(userToken) });

    it.each([
      ['limit=0', 'Too small: expected number to be >=1'],
      ['limit=101', 'Too big: expected number to be <=100'],
      ['limit=-1', 'Too small: expected number to be >=1'],
      ['limit=abc', 'Invalid input: expected number, received NaN'],
      ['limit=1.5', 'Invalid input: expected int, received number'],
      ['limit=', 'Too small: expected number to be >=1'],
      ['limit=1&limit=2', 'Invalid input: expected number, received NaN'],
    ])('rejects ?%s with path "limit"', async (query, expected) => {
      const res = await list(query);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['limit']);
      expect(message(res)).toBe(VALIDATION_MESSAGE);
      expect(detail(res)).toBe(expected);
    });

    it('rejects an empty cursor with path "cursor"', async () => {
      const res = await list('cursor=');
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['cursor']);
      expect(detail(res)).toBe('Too small: expected string to have >=1 characters');
    });

    it('reports both fields when limit and cursor are bad, limit first', async () => {
      expectEnvelope(await list('limit=0&cursor='), 400, 'VALIDATION_ERROR', ['limit', 'cursor']);
    });

    it.each([[''], ['limit=1'], ['limit=100'], ['foo=1&bar=2'], ['limit=10&foo=1']])('lets "?%s" through to the database (503)', async (query) => {
      expectEnvelope(await list(query), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it.each([['not-a-cursor'], ['e30'], [encodeCursor({ createdAt: 'yesterday', id: someId })], [encodeCursor({ createdAt: '2026-01-01 00:00:00+00', id: 'nope' })]])(
      'rejects the junk cursor "%s" with path "cursor" before the database',
      async (cursor) => {
        const res = await list(`cursor=${cursor}`);
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['cursor']);
        expect(message(res)).toBe('Invalid cursor');
        expect(detail(res)).toBe('Not a cursor this API issued');
      },
    );

    it('lets a well-formed cursor through to the database (503)', async () => {
      const cursor = encodeCursor({ createdAt: '2026-01-01 00:00:00+00', id: someId });
      expectEnvelope(await list(`cursor=${cursor}&limit=5`), 503, 'UPSTREAM_UNAVAILABLE');
    });
  });

  // --- GET /v1/messages/:id -------------------------------------------------------------------

  describe('GET /v1/messages/:id', () => {
    const get = (id: string) => request({ method: 'GET', url: `/v1/messages/${id}`, headers: bearer(userToken) });

    it.each([['not-a-uuid'], ['123'], ['00000000-0000-0000-0000-00000000000'], ['zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz']])('rejects the id "%s" with path "id"', async (id) => {
      const res = await get(id);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['id']);
      expect(message(res)).toBe(VALIDATION_MESSAGE);
      expect(detail(res)).toBe('Invalid UUID');
    });

    it('passes a valid id on to the database (503 UPSTREAM_UNAVAILABLE)', async () => {
      expectEnvelope(await get(someId), 503, 'UPSTREAM_UNAVAILABLE');
    });
  });

  // --- POST /v1/messages/:id/mark-sent --------------------------------------------------------

  describe('POST /v1/messages/:id/mark-sent', () => {
    const mark = (payload?: string, id: string = someId, headers: Record<string, string> = jsonHeaders(userToken)) =>
      request({ method: 'POST', url: `/v1/messages/${id}/mark-sent`, payload, headers });

    it.each([['not-a-uuid'], ['123']])('rejects the id "%s" with path "id"', async (id) => {
      const res = await mark('{}', id);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['id']);
      expect(detail(res)).toBe('Invalid UUID');
    });

    it('checks the id before the body: a bad id plus a bad note is 400 for id only', async () => {
      expectEnvelope(await mark('{"note":5}', 'not-a-uuid'), 400, 'VALIDATION_ERROR', ['id']);
    });

    it('accepts an empty object (503: it then needs the database)', async () => {
      expectEnvelope(await mark('{}'), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('accepts no body at all and no content type (503)', async () => {
      expectEnvelope(await mark(undefined, someId, bearer(userToken)), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('rejects no body with a JSON content type (Fastify empty-body 400)', async () => {
      expectEnvelope(await mark(undefined), 400, 'VALIDATION_ERROR');
    });

    it('ignores unknown keys', async () => {
      expectEnvelope(await mark('{"foo":1}'), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('rejects a numeric note', async () => {
      const res = await mark('{"note":5}');
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['note']);
      expect(detail(res)).toBe('Invalid input: expected string, received number');
    });

    it('rejects a null note (optional, not nullable)', async () => {
      expectEnvelope(await mark('{"note":null}'), 400, 'VALIDATION_ERROR', ['note']);
    });

    it('rejects a note of 501 characters and accepts 500', async () => {
      const res = await mark(JSON.stringify({ note: 'a'.repeat(501) }));
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['note']);
      expect(detail(res)).toBe('Too big: expected string to have <=500 characters');
      expectEnvelope(await mark(JSON.stringify({ note: 'a'.repeat(500) })), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('accepts a whitespace-only note (it is trimmed, and nothing requires a minimum)', async () => {
      expectEnvelope(await mark(JSON.stringify({ note: '   ' })), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('trims before it counts: 500 characters plus padding is accepted', async () => {
      expectEnvelope(await mark(JSON.stringify({ note: `  ${'a'.repeat(500)}  ` })), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it.each([
      ['an array', '[]', 'Invalid input: expected object, received array'],
      ['a string', '"x"', 'Invalid input: expected object, received string'],
    ])('rejects %s as the whole body with path ""', async (_what, payload, expected) => {
      const res = await mark(payload);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
      expect(detail(res)).toBe(expected);
    });

    it('QUIRK: a JSON null body passes (the handler turns it into {}) and reaches the database (503)', async () => {
      expectEnvelope(await mark('null'), 503, 'UPSTREAM_UNAVAILABLE');
    });

    it('rejects malformed JSON: 400, no details', async () => {
      const res = await mark('{bad');
      expectEnvelope(res, 400, 'VALIDATION_ERROR');
      expect((res.json() as ErrorBody).error.details).toBeUndefined();
    });

    it('rejects an empty payload with a JSON content type: 400, no details', async () => {
      const res = await mark(undefined);
      expectEnvelope(res, 400, 'VALIDATION_ERROR');
      expect(message(res)).toBe("Body cannot be empty when content-type is set to 'application/json'");
      expect((res.json() as ErrorBody).error.details).toBeUndefined();
    });

    it('rejects an unsupported content type as 415', async () => {
      const res = await mark('<a/>', someId, { ...bearer(userToken), 'content-type': 'application/xml' });
      expectEnvelope(res, 415, 'UNSUPPORTED_MEDIA_TYPE');
    });

    it('treats text/plain as a string body: 400 with path "" (Fastify parses it, the schema rejects it)', async () => {
      const res = await mark('note=hi', someId, { ...bearer(userToken), 'content-type': 'text/plain' });
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
    });
  });

  // --- schedule and send: the delivery guard hides all validation -----------------------------

  describe.each(['schedule', 'send'])('POST /v1/messages/:id/%s with delivery disabled', (action) => {
    const call = (id: string, payload: string | undefined, headers: Record<string, string> = jsonHeaders(userToken)) =>
      request({ method: 'POST', url: `/v1/messages/${id}/${action}`, payload, headers });

    function expectGuard(res: { statusCode: number; body: string; json: () => unknown }) {
      expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
      expect(message(res)).toBe(
        'Atlas does not deliver messages yet. Copy the draft or open it in your own email app, then record it with POST /v1/messages/:id/mark-sent.',
      );
      expect((res.json() as ErrorBody).error.details).toEqual({ reason: 'delivery_disabled', alternative: 'POST /v1/messages/:id/mark-sent' });
    }

    it('answers 503 delivery_disabled for a valid id and a valid body', async () => {
      expectGuard(await call(someId, JSON.stringify({ scheduled_for: '2999-01-01T00:00:00Z' })));
    });

    it('QUIRK: answers 503, not 400, for a bad id', async () => {
      expectGuard(await call('not-a-uuid', '{}'));
    });

    it('QUIRK: answers 503, not 400, for a bad body', async () => {
      expectGuard(await call(someId, '{"scheduled_for":"yesterday"}'));
      expectGuard(await call(someId, '[]'));
      expectGuard(await call(someId, '{}'));
    });

    it('answers 400, not 503, for malformed JSON: body parsing runs before the preHandler guard', async () => {
      const res = await call(someId, '{bad');
      expectEnvelope(res, 400, 'VALIDATION_ERROR');
    });

    it('answers 503 with no body and no content type', async () => {
      expectGuard(await call(someId, undefined, bearer(userToken)));
    });
  });

  // --- probes and unknown routes --------------------------------------------------------------

  describe('probes and unknown routes', () => {
    it('/health is 503 degraded: the database is unreachable', async () => {
      const res = await request({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ status: 'degraded', service: 'outreach-service' });
    });

    it('/metrics is 200 without a token', async () => {
      const res = await request({ method: 'GET', url: '/metrics' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('service="outreach-service"');
    });

    it.each([
      ['GET', '/nope'],
      ['DELETE', '/v1/messages'],
      ['PUT', '/v1/messages/x'],
      ['POST', '/health'],
      ['GET', '/v1/messages/x/send'],
      ['POST', '/v1/messages/x/unknown'],
    ] as const)('%s %s is 404 NOT_FOUND', async (method, url) => {
      const res = await request({ method, url });
      expectEnvelope(res, 404, 'NOT_FOUND');
      expect(message(res)).toBe('Route not found');
    });
  });
});
