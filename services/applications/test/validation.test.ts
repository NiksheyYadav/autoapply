import { randomUUID } from 'node:crypto';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTokenVerifierConfig } from '@atlas/auth-kit';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { createBroker } from '@atlas/messaging';
import { createSilentLogger } from '@atlas/utils';
import { buildApp } from '../src/app.js';
import { loadApplicationsServiceEnv } from '../src/env.js';

/**
 * Schema-validation tests for the public routes of applications-service (backlog A6). No database:
 * nothing listens on port 1, so every request below must be answered before it needs one. A request
 * that reaches the database comes back as 503 UPSTREAM_UNAVAILABLE, which fails these tests.
 *
 * Each case pins the exact status, `error.code` and `error.details[].path`. Body-shape fuzzing
 * (malformed JSON, wrong content type, oversize body) lives in body-fuzz.test.ts and is not repeated.
 *
 * Observed behaviour worth knowing (asserted below; none of it was changed):
 * - Auth runs first. An invalid body with no valid token is 401, never 400.
 * - The Bearer scheme is matched case-sensitively: `bearer <token>` is 401 "Missing bearer token"
 *   (RFC 7235 says schemes are case-insensitive). Same gap as services/auth (A4).
 * - Idempotency-Key errors have `details[].path` of "" (the key is a header, not a body field), and a
 *   too-short or too-long key is a generic VALIDATION_ERROR, while a missing or empty one is
 *   IDEMPOTENCY_KEY_REQUIRED. The header is checked before the body, so a bad key hides body errors.
 * - `cursor` is validated for min length 1 only. Its real format is checked later, in the repo layer,
 *   after auth and query parsing (a junk cursor is 400 "Invalid cursor" with path "cursor").
 * - `scope` is parsed separately from the query schema: its error has `path: ""`, not "scope".
 * - Unknown query keys (for example `foo=1`) are ignored, not rejected.
 * - A role of admin/owner with no organization is 400 (not 403) on scope=organization; a plain user
 *   is 403 FORBIDDEN. A job_id with scope=organization is 400 and is checked before the role.
 */

const SUPABASE_URL = 'https://test-project.supabase.co';
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_validation';
const VALIDATION_MESSAGE = 'Request failed validation';

interface SignOptions {
  readonly issuer?: string;
  readonly audience?: string;
  readonly expiresAt?: number;
  readonly appMetadata?: Record<string, unknown>;
}

