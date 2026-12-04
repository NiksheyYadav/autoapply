import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@atlas/db';
import {
  earlyAccessStandingSchema,
  MAX_REFERRAL_BONUS_DAYS,
  REFERRAL_CODE_PATTERN,
  REFERRAL_CREDIT_ENABLED,
} from '@atlas/types';
import { newReferralCode } from '../src/repo/early-access.js';
import { createHarness, testDatabaseUrl, type Harness } from './privacy-support.js';

const DAY = 86_400_000;

describe.skipIf(!testDatabaseUrl)('early-access waitlist, against Postgres', () => {
  let h: Harness;
  const tag = randomUUID().replace(/-/g, '').slice(0, 10);
  const domain = `${tag}.early-access-test.example`;
  let counter = 0;

  /** A fresh address that belongs to this run only, so the final cleanup is exact. */
  const address = (label = 'u') => `${label}${(counter += 1)}@${domain}`;

  async function signUp(
    email: string,
    extra: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ) {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/early-access',
      payload: { email, interest: 'job_seeker', consent: true, ...extra },
      headers,
    });
    return { res, status: res.statusCode, body: res.json() };
  }

  async function standingOf(code: string) {
    const res = await h.app.inject({ method: 'GET', url: `/v1/auth/early-access/${code}` });
    return { res, status: res.statusCode, body: res.json() };
  }

  async function rowOf(email: string) {
    const [row] = await h.handle.sql<
      { referral_code: string; referred_by_code: string | null; interest: string; status: string; created_at: Date }[]
    >`SELECT referral_code, referred_by_code, interest, status, created_at FROM early_access_signups WHERE email = ${email}`;
    return row;
  }

  async function setCreatedAt(email: string, at: number) {
    await h.handle.sql`UPDATE early_access_signups SET created_at = ${new Date(at).toISOString()} WHERE email = ${email}`;
  }

  /** Signs up through the API, then places the row at `at` so ranking tests are deterministic. */
  async function placed(label: string, at: number, extra: Record<string, unknown> = {}) {
    const email = address(label);
    const { body } = await signUp(email, extra);
    await setCreatedAt(email, at);
    return { email, code: body.code as string };
  }

  async function position(code: string): Promise<number | null> {
    return (await standingOf(code)).body.position;
  }

  async function cleanup() {
    await h.handle.sql`DELETE FROM early_access_signups WHERE email LIKE ${`%@${domain}`}`;
  }

  beforeAll(async () => {
    h = await createHarness({
      envOverrides: {
        // These suites fire many requests from one address; the limits have their own tests.
        EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX: '100000',
        EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX: '100000',
      },
    });
    // Rows left by an earlier crashed run would sit in the same old eras as the ranking tests below.
    await h.handle
      .sql`DELETE FROM early_access_signups WHERE email LIKE '%.early-access-test.example' AND created_at < '2000-01-01'`;
  });

  afterAll(async () => {
    await cleanup();
    await h.close();
  });

  describe('signing up', () => {
    it('adds the address and answers with a well-formed standing and a fresh referral code', async () => {
      const { status, body, res } = await signUp(address());
      expect(status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const standing = earlyAccessStandingSchema.parse(body);
      expect(standing.code).toMatch(REFERRAL_CODE_PATTERN);
      expect(standing).toMatchObject({ status: 'waiting', referral_count: 0, referral_bonus_days: 0 });
      expect(standing.position).toBeGreaterThanOrEqual(1);
      expect(standing.total_waiting).toBeGreaterThanOrEqual(standing.position!);
    });

    it('stores the address lower-cased and trimmed, and treats case and padding as the same person', async () => {
      const stored = address('case');
      const first = await signUp(`  ${stored.toUpperCase()}  `);
      const second = await signUp(stored);
      expect(first.status).toBe(200);
      expect(second.body.code).toBe(first.body.code);
      const row = await rowOf(stored);
      expect(row?.referral_code).toBe(first.body.code);
      const [counted] = await h.handle.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM early_access_signups WHERE lower(email) = ${stored}`;
      expect(counted?.n).toBe(1);
    });

    it('records the consent time and nothing the client could have chosen', async () => {
      const email = address();
      await signUp(email);
      const [row] = await h.handle.sql<{ age_seconds: number | null; status: string; invited_at: string | null }[]>`
        SELECT extract(epoch FROM now() - consented_at)::float AS age_seconds, status, invited_at
          FROM early_access_signups WHERE email = ${email}`;
      expect(row?.age_seconds).not.toBeNull();
      expect(row!.age_seconds!).toBeGreaterThanOrEqual(0);
      expect(row!.age_seconds!).toBeLessThan(60);
      expect(row).toMatchObject({ status: 'waiting', invited_at: null });
    });
  });

  describe('idempotency', () => {
    it('answers a repeat with the same link and the same place, and changes nothing about the row', async () => {
      const email = address();
      const first = await signUp(email, { interest: 'student' });
      const before = await rowOf(email);

      const repeat = await signUp(email, { interest: 'university' });
      expect(repeat.status).toBe(200);
      expect(repeat.body).toEqual(first.body);

      const after = await rowOf(email);
      expect(after).toEqual(before);
      expect(after?.interest).toBe('student');
    });

    it("never lets a repeat set or change the referrer, so it cannot be used to move anyone's credit", async () => {
      const referrer = await signUp(address());
      const email = address();
      await signUp(email);
      expect((await rowOf(email))?.referred_by_code).toBeNull();

      await signUp(email, { ref: referrer.body.code });
      expect((await rowOf(email))?.referred_by_code).toBeNull();
      expect((await standingOf(referrer.body.code)).body.referral_count).toBe(0);
    });

    it('survives many simultaneous requests for one address: one row, one code', async () => {
      const email = address();
      const results = await Promise.all(Array.from({ length: 25 }, () => signUp(email)));
      expect(results.map((result) => result.status)).toEqual(Array(25).fill(200));
      expect(new Set(results.map((result) => result.body.code)).size).toBe(1);
      const [counted] = await h.handle.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM early_access_signups WHERE email = ${email}`;
      expect(counted?.n).toBe(1);
    });

    it('gives simultaneous sign-ups for different addresses different codes, and loses none', async () => {
      const emails = Array.from({ length: 25 }, () => address('par'));
      const results = await Promise.all(emails.map((email) => signUp(email)));
      expect(results.every((result) => result.status === 200)).toBe(true);
      expect(new Set(results.map((result) => result.body.code)).size).toBe(25);
      const [counted] = await h.handle.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM early_access_signups WHERE email = ANY (${emails}::text[])`;
      expect(counted?.n).toBe(25);
    });
  });

  describe('referrals', () => {
    it('credits the referrer when a new address joins with their code, in any letter case', async () => {
      const referrer = await signUp(address());
      await signUp(address(), { ref: referrer.body.code });
      await signUp(address(), { ref: String(referrer.body.code).toLowerCase() });
      await signUp(address(), { ref: `  ${referrer.body.code}  ` });
      const standing = (await standingOf(referrer.body.code)).body;
      // Referrals are always counted; they earn days only while REFERRAL_CREDIT_ENABLED is on (off for launch).
      expect(standing).toMatchObject({ referral_count: 3, referral_bonus_days: REFERRAL_CREDIT_ENABLED ? 3 : 0 });
    });

    it('ignores a code nobody holds, or one that is not a code, without telling the caller', async () => {
      const unheld = await signUp(address(), { ref: 'ZZZZZZZZ' });
      const garbage = await signUp(address(), { ref: 'not a code!' });
      const plain = await signUp(address());
      for (const result of [unheld, garbage, plain]) {
        expect(result.status).toBe(200);
        expect(Object.keys(result.body).sort()).toEqual(Object.keys(plain.body).sort());
      }
      const unheldRow = await h.handle.sql`SELECT referred_by_code FROM early_access_signups WHERE referral_code = ${unheld.body.code}`;
      const garbageRow = await h.handle.sql`SELECT referred_by_code FROM early_access_signups WHERE referral_code = ${garbage.body.code}`;
      expect(unheldRow[0]?.referred_by_code).toBeNull();
      expect(garbageRow[0]?.referred_by_code).toBeNull();
    });

    it('does not let a person refer themselves', async () => {
      const email = address();
      const first = await signUp(email);
      const again = await signUp(email, { ref: first.body.code });
      expect(again.body.code).toBe(first.body.code);
      expect((await rowOf(email))?.referred_by_code).toBeNull();
      expect((await standingOf(first.body.code)).body.referral_count).toBe(0);
    });
  });

  // The credit rules run only while referral credit is switched on; it is off for launch (see
  // REFERRAL_CREDIT_ENABLED in @atlas/types), where the test below pins the strict sign-up-time line instead.
  const itCredit = REFERRAL_CREDIT_ENABLED ? it : it.skip;
  const itNoCredit = REFERRAL_CREDIT_ENABLED ? it.skip : it;

  describe('the line: position and referral credit, computed in SQL', () => {
    it('orders people by when they joined, one place apart', async () => {
      const T0 = Date.parse('1999-01-01T00:00:00Z');
      const a = await placed('rank', T0);
      const b = await placed('rank', T0 + 1.5 * DAY);
      const c = await placed('rank', T0 + 2 * DAY);
      const d = await placed('rank', T0 + 3 * DAY);
      const places = [await position(a.code), await position(b.code), await position(c.code), await position(d.code)];
      expect(places.every((place) => place !== null)).toBe(true);
      expect(places[1]! - places[0]!).toBe(1);
      expect(places[2]! - places[1]!).toBe(1);
      expect(places[3]! - places[2]!).toBe(1);
    });

    itNoCredit('keeps the line strictly by sign-up time: referrals move nobody, so addresses cannot be made to jump it', async () => {
      const T0 = Date.parse('1999-02-15T00:00:00Z');
      const a = await placed('nocredit', T0);
      const b = await placed('nocredit', T0 + 1.5 * DAY);
      const c = await placed('nocredit', T0 + 2 * DAY);
      const before = { a: await position(a.code), b: await position(b.code), c: await position(c.code) };

      // Five people join through b's link.
      for (let n = 0; n < 5; n += 1) await signUp(address(), { ref: b.code });

      const after = { a: await position(a.code), b: await position(b.code), c: await position(c.code) };
      expect(after).toEqual(before);
      // They are counted, and earn nothing.
      expect((await standingOf(b.code)).body).toMatchObject({ referral_count: 5, referral_bonus_days: 0 });
    });

    itCredit('moves a person up one day of queue per referral', async () => {
      const T0 = Date.parse('1999-02-01T00:00:00Z');
      const a = await placed('credit', T0);
      const b = await placed('credit', T0 + 1.5 * DAY);
      const c = await placed('credit', T0 + 2 * DAY);
      const before = { a: await position(a.code), b: await position(b.code), c: await position(c.code) };
      expect(before.b).toBe(before.a! + 1);

      // Two people join through b's link: b's rank time becomes T0 + 1.5d - 2d = T0 - 0.5d, ahead of a.
      await signUp(address(), { ref: b.code });
      await signUp(address(), { ref: b.code });

      const after = { a: await position(a.code), b: await position(b.code), c: await position(c.code) };
      expect(after.b).toBe(before.a);
      expect(after.a).toBe(before.a! + 1);
      expect(after.c).toBe(before.c);
      expect((await standingOf(b.code)).body).toMatchObject({ referral_count: 2, referral_bonus_days: 2 });
    });

    itCredit(`stops crediting after ${MAX_REFERRAL_BONUS_DAYS} referrals`, async () => {
      const T1 = Date.parse('1998-01-01T00:00:00Z');
      const g = await placed('cap', T1 + 30 * DAY);
      const h19 = await placed('cap', T1 + 19 * DAY);
      const i25 = await placed('cap', T1 + 25 * DAY);

      // Twelve referrals for g, written directly (the API is rate-limited per address in production).
      await h.handle.db.insert(schema.earlyAccessSignups).values(
        Array.from({ length: 12 }, (_, n) => ({
          email: address(`bulk${n}-`),
          interest: 'other',
          referralCode: newReferralCode(),
          referredByCode: g.code,
          consentedAt: new Date().toISOString(),
        })),
      );

      const standing = (await standingOf(g.code)).body;
      expect(standing).toMatchObject({ referral_count: 12, referral_bonus_days: MAX_REFERRAL_BONUS_DAYS });
      // Capped: g ranks at day 30 - 10 = 20, so the person at day 19 stays ahead (uncapped it would be 18).
      const [pH, pG, pI] = [await position(h19.code), await position(g.code), await position(i25.code)];
      expect(pH).toBeLessThan(pG!);
      expect(pG).toBeLessThan(pI!);
    });

    it('takes people out of the line once they are invited, and gives them no place', async () => {
      const T0 = Date.parse('1999-03-01T00:00:00Z');
      const a = await placed('inv', T0);
      const b = await placed('inv', T0 + DAY);
      const c = await placed('inv', T0 + 2 * DAY);
      const before = { b: await position(b.code), c: await position(c.code) };

      await h.handle.sql`UPDATE early_access_signups SET status = 'invited', invited_at = now() WHERE referral_code = ${a.code}`;

      const invited = (await standingOf(a.code)).body;
      expect(invited).toMatchObject({ status: 'invited', position: null });
      expect(await position(b.code)).toBe(before.b! - 1);
      expect(await position(c.code)).toBe(before.c! - 1);
    });

    it('reports the same standing from the lookup as from the sign-up', async () => {
      const email = address();
      const signedUp = await signUp(email);
      const looked = await standingOf(signedUp.body.code);
      expect(looked.status).toBe(200);
      expect(looked.res.headers['cache-control']).toBe('no-store');
      expect(looked.body).toEqual(signedUp.body);
    });
  });

  describe('what the API gives away', () => {
    it('answers a new address and an existing one with the same status and the same shape', async () => {
      const email = address();
      const fresh = await signUp(email);
      const existing = await signUp(email);
      const other = await signUp(address());
      expect(fresh.status).toBe(existing.status);
      expect(Object.keys(fresh.body)).toEqual(Object.keys(existing.body));
      expect(Object.keys(fresh.body)).toEqual(Object.keys(other.body));
      // Nothing in the response is another person's: no email, no id, no names.
      expect(JSON.stringify(existing.body)).not.toMatch(/@|signup_id|email|interest/);
    });

    it('answers an unknown code and a malformed one identically', async () => {
      const unknown = await standingOf('ZZZZZZZZ');
      const malformed = await standingOf('nope');
      expect(unknown.status).toBe(404);
      expect(malformed.status).toBe(404);
      const strip = (body: { error: Record<string, unknown> }) => ({ ...body.error, request_id: undefined });
      expect(strip(unknown.body)).toEqual(strip(malformed.body));
    });

    it('never puts an address in a log line, whether the request succeeds, repeats or fails', async () => {
      const local = `pii-${tag}-distinctive`;
      const email = `${local}@${domain}`;
      h.logOutput.length = 0;
      await signUp(email);
      await signUp(email);
      await signUp(`${local}x@${domain}`, { interest: 'nope' });
      await standingOf((await signUp(email)).body.code);
      const logs = h.logOutput.join('');
      expect(logs.length).toBeGreaterThan(0);
      expect(logs).not.toContain(local);
      expect(logs).not.toContain(domain);
    });

    it('stores nothing for a bot that fills the hidden field, but answers as if it worked', async () => {
      const email = address('bot');
      const result = await signUp(email, { website: 'https://spam.example' });
      expect(result.status).toBe(200);
      expect(earlyAccessStandingSchema.safeParse(result.body).success).toBe(true);
      expect(await rowOf(email)).toBeUndefined();
      expect((await standingOf(result.body.code)).status).toBe(404);
    });
  });
});
