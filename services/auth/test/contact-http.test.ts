import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTokenVerifierConfig } from '@atlas/auth-kit';
import { createDatabase, type DatabaseHandle } from '@atlas/db';
import { createLocalDriver } from '@atlas/storage';
import { buildApp } from '../src/app.js';
import { loadAuthServiceEnv } from '../src/env.js';
import type { ContactNotice, ContactOutcome, OwnerNotifier } from '../src/lib/owner-notify.js';

/**
 * POST /v1/auth/contact. The route never touches the database, so nothing listens on port 1 and no
 * Postgres is needed: what is checked is the request schema, the answers for each outcome the
 * notifier can report, the rate limit, and that neither the address nor the message reaches a log
 * line or an error response.
 */
const UNREACHABLE_DATABASE_URL = 'postgres://atlas:atlas@127.0.0.1:1/atlas_contact_http';

const opened: Array<{ app: FastifyInstance; handle: DatabaseHandle }> = [];
const logLines: string[] = [];

function capturingLogger() {
  return pino(
    { level: 'trace' },
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        logLines.push(String(chunk));
        callback();
      },
    }),
  );
}

interface Built {
  app: FastifyInstance;
  received: ContactNotice[];
}

async function build(
  options: { outcome?: ContactOutcome; notifier?: 'none'; env?: Record<string, string> } = {},
): Promise<Built> {
  const received: ContactNotice[] = [];
  const notifier: OwnerNotifier = {
    signup: () => Promise.resolve(),
    contact: (notice) => {
      received.push(notice);
      return Promise.resolve(options.outcome ?? 'sent');
    },
  };
  const env = loadAuthServiceEnv({
    DATABASE_URL: UNREACHABLE_DATABASE_URL,
    PORT: '4001',
    SUPABASE_URL: 'https://test-project.supabase.co',
    LOG_LEVEL: 'fatal',
    RATE_LIMIT_MAX: '100000',
    CONTACT_RATE_LIMIT_MAX: '100000',
    ...options.env,
  });
  const handle = createDatabase({ url: env.DATABASE_URL });
  const app = buildApp({
    db: handle.db,
    sql: handle.sql,
    env,
    logger: capturingLogger(),
    tokenVerifier: createTokenVerifierConfig(env),
    storage: createLocalDriver({ root: join(tmpdir(), 'atlas-auth-contact-http') }),
    ...(options.notifier === 'none' ? {} : { ownerNotifier: notifier }),
  });
  opened.push({ app, handle });
  await app.ready();
  return { app, received };
}

afterEach(async () => {
  logLines.length = 0;
  for (const { app, handle } of opened.splice(0)) {
    await app.close();
    await handle.close();
  }
});

const EMAIL = 'Asha.Rao@Applicant.example';
const MESSAGE = 'Hello, how do I delete my account? It is urgent.';
const valid = { name: 'Asha Rao', email: EMAIL, message: MESSAGE };

async function post(app: FastifyInstance, payload: unknown, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: '/v1/auth/contact', payload: payload as never, headers });
}

