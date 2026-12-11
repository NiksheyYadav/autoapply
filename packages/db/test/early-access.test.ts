import { randomUUID } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseHandle } from '../src/client.js';
import { earlyAccessSignups } from '../src/schema/index.js';

// DB-backed tests self-skip when ATLAS_TEST_DATABASE_URL is unset (see .env.example).
const testDatabaseUrl = process.env.ATLAS_TEST_DATABASE_URL;

function pgCode(error: unknown): string {
  const direct = (error as { code?: unknown } | null)?.code;
  const nested = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return String(direct ?? nested ?? '');
}

describe.skipIf(!testDatabaseUrl)('early_access_signups constraints, against Postgres', () => {
  let dbHandle: DatabaseHandle;
  const tag = randomUUID().replace(/-/g, '').slice(0, 10);
  const created: string[] = [];
  let counter = 0;

  /** Distinct, valid values for every column, so each test changes only what it is about. */
  function row(overrides: Partial<typeof earlyAccessSignups.$inferInsert> = {}): typeof earlyAccessSignups.$inferInsert {
    counter += 1;
    return {
      email: `db-${tag}-${counter}@early-access-db-test.example`,
      interest: 'job_seeker',
      referralCode: codeFor(counter),
      consentedAt: new Date().toISOString(),
      ...overrides,
    };
  }

  /** A valid code that cannot collide with another suite's: the tag is mapped into the alphabet. */
  function codeFor(n: number): string {
    const alphabet = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
    const head = [...tag.slice(0, 6)].map((char) => alphabet[char.charCodeAt(0) % alphabet.length]).join('');
    return `${head}${alphabet[n % alphabet.length]}${alphabet[Math.floor(n / alphabet.length) % alphabet.length]}`;
  }

  async function insert(values: typeof earlyAccessSignups.$inferInsert) {
    const [inserted] = await dbHandle.db.insert(earlyAccessSignups).values(values).returning();
    created.push(inserted!.signupId);
    return inserted!;
  }

  async function refusal(values: typeof earlyAccessSignups.$inferInsert): Promise<string> {
    const error = await dbHandle.db
      .insert(earlyAccessSignups)
      .values(values)
      .then(
        () => null,
        (cause: unknown) => cause,
      );
    return pgCode(error);
  }

  beforeAll(() => {
    dbHandle = createDatabase({ url: testDatabaseUrl!, maxConnections: 2 });
  });

  afterAll(async () => {
    if (created.length > 0) {
      await dbHandle.db.delete(earlyAccessSignups).where(inArray(earlyAccessSignups.signupId, created));
    }
    await dbHandle.close();
  });

  it('stores a signup with the documented defaults', async () => {
    const stored = await insert(row());
    expect(stored).toMatchObject({ status: 'waiting', referredByCode: null, invitedAt: null });
    expect(stored.createdAt).toEqual(expect.any(String));
    expect(stored.signupId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps one row per address, and one row per referral code', async () => {
    const first = await insert(row());
    expect(await refusal(row({ email: first.email }))).toBe('23505');
    expect(await refusal(row({ referralCode: first.referralCode }))).toBe('23505');
  });

  it.each([
    ['an upper-case address', 'Someone@Example.com'],
    ['a padded address', ' someone@example.com '],
    ['an address that is too short', 'a@'],
    ['an address longer than 254 characters', `${'a'.repeat(250)}@example.com`],
  ])('refuses %s', async (_label, email) => {
    expect(await refusal(row({ email }))).toBe('23514');
  });

  it('refuses an interest or a status it does not know', async () => {
    expect(await refusal(row({ interest: 'investor' }))).toBe('23514');
    expect(await refusal(row({ status: 'approved' }))).toBe('23514');
  });

  it.each([
    ['a code with look-alike characters', 'O0I1L0O1'],
    ['a code in lower case', 'abcdefgh'],
    ['a code that is too short', 'ABCDEFG'],
    ['a code that is too long', 'ABCDEFGHJ'],
    ['a code with punctuation', 'ABCD-FGH'],
  ])('refuses %s as a referral code', async (_label, referralCode) => {
    expect(await refusal(row({ referralCode }))).toBe('23514');
  });

  it('requires the consent timestamp', async () => {
    const { consentedAt: _omitted, ...withoutConsent } = row();
    expect(await refusal(withoutConsent as typeof earlyAccessSignups.$inferInsert)).toBe('23502');
  });

  it('refuses a row that points at itself, or at a code nobody holds', async () => {
    const mine = row();
    expect(await refusal({ ...mine, referredByCode: mine.referralCode })).toBe('23514');
    expect(await refusal(row({ referredByCode: 'ZZZZZZZZ' }))).toBe('23503');
  });

  it('leaves referrals standing, without the link, when the referrer is removed', async () => {
    const referrer = await insert(row());
    const referred = await insert(row({ referredByCode: referrer.referralCode }));
    expect(referred.referredByCode).toBe(referrer.referralCode);

    await dbHandle.db.delete(earlyAccessSignups).where(inArray(earlyAccessSignups.signupId, [referrer.signupId]));
    const [after] = await dbHandle.db
      .select({ referredByCode: earlyAccessSignups.referredByCode })
      .from(earlyAccessSignups)
      .where(inArray(earlyAccessSignups.signupId, [referred.signupId]));
    expect(after).toEqual({ referredByCode: null });
  });

  it('is not readable by the Data API roles (RLS on, no grants)', async () => {
    const [state] = await dbHandle.db.execute<{ rls: boolean; exposed: boolean }>(sql`
      SELECT c.relrowsecurity AS rls,
             (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('authenticated', c.oid, 'SELECT')) AS exposed
        FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'early_access_signups'`);
    expect(state).toEqual({ rls: true, exposed: false });
  });
});
