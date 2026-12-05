import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadAuthServiceEnv } from '../src/env.js';
import {
  capReachedEmail,
  contactEmail,
  createOwnerNotifier,
  notifierConfigFromEnv,
  signupEmail,
  type ContactNotice,
  type EarlyAccessSignupNotice,
  type NotifierConfig,
  type OwnerNotifier,
} from '../src/lib/owner-notify.js';
import { countSignedUpToday, newReferralCode } from '../src/repo/early-access.js';
import { createHarness, testDatabaseUrl, type Harness } from './privacy-support.js';

const KEY = 're_test_key_do_not_use_0123456789';
const PERSON = 'person@applicant.example';

const baseEnv = {
  DATABASE_URL: 'postgres://atlas:atlas@127.0.0.1:1/atlas_notify',
  PORT: '4001',
  SUPABASE_URL: 'https://test-project.supabase.co',
  LOG_LEVEL: 'fatal',
};
const fullEnv = {
  ...baseEnv,
  RESEND_API_KEY: KEY,
  EARLY_ACCESS_NOTIFY_FROM: 'Atlas <hello@sender.example>',
  EARLY_ACCESS_NOTIFY_TO: 'owner@inbox.example',
};

const config: NotifierConfig = {
  apiKey: KEY,
  from: 'Atlas <hello@sender.example>',
  to: 'owner@inbox.example',
  signupDailyCap: 3,
  contactDailyCap: 2,
  timeoutMs: 250,
};

const notice = (over: Partial<EarlyAccessSignupNotice> = {}): EarlyAccessSignupNotice => ({
  email: PERSON,
  interest: 'student',
  position: 12,
  totalWaiting: 40,
  signedUpToday: 1,
  at: new Date('2026-12-04T20:10:00.000Z'),
  ...over,
});

function fakeLogger() {
  return { warn: vi.fn() };
}

/** What a log call would reveal: the key or the person's address must never be in it. */
function everythingLogged(logger: { warn: ReturnType<typeof vi.fn> }): string {
  return JSON.stringify(logger.warn.mock.calls);
}

describe('notifierConfigFromEnv: when owner emails are on', () => {
  it('is off when nothing is set, without a warning', () => {
    const logger = fakeLogger();
    expect(notifierConfigFromEnv(loadAuthServiceEnv(baseEnv), logger)).toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('is on when key, sender and inbox are all set, with the defaults for the rest', () => {
    expect(notifierConfigFromEnv(loadAuthServiceEnv(fullEnv))).toEqual({
      apiKey: KEY,
      from: 'Atlas <hello@sender.example>',
      to: 'owner@inbox.example',
      signupDailyCap: 40,
      contactDailyCap: 20,
      timeoutMs: 2500,
    });
  });

  it('treats blank values (present but empty, as hosts often leave them) as not set', () => {
    const env = loadAuthServiceEnv({
      ...baseEnv,
      RESEND_API_KEY: '   ',
      EARLY_ACCESS_NOTIFY_FROM: '',
      EARLY_ACCESS_NOTIFY_TO: '',
    });
    expect(env.RESEND_API_KEY).toBeUndefined();
    expect(notifierConfigFromEnv(env)).toBeUndefined();
  });

  it.each([
    ['no key', { RESEND_API_KEY: '' }, ['RESEND_API_KEY']],
    ['no sender', { EARLY_ACCESS_NOTIFY_FROM: '' }, ['EARLY_ACCESS_NOTIFY_FROM']],
    ['no inbox', { EARLY_ACCESS_NOTIFY_TO: '' }, ['EARLY_ACCESS_NOTIFY_TO']],
  ])('stays off and names what is missing (and only names) when it is half set: %s', (_label, change, missing) => {
    const logger = fakeLogger();
    expect(notifierConfigFromEnv(loadAuthServiceEnv({ ...fullEnv, ...change }), logger)).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]?.[0]).toEqual({ missing });
    expect(everythingLogged(logger)).not.toContain(KEY);
  });

  it.each([
    ['inbox', { EARLY_ACCESS_NOTIFY_TO: 'not-an-email' }, ['EARLY_ACCESS_NOTIFY_TO']],
    ['sender', { EARLY_ACCESS_NOTIFY_FROM: 'Atlas <hello@>' }, ['EARLY_ACCESS_NOTIFY_FROM']],
    ['sender with a line break', { EARLY_ACCESS_NOTIFY_FROM: 'Atlas\r\nBcc: x@y.example <a@b.example>' }, ['EARLY_ACCESS_NOTIFY_FROM']],
  ])('does not stop the service starting when the %s is not an email: it turns the notices off', (_l, change, invalid) => {
    const logger = fakeLogger();
    const env = loadAuthServiceEnv({ ...fullEnv, ...change });
    expect(notifierConfigFromEnv(env, logger)).toBeUndefined();
    expect(logger.warn.mock.calls[0]?.[0]).toEqual({ invalid });
  });

  it('accepts a bare sender address as well as "Name <address>"', () => {
    const env = loadAuthServiceEnv({ ...fullEnv, EARLY_ACCESS_NOTIFY_FROM: 'hello@sender.example' });
    expect(notifierConfigFromEnv(env)?.from).toBe('hello@sender.example');
  });

  it('a sign-up cap of 0 keeps the emails on (the contact form still needs them) and turns only sign-up notices off', () => {
    const config = notifierConfigFromEnv(loadAuthServiceEnv({ ...fullEnv, EARLY_ACCESS_NOTIFY_DAILY_CAP: '0' }));
    expect(config).toMatchObject({ signupDailyCap: 0, contactDailyCap: 20 });
  });

  it('a contact cap of 0 switches the contact form off and leaves sign-up notices on', () => {
    const config = notifierConfigFromEnv(loadAuthServiceEnv({ ...fullEnv, CONTACT_DAILY_CAP: '0' }));
    expect(config).toMatchObject({ signupDailyCap: 40, contactDailyCap: 0 });
  });

  it('falls back to the defaults for a number that is not a number, rather than failing start-up', () => {
    const env = loadAuthServiceEnv({
      ...fullEnv,
      EARLY_ACCESS_NOTIFY_DAILY_CAP: 'lots',
      CONTACT_DAILY_CAP: '-3',
      EARLY_ACCESS_NOTIFY_TIMEOUT_MS: '5',
    });
    expect(env.EARLY_ACCESS_NOTIFY_DAILY_CAP).toBe(40);
    expect(env.CONTACT_DAILY_CAP).toBe(20);
    expect(env.EARLY_ACCESS_NOTIFY_TIMEOUT_MS).toBe(2500);
  });
});