describe('applications-service schema validation on public routes', () => {
  let app: FastifyInstance;
  let handle: DatabaseHandle;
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
      new SignJWT({ session_id: randomUUID(), email: 'validation@example.com', app_metadata: options.appMetadata ?? {} })
        .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
        .setSubject(randomUUID())
        .setIssuer(options.issuer ?? `${SUPABASE_URL}/auth/v1`)
        .setAudience(options.audience ?? 'authenticated')
        .setIssuedAt()
        .setExpirationTime(options.expiresAt ?? Math.floor(Date.now() / 1000) + 900)
        .sign(privateKey);
    userToken = await sign();

    const env = loadApplicationsServiceEnv({
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PORT: '4005',
      SUPABASE_URL,
      LOG_LEVEL: 'fatal',
      RATE_LIMIT_MAX: '100000',
    });
    handle = createDatabase({ url: env.DATABASE_URL });
    app = buildApp({
      db: handle.db,
      sql: handle.sql,
      env,
      logger: createSilentLogger(),
      broker: createBroker({ driver: 'memory', logger: createSilentLogger() }),
      tokenVerifier: createTokenVerifierConfig(env),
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
      headers: { 'x-forwarded-for': `10.4.${(counter >> 8) & 255}.${counter & 255}`, ...options.headers },
    });
  }

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const jsonHeaders = (token: string = userToken, idempotencyKey: string | null = 'validation-key-1') => ({
    ...bearer(token),
    'content-type': 'application/json',
    ...(idempotencyKey === null ? {} : { 'idempotency-key': idempotencyKey }),
  });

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

  const validBody = () => JSON.stringify({ job_id: someId, resume_id: someId });

  // --- authentication: the same on all four routes -------------------------------------------

  const ROUTES: ReadonlyArray<readonly [string, 'POST' | 'GET', string, string | undefined]> = [
    ['POST /v1/applications', 'POST', '/v1/applications', validBody()],
    ['GET /v1/applications', 'GET', '/v1/applications', undefined],
    ['GET /v1/applications/:id', 'GET', `/v1/applications/${someId}`, undefined],
    ['POST /v1/applications/:id/events', 'POST', `/v1/applications/${someId}/events`, '{"to_status":"queued"}'],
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
          'idempotency-key': 'validation-key-1',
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
      expect(res.json().error.message).toBe('Missing bearer token');
    });

    it('answers 401 for a token that is not a JWT', async () => {
      const res = await send('Bearer garbage');
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(res.json().error.message).toBe('Access token is invalid');
    });

    it('answers 401 for an expired token', async () => {
      const res = await send(`Bearer ${await sign({ expiresAt: Math.floor(Date.now() / 1000) - 60 })}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(res.json().error.message).toBe('Access token has expired');
    });

    it('answers 401 for the wrong audience', async () => {
      const res = await send(`Bearer ${await sign({ audience: 'anon' })}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(res.json().error.message).toBe('Access token is invalid');
    });

    it('answers 401 for the wrong issuer', async () => {
      const res = await send(`Bearer ${await sign({ issuer: 'https://other-project.supabase.co/auth/v1' })}`);
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
      expect(res.json().error.message).toBe('Access token is invalid');
    });
  });

  describe('an invalid request without a valid token is 401, not 400', () => {
    it('POST /v1/applications with a body that would fail validation', async () => {
      const res = await request({
        method: 'POST',
        url: '/v1/applications',
        payload: '{"job_id":5,"mode":"bogus"}',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'x' },
      });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });

    it('POST /v1/applications/:id/events with a bad id and a bad body', async () => {
      const res = await request({
        method: 'POST',
        url: '/v1/applications/not-a-uuid/events',
        payload: '{"to_status":"approved"}',
        headers: { 'content-type': 'application/json' },
      });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });

    it('GET /v1/applications/:id with a bad id', async () => {
      expectEnvelope(await request({ method: 'GET', url: '/v1/applications/not-a-uuid' }), 401, 'UNAUTHENTICATED');
    });

    it('GET /v1/applications with a bad query and an expired token', async () => {
      const res = await request({
        method: 'GET',
        url: '/v1/applications?limit=0&scope=everything',
        headers: bearer(await sign({ expiresAt: Math.floor(Date.now() / 1000) - 60 })),
      });
      expectEnvelope(res, 401, 'UNAUTHENTICATED');
    });
  });

  // --- POST /v1/applications ------------------------------------------------------------------

  describe('POST /v1/applications', () => {
    const post = (body: unknown, idempotencyKey: string | null = 'validation-key-1') =>
      request({ method: 'POST', url: '/v1/applications', payload: JSON.stringify(body), headers: jsonHeaders(userToken, idempotencyKey) });

    describe('Idempotency-Key', () => {
      it('is required: a missing header is 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
        const res = await post({ job_id: someId, resume_id: someId }, null);
        expectEnvelope(res, 400, 'IDEMPOTENCY_KEY_REQUIRED');
        expect(res.json().error.message).toBe('idempotency-key header is required');
        expect(res.json().error.details).toBeUndefined();
      });

      it('is required: an empty header is 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
        expectEnvelope(await post({ job_id: someId, resume_id: someId }, ''), 400, 'IDEMPOTENCY_KEY_REQUIRED');
      });

      it('is checked before the body: a missing key hides body errors', async () => {
        expectEnvelope(await post({}, null), 400, 'IDEMPOTENCY_KEY_REQUIRED');
      });

      it.each([
        ['one character', 'a'],
        ['7 characters', 'abcdefg'],
      ])('rejects a key of %s with path ""', async (_what, key) => {
        const res = await post({ job_id: someId, resume_id: someId }, key);
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
        expect(res.json().error.message).toBe(VALIDATION_MESSAGE);
        expect(res.json().error.details[0].message).toBe('Too small: expected string to have >=8 characters');
      });

      it('rejects a key of 201 characters with path ""', async () => {
        const res = await post({ job_id: someId, resume_id: someId }, 'k'.repeat(201));
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
        expect(res.json().error.details[0].message).toBe('Too big: expected string to have <=200 characters');
      });

      it.each([
        ['8 characters', 'a'.repeat(8)],
        ['200 characters', 'a'.repeat(200)],
      ])('lets a key of %s through key validation (it then needs the database)', async (_what, key) => {
        const res = await post({ job_id: someId, resume_id: someId }, key);
        expectEnvelope(res, 503, 'UPSTREAM_UNAVAILABLE');
      });
    });

    describe('body fields', () => {
      const notUuid = /^Invalid UUID$/;

      it('reports a missing job_id', async () => {
        const res = await post({ resume_id: someId });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['job_id']);
        expect(res.json().error.details[0].message).toBe('Invalid input: expected string, received undefined');
      });

      it('reports a missing resume_id', async () => {
        const res = await post({ job_id: someId });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['resume_id']);
        expect(res.json().error.details[0].message).toBe('Invalid input: expected string, received undefined');
      });

      it('reports both missing ids, job_id first', async () => {
        expectEnvelope(await post({}), 400, 'VALIDATION_ERROR', ['job_id', 'resume_id']);
      });

      it.each([
        ['job_id', 'a non-uuid string', 'not-a-uuid', notUuid],
        ['job_id', 'an empty string', '', notUuid],
        ['job_id', 'a number', 5, /received number$/],
        ['job_id', 'null', null, /received null$/],
        ['resume_id', 'a non-uuid string', 'not-a-uuid', notUuid],
        ['resume_id', 'an empty string', '', notUuid],
        ['resume_id', 'a number', 5, /received number$/],
        ['resume_id', 'null', null, /received null$/],
      ] as const)('rejects %s as %s', async (field, _what, value, message) => {
        const body = { job_id: someId, resume_id: someId, [field]: value };
        const res = await post(body);
        expectEnvelope(res, 400, 'VALIDATION_ERROR', [field]);
        expect(res.json().error.details[0].message).toMatch(message);
      });

      it('reports each bad field once, in schema order', async () => {
        expectEnvelope(await post({ job_id: 1, resume_id: 'x', mode: 'bogus' }), 400, 'VALIDATION_ERROR', ['job_id', 'resume_id', 'mode']);
      });

      it.each([
        ['bogus', 'bogus'],
        ['an empty string', ''],
        ['a number', 1],
        ['upper case', 'MANUAL'],
      ])('rejects mode as %s', async (_what, mode) => {
        const res = await post({ job_id: someId, resume_id: someId, mode });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['mode']);
        expect(res.json().error.details[0].message).toBe('Invalid option: expected one of "auto"|"manual"|"review"');
      });

      it('refuses mode "auto" with valid ids before touching the database', async () => {
        const res = await post({ job_id: someId, resume_id: someId, mode: 'auto' });
        expectEnvelope(res, 400, 'VALIDATION_ERROR', ['mode']);
        expect(res.json().error.message).toMatch(/^Mode "auto" cannot be used: automatic submission is not available yet/);
      });

      it('checks ids before the auto-mode rule', async () => {
        expectEnvelope(await post({ job_id: 'x', resume_id: someId, mode: 'auto' }), 400, 'VALIDATION_ERROR', ['job_id']);
      });
    });
  });

  // --- POST /v1/applications/:id/events -------------------------------------------------------

  describe('POST /v1/applications/:id/events', () => {
    const postEvent = (id: string, body: unknown) =>
      request({ method: 'POST', url: `/v1/applications/${id}/events`, payload: JSON.stringify(body), headers: jsonHeaders(userToken, null) });
    const STATUS_MESSAGE = 'Invalid option: expected one of "draft"|"queued"|"submitting"|"submitted"|"acknowledged"|"interviewing"|"offer"|"rejected"|"withdrawn"|"failed"';

    it('rejects a non-uuid id with path "id"', async () => {
      const res = await postEvent('not-a-uuid', { to_status: 'queued' });
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['id']);
      expect(res.json().error.details[0].message).toBe('Invalid UUID');
    });

    it('checks the id before the body', async () => {
      expectEnvelope(await postEvent('not-a-uuid', {}), 400, 'VALIDATION_ERROR', ['id']);
    });

    it('rejects a missing to_status', async () => {
      const res = await postEvent(someId, {});
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['to_status']);
      expect(res.json().error.details[0].message).toBe(STATUS_MESSAGE);
    });

    it.each([
      ['an unknown status', 'approved'],
      ['an empty string', ''],
      ['a number', 5],
      ['null', null],
      ['upper case', 'SUBMITTED'],
    ])('rejects to_status as %s', async (_what, to_status) => {
      const res = await postEvent(someId, { to_status });
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['to_status']);
      expect(res.json().error.details[0].message).toBe(STATUS_MESSAGE);
    });

    it('rejects a numeric note', async () => {
      const res = await postEvent(someId, { to_status: 'queued', note: 5 });
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['note']);
      expect(res.json().error.details[0].message).toBe('Invalid input: expected string, received number');
    });

    it('rejects a null note (the field is optional, not nullable)', async () => {
      expectEnvelope(await postEvent(someId, { to_status: 'queued', note: null }), 400, 'VALIDATION_ERROR', ['note']);
    });

    it('rejects a note of 2001 characters', async () => {
      const res = await postEvent(someId, { to_status: 'queued', note: 'n'.repeat(2001) });
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['note']);
      expect(res.json().error.details[0].message).toBe('Too big: expected string to have <=2000 characters');
    });

    it('reports a bad status and a bad note together, in schema order', async () => {
      expectEnvelope(await postEvent(someId, { to_status: 'approved', note: 5 }), 400, 'VALIDATION_ERROR', ['to_status', 'note']);
    });

    it('lets a note of exactly 2000 characters through validation (it then needs the database)', async () => {
      expectEnvelope(await postEvent(someId, { to_status: 'queued', note: 'n'.repeat(2000) }), 503, 'UPSTREAM_UNAVAILABLE');
    });
  });

  // --- GET /v1/applications/:id ---------------------------------------------------------------

  describe('GET /v1/applications/:id', () => {
    it.each([['not-a-uuid'], ['123'], ['00000000-0000-0000-0000-00000000000']])('rejects the id "%s" with path "id"', async (id) => {
      const res = await request({ method: 'GET', url: `/v1/applications/${id}`, headers: bearer(userToken) });
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['id']);
      expect(res.json().error.details[0].message).toBe('Invalid UUID');
    });
  });

  // --- GET /v1/applications -------------------------------------------------------------------

  describe('GET /v1/applications query', () => {
    const list = (query: string, token: string = userToken) =>
      request({ method: 'GET', url: `/v1/applications${query === '' ? '' : `?${query}`}`, headers: bearer(token) });

    it.each([
      ['limit=0', 'limit', 'Too small: expected number to be >=1'],
      ['limit=101', 'limit', 'Too big: expected number to be <=100'],
      ['limit=abc', 'limit', 'Invalid input: expected number, received NaN'],
      ['limit=1.5', 'limit', 'Invalid input: expected int, received number'],
      ['cursor=', 'cursor', 'Too small: expected string to have >=1 characters'],
      ['job_id=not-a-uuid', 'job_id', 'Invalid UUID'],
      ['job_id=', 'job_id', 'Invalid UUID'],
    ])('rejects ?%s with path "%s"', async (query, path, message) => {
      const res = await list(query);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', [path]);
      expect(res.json().error.message).toBe(VALIDATION_MESSAGE);
      expect(res.json().error.details[0].message).toBe(message);
    });

    it('reports every bad parameter at once', async () => {
      expectEnvelope(await list('limit=0&cursor=&job_id=x'), 400, 'VALIDATION_ERROR', ['limit', 'cursor', 'job_id']);
    });

    it.each([['everything'], ['MINE'], ['']])('rejects scope=%s, with path "" because scope is parsed outside the query schema', async (scope) => {
      const res = await list(`scope=${scope}`);
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['']);
      expect(res.json().error.details[0].message).toBe('Invalid option: expected one of "mine"|"organization"');
    });

    it('checks the query schema before scope', async () => {
      expectEnvelope(await list('limit=0&scope=everything'), 400, 'VALIDATION_ERROR', ['limit']);
    });

    it('rejects a cursor this API did not issue, with path "cursor" (checked after the query schema)', async () => {
      const res = await request({ method: 'GET', url: '/v1/applications?cursor=zzz', headers: bearer(userToken) });
      // `cursor=zzz` passes the schema (min length 1) and is only judged when the repo decodes it.
      expectEnvelope(res, 400, 'VALIDATION_ERROR', ['cursor']);
      expect(res.json().error.message).toBe('Invalid cursor');
    });

    describe('scope=organization', () => {
      it('is 403 FORBIDDEN for a plain user', async () => {
        const res = await list('scope=organization');
        expectEnvelope(res, 403, 'FORBIDDEN');
        expect(res.json().error.details).toBeUndefined();
      });

      it('is 400 for any role when job_id is also given, before the role is checked', async () => {
        const admin = await sign({ appMetadata: { role: 'admin' } });
        for (const token of [userToken, admin]) {
          const res = await list(`scope=organization&job_id=${someId}`, token);
          expectEnvelope(res, 400, 'VALIDATION_ERROR');
          expect(res.json().error.message).toBe('job_id cannot be combined with scope=organization');
          expect(res.json().error.details).toBeUndefined();
        }
      });

      it.each([['admin'], ['owner']])('is 400 for %s with no organization', async (role) => {
        const res = await list('scope=organization', await sign({ appMetadata: { role } }));
        expectEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(res.json().error.message).toBe('This account is not attached to an organization');
        expect(res.json().error.details).toBeUndefined();
      });

      it('is 401 for a token whose role claim is not one the token schema knows', async () => {
        const res = await list('scope=organization', await sign({ appMetadata: { role: 'superuser', org_id: randomUUID() } }));
        expectEnvelope(res, 401, 'UNAUTHENTICATED');
        expect(res.json().error.message).toBe('Access token has an invalid shape');
      });
    });

    it('ignores unknown query keys: the request goes on to need the database', async () => {
      expectEnvelope(await list('foo=1&limit=5'), 503, 'UPSTREAM_UNAVAILABLE');
    });
  });
});
