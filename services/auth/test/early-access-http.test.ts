import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createTokenVerifierConfig } from '@atlas/auth-kit';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { createLocalDriver } from '@atlas/storage';
import { createSilentLogger } from '@atlas/utils';
import { buildApp } from '../src/app.js';
import { loadAuthServiceEnv } from '../src/env.js';

/**
 * The early-access routes up to the point they would touch the database. Nothing listens on port 1:
 * every request below is refused (400 validation, 404 malformed code, 429 throttled) before a query
 * would run, which is itself part of what is checked: hostile input never reaches Postgres. The
 * Postgres-backed behaviour is in early-access.test.ts.
 */
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_early_access_http';

const opened: Array<{ app: FastifyInstance; handle: DatabaseHandle }> = [];

async function build(envOverrides: Record<string, string> = {}): Promise<FastifyInstance> {
  const env = loadAuthServiceEnv({
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    PORT: '4001',
    SUPABASE_URL: 'https://test-project.supabase.co',
    LOG_LEVEL: 'fatal',
    RATE_LIMIT_MAX: '100000',
    EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX: '100000',
    EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX: '100000',
    ...envOverrides,
  });
  const handle = createDatabase({ url: env.DATABASE_URL });
  const app = buildApp({
    db: handle.db,
    sql: handle.sql,
    env,
    logger: createSilentLogger(),
    tokenVerifier: createTokenVerifierConfig(env),
    storage: createLocalDriver({ root: join(tmpdir(), 'atlas-auth-early-access-http') }),
  });
  opened.push({ app, handle });
  await app.ready();
  return app;
}

afterEach(async () => {
  for (const { app, handle } of opened.splice(0)) {
    await app.close();
    await handle.close();
  }
});

const valid = { email: 'someone@example.com', interest: 'job_seeker', consent: true };

async function post(app: FastifyInstance, payload: unknown, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: '/v1/auth/early-access', payload: payload as never, headers });
}