describe('the email the owner receives', () => {
  it('carries the address, role, place and time, and says nothing was sent to the person', () => {
    const { subject, text } = signupEmail(notice());
    expect(text).toContain(`Email:    ${PERSON}`);
    expect(text).toContain('Role:     student');
    expect(text).toContain('Place:    #12 of 40 waiting');
    expect(text).toContain('2026-12-04T20:10:00.000Z (UTC)');
    expect(text).toContain('Atlas sent nothing to this person');
    expect(subject).toBe('Atlas waitlist: sign-up #12');
  });

  it('keeps the address out of the subject, which shows in lock-screen notifications', () => {
    expect(signupEmail(notice()).subject).not.toContain('applicant');
    expect(signupEmail(notice({ position: null })).subject).toBe('Atlas waitlist: new sign-up');
  });

  it('the limit notice names the cap and carries no sign-up details', () => {
    const { subject, text } = capReachedEmail(40);
    expect(subject).toContain('daily email limit reached');
    expect(text).toContain('40 sign-ups');
    expect(text).toContain('EARLY_ACCESS_NOTIFY_DAILY_CAP');
    expect(text).not.toContain('@');
  });
});

const contactNotice = (over: Partial<ContactNotice> = {}): ContactNotice => ({
  name: 'Asha Rao',
  email: PERSON,
  message: 'Hello,\nhow do I delete my account?',
  at: new Date('2026-12-04T20:10:00.000Z'),
  ...over,
});

describe('the contact email the owner receives', () => {
  it('carries name, address, time and the message verbatim, and warns that the address is unverified', () => {
    const { subject, text } = contactEmail(contactNotice());
    expect(text).toContain('Name:     Asha Rao');
    expect(text).toContain(`Email:    ${PERSON}`);
    expect(text).toContain('2026-12-04T20:10:00.000Z (UTC)');
    expect(text).toContain('--- message ---\nHello,\nhow do I delete my account?\n--- end of message ---');
    expect(text).toMatch(/did not verify/i);
    expect(subject).toBe('Atlas contact: Asha Rao');
  });

  it('says so when no name was given, and keeps the address out of the subject', () => {
    const { subject, text } = contactEmail(contactNotice({ name: undefined }));
    expect(text).toContain('Name:     (not given)');
    expect(subject).toBe('Atlas contact: a visitor');
    expect(subject).not.toContain('applicant');
  });

  it('keeps the subject to one short line whatever the name holds', () => {
    const hostile = `Asha\r\nBcc: victim@example.com\u0000${'x'.repeat(200)}`;
    const { subject } = contactEmail(contactNotice({ name: hostile }));
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).not.toContain('\u0000');
    expect(subject.length).toBeLessThanOrEqual('Atlas contact: '.length + 60);
    expect(subject.startsWith('Atlas contact: Asha Bcc: victim@example.com')).toBe(true);
    expect(contactEmail(contactNotice({ name: '   ' })).subject).toBe('Atlas contact: a visitor');
  });
});