describe('POST /v1/auth/contact: a message that is sent', () => {
  it('forwards the cleaned-up fields to the notifier and answers { ok: true }, uncached', async () => {
    const { app, received } = await build();
    const res = await post(app, {
      name: '  Asha Rao  ',
      email: `  ${EMAIL}  `,
      message: `  ${MESSAGE}\n\n  `,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      name: 'Asha Rao',
      email: 'asha.rao@applicant.example',
      message: MESSAGE,
    });
    expect(received[0]?.at).toBeInstanceOf(Date);
  });

  it.each([
    ['no name', { email: EMAIL, message: MESSAGE }],
    ['an empty name', { name: '', email: EMAIL, message: MESSAGE }],
    ['a blank name', { name: '   ', email: EMAIL, message: MESSAGE }],
  ])('passes no name on when there is %s', async (_label, payload) => {
    const { app, received } = await build();
    expect((await post(app, payload)).statusCode).toBe(200);
    expect(received[0]?.name).toBeUndefined();
  });

  it('keeps line breaks and tabs in the message', async () => {
    const { app, received } = await build();
    const message = 'First line\r\nSecond line\n\tIndented third line';
    expect((await post(app, { ...valid, message })).statusCode).toBe(200);
    expect(received[0]?.message).toBe(message);
  });

  it('accepts a message of exactly the shortest and the longest allowed length', async () => {
    const { app, received } = await build();
    expect((await post(app, { ...valid, message: 'x'.repeat(10) })).statusCode).toBe(200);
    expect((await post(app, { ...valid, message: 'y'.repeat(2000) })).statusCode).toBe(200);
    expect(received.map((n) => n.message.length)).toEqual([10, 2000]);
  });

  it('sends nothing and still answers like a success when a bot fills the hidden field', async () => {
    const { app, received } = await build();
    const res = await post(app, { ...valid, website: 'https://spam.example' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(received).toHaveLength(0);
  });
});

describe('POST /v1/auth/contact: when the message cannot be sent, the visitor is told', () => {
  it.each([
    ['failed', 503, 'UPSTREAM_UNAVAILABLE'],
    ['unavailable', 503, 'UPSTREAM_UNAVAILABLE'],
    ['limited', 429, 'RATE_LIMITED'],
  ] as const)('answers %s with %i %s, never a success', async (outcome, status, code) => {
    const { app } = await build({ outcome });
    const res = await post(app, valid);
    expect(res.statusCode).toBe(status);
    expect(res.json().error.code).toBe(code);
  });

  it('answers 503 when no mail provider is configured, instead of accepting a message that goes nowhere', async () => {
    const { app } = await build({ notifier: 'none' });
    const res = await post(app, valid);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('UPSTREAM_UNAVAILABLE');
  });
});

describe('POST /v1/auth/contact: input that is refused before anything is sent', () => {
  it.each([
    ['no body at all', undefined],
    ['an empty object', {}],
    ['null', null],
    ['an array', [valid]],
  ])('rejects %s with a plain validation error', async (_label, payload) => {
    const { app, received } = await build();
    const res = await post(app, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(received).toHaveLength(0);
  });

  it('refuses a body that is not JSON (a bare string is sent as text/plain)', async () => {
    const { app, received } = await build();
    expect((await post(app, MESSAGE)).statusCode).toBe(415);
    expect(received).toHaveLength(0);
  });

  it.each([
    ['not an address', 'not-an-email'],
    ['no domain dot', 'a@b'],
    ['empty', ''],
    ['two at signs', 'a@b@example.com'],
    ['an address with a space inside', 'a b@example.com'],
    ['a header-injection attempt', 'a@example.com\r\nBcc: victim@example.com'],
    ['a newline inside it', 'a@exa\nmple.com'],
    ['a NUL byte', 'a\u0000@example.com'],
    ['an address over 254 characters', `${'a'.repeat(250)}@example.com`],
    ['a number', 12345],
  ])('rejects an email that is %s', async (_label, email) => {
    const { app, received } = await build();
    expect((await post(app, { ...valid, email })).statusCode).toBe(400);
    expect(received).toHaveLength(0);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['only spaces', '          '],
    ['nine characters', '123456789'],
    ['nine characters padded with spaces', '   123456789   '],
    ['over 2000 characters', 'z'.repeat(2001)],
    ['a huge string', 'z'.repeat(200_000)],
    ['containing a NUL byte', `${MESSAGE}\u0000`],
    ['containing a bell character', `${MESSAGE}\u0007`],
    ['containing an escape character', `${MESSAGE}\u001b[31m`],
    ['an object', { text: MESSAGE }],
    ['a number', 1234567890],
  ])('rejects a message that is %s', async (_label, message) => {
    const { app, received } = await build();
    const res = await post(app, { ...valid, message });
    expect([400, 413]).toContain(res.statusCode);
    expect(received).toHaveLength(0);
  });

  it.each([
    ['a line break', 'Asha\nRao'],
    ['a carriage return', 'Asha\rRao'],
    ['a tab', 'Asha\tRao'],
    ['a NUL byte', 'Asha\u0000Rao'],
    ['over 100 characters', 'n'.repeat(101)],
    ['not a string', 42],
  ])('rejects a name with %s', async (_label, name) => {
    const { app, received } = await build();
    expect((await post(app, { ...valid, name })).statusCode).toBe(400);
    expect(received).toHaveLength(0);
  });

  it.each([
    ['a recipient', { to: 'victim@example.com' }],
    ['a sender', { from: 'ceo@example.com' }],
    ['a reply_to', { reply_to: 'victim@example.com' }],
    ['a subject', { subject: 'Free money' }],
    ['a consent flag copied from another form', { consent: true }],
    ['any other unknown key', { admin: true }],
  ])('rejects a request that also sets %s: nothing a client sends can reach a mail field', async (_label, extra) => {
    const { app, received } = await build();
    expect((await post(app, { ...valid, ...extra })).statusCode).toBe(400);
    expect(received).toHaveLength(0);
  });

  it('does not echo the address or the message back in a validation error', async () => {
    const { app } = await build();
    const res = await post(app, { name: 'Asha', email: EMAIL, message: 'short' });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('Applicant.example');
    expect(res.body.toLowerCase()).not.toContain('applicant.example');
    expect(res.body).not.toContain('short');
  });
});

describe('POST /v1/auth/contact: rate limiting', () => {
  it('allows the configured number per address per window, then answers 429', async () => {
    const { app, received } = await build({ env: { CONTACT_RATE_LIMIT_MAX: '2' } });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) statuses.push((await post(app, valid)).statusCode);
    expect(statuses).toEqual([200, 200, 429, 429]);
    expect(received).toHaveLength(2);
  });

  it('counts refused requests too, so a script cannot probe the schema for free', async () => {
    const { app } = await build({ env: { CONTACT_RATE_LIMIT_MAX: '2' } });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) statuses.push((await post(app, {})).statusCode);
    expect(statuses).toEqual([400, 400, 429]);
  });

  it('is its own budget: it is not the general limit, which stays large here', async () => {
    const { app } = await build({ env: { CONTACT_RATE_LIMIT_MAX: '1', RATE_LIMIT_MAX: '100000' } });
    expect((await post(app, valid)).statusCode).toBe(200);
    expect((await post(app, valid)).statusCode).toBe(429);
  });
});

describe('POST /v1/auth/contact: what is never logged', () => {
  it.each([
    ['a sent message', 'sent' as const],
    ['a failed send', 'failed' as const],
    ['a message past the cap', 'limited' as const],
  ])('keeps the address and the text out of every log line for %s', async (_label, outcome) => {
    const { app } = await build({ outcome });
    await post(app, valid);
    await post(app, { ...valid, email: 'not-an-email' });
    const everything = logLines.join('\n').toLowerCase();
    expect(everything.length).toBeGreaterThan(0);
    for (const secret of ['applicant.example', 'asha rao', 'delete my account', 'not-an-email']) {
      expect(everything, secret).not.toContain(secret);
    }
  });
});

describe('POST /v1/auth/contact: the notifier is not reached more than once per request', () => {
  it('calls contact exactly once for one accepted request', async () => {
    const contact = vi.fn<OwnerNotifier['contact']>().mockResolvedValue('sent');
    const env = loadAuthServiceEnv({
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      PORT: '4001',
      SUPABASE_URL: 'https://test-project.supabase.co',
      LOG_LEVEL: 'fatal',
      CONTACT_RATE_LIMIT_MAX: '100000',
    });
    const handle = createDatabase({ url: env.DATABASE_URL });
    const app = buildApp({
      db: handle.db,
      sql: handle.sql,
      env,
      logger: capturingLogger(),
      tokenVerifier: createTokenVerifierConfig(env),
      storage: createLocalDriver({ root: join(tmpdir(), 'atlas-auth-contact-http') }),
      ownerNotifier: { signup: () => Promise.resolve(), contact },
    });
    opened.push({ app, handle });
    await app.ready();
    expect((await post(app, valid)).statusCode).toBe(200);
    expect(contact).toHaveBeenCalledTimes(1);
  });
});