describe('POST /v1/auth/early-access: input that is refused before any query', () => {
  it.each([
    ['no body at all', undefined],
    ['an empty object', {}],
    ['null', null],
    ['an array', [valid]],
  ])('rejects %s with a plain validation error', async (_label, payload) => {
    const app = await build();
    const res = await post(app, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses a body that is not JSON at all (a bare string is sent as text/plain)', async () => {
    const app = await build();
    expect((await post(app, 'someone@example.com')).statusCode).toBe(415);
  });

  it.each([
    ['not an address', 'not-an-email'],
    ['no domain dot', 'a@b'],
    ['empty', ''],
    ['only spaces', '   '],
    ['an address with a space inside', 'a b@example.com'],
    ['two at signs', 'a@b@example.com'],
    ['a header-injection attempt', 'a@example.com\r\nBcc: victim@example.com'],
    ['a newline inside it', 'a@exa\nmple.com'],
    ['a NUL byte', 'a\u0000@example.com'],
    ['an address over 254 characters', `${'a'.repeat(250)}@example.com`],
    ['a huge string', 'a'.repeat(100_000)],
    ['a number', 12345],
    ['an object', { $ne: null }],
    ['an array', ['a@example.com']],
  ])('rejects an email that is %s', async (_label, email) => {
    const app = await build();
    const res = await post(app, { ...valid, email });
    // 400 for a bad value; 413 only if the body outgrows the service-wide limit.
    expect([400, 413]).toContain(res.statusCode);
  });

  it.each([
    ['missing', undefined],
    ['false', false],
    ['the string "true"', 'true'],
    ['the number 1', 1],
    ['null', null],
  ])('refuses consent that is %s', async (_label, consent) => {
    const app = await build();
    const { consent: _drop, ...rest } = valid;
    const res = await post(app, consent === undefined ? rest : { ...rest, consent });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['missing', undefined],
    ['unknown', 'investor'],
    ['wrong case', 'Student'],
    ['a number', 7],
  ])('refuses an interest that is %s', async (_label, interest) => {
    const app = await build();
    const { interest: _drop, ...rest } = valid;
    const res = await post(app, interest === undefined ? rest : { ...rest, interest });
    expect(res.statusCode).toBe(400);
  });

  it.each([
    ['status', 'invited'],
    ['invited_at', '2026-01-01T00:00:00Z'],
    ['referred_by_code', 'ABCDEFGH'],
    ['referral_code', 'ABCDEFGH'],
    ['signup_id', '00000000-0000-0000-0000-000000000000'],
    ['created_at', '1999-01-01T00:00:00Z'],
    ['position', 1],
  ])('refuses a request that tries to set %s (no mass assignment)', async (key, value) => {
    const app = await build();
    const res = await post(app, { ...valid, [key]: value });
    expect(res.statusCode).toBe(400);
  });

  it('refuses a referral code or honeypot value that is absurdly long', async () => {
    const app = await build();
    expect((await post(app, { ...valid, ref: 'A'.repeat(33) })).statusCode).toBe(400);
    expect((await post(app, { ...valid, website: 'x'.repeat(201) })).statusCode).toBe(400);
  });

  it('answers every refusal in the same envelope, without echoing what was sent', async () => {
    const app = await build();
    const secret = 'distinctive-secret-local-part';
    const res = await post(app, { ...valid, email: `${secret}@`, interest: 'nope' });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(Object.keys(body)).toEqual(['error']);
    expect(Object.keys(body.error).sort()).toEqual(['code', 'details', 'message', 'request_id']);
    expect(res.body).not.toContain(secret);
  });

  it('refuses a body that is not JSON, and one that is too large', async () => {
    const app = await build({ BODY_LIMIT_BYTES: '2048' });
    const notJson = await app.inject({
      method: 'POST',
      url: '/v1/auth/early-access',
      payload: '{"email": ',
      headers: { 'content-type': 'application/json' },
    });
    expect(notJson.statusCode).toBe(400);
    const tooLarge = await post(app, { ...valid, website: 'x'.repeat(200), padding: 'y'.repeat(4000) });
    expect(tooLarge.statusCode).toBe(413);
  });
});

describe('GET /v1/auth/early-access/:code: a code that cannot be one is just "not found"', () => {
  it.each([
    ['too short', 'ABC'],
    ['too long', 'ABCDEFGHJ'],
    ['with look-alike characters', 'O0I1L0O1'],
    ['with punctuation', 'ABCD-FGH'],
    ['a path-traversal attempt', '..%2F..%2Fetc'],
    ['an SQL fragment', "';drop table x;--"],
  ])('answers 404 for a code that is %s, without querying', async (_label, code) => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: `/v1/auth/early-access/${code}` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('early-access rate limits', () => {
  it('throttles sign-ups per address, counting refused requests too', async () => {
    const app = await build({ EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX: '3' });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      statuses.push((await post(app, {})).statusCode);
    }
    expect(statuses).toEqual([400, 400, 400, 429, 429]);
    const throttled = await post(app, {});
    expect(throttled.json().error.code).toBe('RATE_LIMITED');
    expect(Number(throttled.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('gives each client address its own budget', async () => {
    const app = await build({ EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX: '2' });
    const as = (address: string) => ({ 'x-forwarded-for': address });
    const first = [] as number[];
    for (let attempt = 0; attempt < 3; attempt += 1) first.push((await post(app, {}, as('203.0.113.50'))).statusCode);
    expect(first).toEqual([400, 400, 429]);
    expect((await post(app, {}, as('203.0.113.51'))).statusCode).toBe(400);
  });

  it('keeps the lookup budget separate from the sign-up budget', async () => {
    const app = await build({ EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX: '2', EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX: '3' });
    await post(app, {});
    await post(app, {});
    expect((await post(app, {})).statusCode).toBe(429);

    const lookups: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      lookups.push((await app.inject({ method: 'GET', url: '/v1/auth/early-access/BADCODE' })).statusCode);
    }
    expect(lookups).toEqual([404, 404, 404, 429]);
  });

  it('uses the documented default budgets for a small public launch', () => {
    const env = loadAuthServiceEnv({
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PORT: '4001',
      SUPABASE_URL: 'https://test-project.supabase.co',
    });
    expect(env.EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX).toBe(30);
    expect(env.EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX).toBe(120);
    expect(env.EARLY_ACCESS_RATE_LIMIT_WINDOW).toBe('1 hour');
  });
});