describe('createOwnerNotifier: talking to Resend', () => {
  const ok = () => new Response('{"id":"abc"}', { status: 200 });

  it('posts one plain-text email to Resend with the key, a user agent and a timeout signal', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(ok());
    await createOwnerNotifier({ config, logger: fakeLogger(), fetchImpl }).signup(notice());

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      authorization: `Bearer ${KEY}`,
      'content-type': 'application/json',
      'user-agent': 'atlas-auth-service/1.0',
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['from', 'subject', 'text', 'to']);
    expect(body.from).toBe(config.from);
    expect(body.to).toEqual([config.to]);
    expect(body.subject).toBe('Atlas waitlist: sign-up #12');
    expect(String(body.text)).toContain(PERSON);
    // Plain text only: nothing from the request is ever put into markup.
    expect(body).not.toHaveProperty('html');
  });

  it('never rejects, and logs only the status, when Resend refuses', async () => {
    const logger = fakeLogger();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(`{"message":"echo ${PERSON} ${KEY}"}`, { status: 403 }));
    await expect(createOwnerNotifier({ config, logger, fetchImpl }).signup(notice())).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]?.[0]).toEqual({ kind: 'signup', status: 403 });
    expect(everythingLogged(logger)).not.toContain(PERSON);
    expect(everythingLogged(logger)).not.toContain(KEY);
  });

  it('never rejects, and logs only an error name, when the network fails', async () => {
    const logger = fakeLogger();
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError(`fetch failed for ${PERSON} with ${KEY}`));
    await expect(createOwnerNotifier({ config, logger, fetchImpl }).signup(notice())).resolves.toBeUndefined();
    expect(logger.warn.mock.calls[0]?.[0]).toEqual({ kind: 'signup', reason: 'TypeError' });
    expect(everythingLogged(logger)).not.toContain(PERSON);
    expect(everythingLogged(logger)).not.toContain(KEY);
  });

  it('gives up at the timeout instead of holding the sign-up open', async () => {
    const logger = fakeLogger();
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const started = Date.now();
    await createOwnerNotifier({ config, logger, fetchImpl }).signup(notice());
    expect(Date.now() - started).toBeLessThan(2000);
    expect(logger.warn.mock.calls[0]?.[0]).toEqual({ kind: 'signup', reason: 'TimeoutError' });
  });

  describe('the daily cap protects the sending allowance', () => {
    async function sendOn(signedUpToday: number) {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(ok());
      await createOwnerNotifier({ config, logger: fakeLogger(), fetchImpl }).signup(notice({ signedUpToday }));
      return fetchImpl;
    }
    const subjectOf = (f: ReturnType<typeof vi.fn<typeof fetch>>) =>
      (JSON.parse(String(f.mock.calls[0]?.[1]?.body)) as { subject: string }).subject;

    it('emails every sign-up up to the cap', async () => {
      for (const n of [1, 2, 3]) {
        const f = await sendOn(n);
        expect(f).toHaveBeenCalledTimes(1);
        expect(subjectOf(f)).toBe('Atlas waitlist: sign-up #12');
      }
    });

    it('sends one limit notice for the first sign-up past the cap, with no address in it', async () => {
      const f = await sendOn(4);
      expect(f).toHaveBeenCalledTimes(1);
      expect(subjectOf(f)).toBe('Atlas waitlist: daily email limit reached');
      expect(String(f.mock.calls[0]?.[1]?.body)).not.toContain(PERSON);
    });

    it('sends nothing after that, for the rest of the day', async () => {
      for (const n of [5, 6, 400]) {
        expect(await sendOn(n)).not.toHaveBeenCalled();
      }
    });

    it('sends nothing at all when the sign-up cap is 0, not even the limit notice', async () => {
      for (const n of [1, 2]) {
        const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(ok());
        const notifier = createOwnerNotifier({ config: { ...config, signupDailyCap: 0 }, logger: fakeLogger(), fetchImpl });
        await notifier.signup(notice({ signedUpToday: n }));
        expect(fetchImpl).not.toHaveBeenCalled();
      }
    });
  });

  describe('forwarding a contact message', () => {
    const body = (f: ReturnType<typeof vi.fn<typeof fetch>>, call = 0) =>
      JSON.parse(String(f.mock.calls[call]?.[1]?.body)) as Record<string, unknown>;

    it('posts one plain-text email to the inbox with the visitor as reply_to, and reports it sent', async () => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(ok());
      const outcome = await createOwnerNotifier({ config, logger: fakeLogger(), fetchImpl }).contact(contactNotice());

      expect(outcome).toBe('sent');
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const sent = body(fetchImpl);
      expect(Object.keys(sent).sort()).toEqual(['from', 'reply_to', 'subject', 'text', 'to']);
      expect(sent.to).toEqual([config.to]);
      expect(sent.reply_to).toEqual([PERSON]);
      expect(sent.subject).toBe('Atlas contact: Asha Rao');
      expect(String(sent.text)).toContain('how do I delete my account?');
      expect(sent).not.toHaveProperty('html');
      // The visitor is never a recipient: nothing is ever emailed to them.
      expect(JSON.stringify(sent.to)).not.toContain(PERSON);
    });

    it('does not put reply_to on a sign-up notice', async () => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(ok());
      await createOwnerNotifier({ config, logger: fakeLogger(), fetchImpl }).signup(notice());
      expect(body(fetchImpl)).not.toHaveProperty('reply_to');
    });

    it('reports failed, never throws, and logs only the status, when Resend refuses', async () => {
      const logger = fakeLogger();
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(`{"message":"echo ${PERSON} ${KEY} secret words"}`, { status: 422 }));
      const outcome = await createOwnerNotifier({ config, logger, fetchImpl }).contact(contactNotice());
      expect(outcome).toBe('failed');
      expect(logger.warn.mock.calls[0]?.[0]).toEqual({ kind: 'contact', status: 422 });
      for (const leaked of [PERSON, KEY, 'delete my account']) expect(everythingLogged(logger)).not.toContain(leaked);
    });

    it('reports failed and logs only an error name when the network fails or times out', async () => {
      const logger = fakeLogger();
      const down = vi.fn<typeof fetch>().mockRejectedValue(new TypeError(`fetch failed for ${PERSON} ${KEY}`));
      expect(await createOwnerNotifier({ config, logger, fetchImpl: down }).contact(contactNotice())).toBe('failed');
      expect(logger.warn.mock.calls[0]?.[0]).toEqual({ kind: 'contact', reason: 'TypeError' });

      const slow = vi.fn<typeof fetch>(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      );
      const started = Date.now();
      expect(await createOwnerNotifier({ config, logger: fakeLogger(), fetchImpl: slow }).contact(contactNotice())).toBe(
        'failed',
      );
      expect(Date.now() - started).toBeLessThan(2000);
      expect(everythingLogged(logger)).not.toContain(PERSON);
      expect(everythingLogged(logger)).not.toContain(KEY);
    });

    it('stops at the daily cap, counts a failed attempt, and starts again on the next UTC day', async () => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response('{}', { status: 500 }))
        .mockResolvedValue(ok());
      const notifier = createOwnerNotifier({ config, logger: fakeLogger(), fetchImpl });

      expect(await notifier.contact(contactNotice())).toBe('failed'); // attempt 1 of 2, refused by Resend
      expect(await notifier.contact(contactNotice())).toBe('sent'); // attempt 2 of 2
      expect(await notifier.contact(contactNotice())).toBe('limited');
      expect(await notifier.contact(contactNotice())).toBe('limited');
      expect(fetchImpl).toHaveBeenCalledTimes(2);

      const tomorrow = new Date('2026-12-05T00:00:01.000Z');
      expect(await notifier.contact(contactNotice({ at: tomorrow }))).toBe('sent');
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('is unavailable, and sends nothing, when the contact cap is 0', async () => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(ok());
      const notifier = createOwnerNotifier({ config: { ...config, contactDailyCap: 0 }, logger: fakeLogger(), fetchImpl });
      expect(await notifier.contact(contactNotice())).toBe('unavailable');
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses an address that is not an email instead of putting it in a header', async () => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(ok());
      const notifier = createOwnerNotifier({ config, logger: fakeLogger(), fetchImpl });
      for (const email of ['not-an-email', `a@b.example\r\nBcc: x@y.example`, '']) {
        expect(await notifier.contact(contactNotice({ email }))).toBe('failed');
      }
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });
});

describe.skipIf(!testDatabaseUrl)('owner emails on the early-access route, against Postgres', () => {
  let h: Harness;
  const signups: EarlyAccessSignupNotice[] = [];
  const failing = { current: false };
  const tag = randomUUID().replace(/-/g, '').slice(0, 10);
  const domain = `${tag}.owner-notify.example`;
  let counter = 0;
  const address = () => `n${(counter += 1)}@${domain}`;

  const notifier: OwnerNotifier = {
    signup: (n) => {
      signups.push(n);
      return failing.current ? Promise.reject(new Error(`boom for ${n.email}`)) : Promise.resolve();
    },
    contact: () => Promise.resolve('sent'),
  };

  async function signUp(email: string, extra: Record<string, unknown> = {}) {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/early-access',
      payload: { email, interest: 'university', consent: true, ...extra },
    });
    return { status: res.statusCode, body: res.json() };
  }

  beforeAll(async () => {
    h = await createHarness({
      overrides: { ownerNotifier: notifier },
      envOverrides: { EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX: '100000', EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX: '100000' },
    });
  });

  afterAll(async () => {
    await h.handle.sql`DELETE FROM early_access_signups WHERE email LIKE ${`%@${domain}`}`;
    await h.close();
  });

  it('tells the owner once about a new address, with its place and the day count', async () => {
    signups.length = 0;
    const email = address();
    const { status, body } = await signUp(email);
    expect(status).toBe(200);
    expect(signups).toHaveLength(1);
    expect(signups[0]).toMatchObject({
      email,
      interest: 'university',
      position: body.position,
      totalWaiting: body.total_waiting,
    });
    expect(signups[0]?.signedUpToday).toBeGreaterThanOrEqual(1);
    expect(signups[0]?.at).toBeInstanceOf(Date);
  });

  it('does not tell the owner again when the same address submits again', async () => {
    const email = address();
    await signUp(email);
    signups.length = 0;
    expect((await signUp(email)).status).toBe(200);
    expect(signups).toHaveLength(0);
  });

  it('tells the owner once even when the same address is submitted at the same moment', async () => {
    signups.length = 0;
    const email = address();
    const results = await Promise.all(Array.from({ length: 6 }, () => signUp(email)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(signups.filter((s) => s.email === email)).toHaveLength(1);
  });

  it('does not tell the owner about a bot that fills the hidden field', async () => {
    signups.length = 0;
    const { status } = await signUp(address(), { website: 'https://spam.example' });
    expect(status).toBe(200);
    expect(signups).toHaveLength(0);
  });

  it('keeps the sign-up when the notice fails: the person still gets their place', async () => {
    failing.current = true;
    try {
      const email = address();
      const { status, body } = await signUp(email);
      expect(status).toBe(200);
      expect(body.status).toBe('waiting');
      const [row] = await h.handle.sql<{ email: string }[]>`SELECT email FROM early_access_signups WHERE email = ${email}`;
      expect(row?.email).toBe(email);
    } finally {
      failing.current = false;
    }
  });

  it('counts today in UTC: a row made now counts, a row from two days ago does not', async () => {
    // Other suites insert into this table at the same time, so the count is read inside one
    // repeatable-read snapshot that only this test's own rows can change, then rolled back.
    const rollback = new Error('rollback');
    const result: { before?: number; afterToday?: number; afterOld?: number } = {};
    await h.handle.sql
      .begin('isolation level repeatable read read write', async (tx) => {
        // A transaction handle is used exactly like the pool; its type just does not say so.
        const asSql = tx as unknown as postgres.Sql;
        result.before = await countSignedUpToday(asSql);
        await tx`
          INSERT INTO early_access_signups (email, interest, referral_code, consented_at, created_at)
          VALUES (${address()}, 'student', ${newReferralCode()}, now(), now())`;
        result.afterToday = await countSignedUpToday(asSql);
        await tx`
          INSERT INTO early_access_signups (email, interest, referral_code, consented_at, created_at)
          VALUES (${address()}, 'student', ${newReferralCode()}, now(), now() - interval '2 days')`;
        result.afterOld = await countSignedUpToday(asSql);
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
    expect(result.afterToday).toBe((result.before ?? -1) + 1);
    expect(result.afterOld).toBe(result.afterToday);
  });
});
