import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseHandle } from '../src/client.js';

// DB-backed tests self-skip when ATLAS_TEST_DATABASE_URL is unset (see .env.example).
const testDatabaseUrl = process.env.ATLAS_TEST_DATABASE_URL;
const inviteGateSql = readFileSync(fileURLToPath(new URL('../supabase/invite-gate.sql', import.meta.url)), 'utf8');

/** The file without its comments, which explain the old behaviour and the manual steps. */
const executable = inviteGateSql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n');

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const REJECTED = {
  error: {
    http_code: 403,
    message: expect.stringContaining('early access'),
  },
};

describe('invite-gate.sql, static', () => {
  it('has no transaction statements, so it runs in the SQL editor and inside a test transaction', () => {
    // `begin` alone on a line opens a plpgsql block inside a function; only the statement forms count.
    expect(executable).not.toMatch(/^[ \t]*(begin[ \t]*;|begin[ \t]+(transaction|work|isolation)\b|commit\b|rollback\b|start[ \t]+transaction\b)/im);
  });

  it('is limited to the two things it documents', () => {
    const created = [...executable.matchAll(/create\s+(?:or\s+replace\s+)?(function|trigger|table|view|policy|index)\s+([\w.]+)/gi)].map(
      (m) => `${m[1]!.toLowerCase()} ${m[2]}`,
    );
    expect(created.sort()).toEqual([
      'function public.early_access_before_user_created',
      'function public.mark_early_access_joined',
      'trigger on_auth_user_created_early_access',
    ]);
    expect(executable).not.toMatch(/\b(alter\s+table|drop\s+table|truncate|delete\s+from|insert\s+into|grant\s+select)\b/i);
  });

  it('pins the search_path of both security definer functions', () => {
    const functions = executable.split(/create or replace function/i).slice(1);
    expect(functions).toHaveLength(2);
    for (const body of functions) {
      expect(body).toMatch(/security definer/i);
      expect(body).toMatch(/set search_path = public/i);
    }
  });

  it('grants the hook to supabase_auth_admin only', () => {
    expect(executable).toMatch(/grant execute on function public\.early_access_before_user_created\(jsonb\) to supabase_auth_admin/i);
    expect(executable).toMatch(
      /revoke execute on function public\.early_access_before_user_created\(jsonb\) from authenticated, anon, public/i,
    );
  });

  it('says plainly that the product is not invite-only until the hook is switched on', () => {
    expect(inviteGateSql).toMatch(/NOT invite-only/);
    expect(inviteGateSql).toMatch(/INERT until you switch/);
  });
});

/** Thrown inside a transaction purely to force a rollback after the assertions' data is collected. */
class Rollback extends Error {}

describe.skipIf(!testDatabaseUrl)('invite-gate.sql, against Postgres', () => {
  let dbHandle: DatabaseHandle;

  beforeAll(() => {
    dbHandle = createDatabase({ url: testDatabaseUrl!, maxConnections: 2 });
  });

  afterAll(async () => {
    await dbHandle.close();
  });

  function referralCode(): string {
    let code = '';
    for (let i = 0; i < 8; i += 1) code += ALPHABET[randomInt(ALPHABET.length)];
    return code;
  }

  type Tx = postgres.TransactionSql;

  /**
   * Applies the file under test, runs the body, and always rolls back, so the shared test database
   * is never changed and nothing the file defines outlives the test.
   */
  async function inTransaction(body: (tx: Tx) => Promise<void>): Promise<void> {
    await dbHandle.sql
      .begin(async (tx) => {
        // Taking a lock on auth.users (for the trigger) waits for other suites' open inserts; fail loudly rather than hang.
        await tx`set local lock_timeout = '15s'`;
        await tx.unsafe(inviteGateSql);
        await body(tx);
        throw new Rollback();
      })
      .catch((cause: unknown) => {
        if (!(cause instanceof Rollback)) throw cause;
      });
  }

  async function addSignup(tx: Tx, email: string, status: 'waiting' | 'invited' | 'joined'): Promise<void> {
    await tx`
      insert into early_access_signups (email, interest, referral_code, status, consented_at, invited_at)
      values (${email}, 'job_seeker', ${referralCode()}, ${status}, now(), ${status === 'waiting' ? null : tx`now()`})`;
  }

  async function gate(tx: Tx, event: unknown): Promise<unknown> {
    const [row] = await tx`select public.early_access_before_user_created(${JSON.stringify(event)}::jsonb) as result`;
    return row!.result;
  }

  function eventFor(email: unknown): unknown {
    return {
      metadata: { name: 'before-user-created', ip_address: '127.0.0.1' },
      user: { id: randomUUID(), aud: 'authenticated', email, app_metadata: { provider: 'email' }, user_metadata: {} },
    };
  }

  async function createAccount(tx: Tx, email: string): Promise<void> {
    await tx`
      insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      values (${randomUUID()}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${email}, now(),
              '{"provider":"email"}'::jsonb, '{}'::jsonb, now(), now())`;
  }

  async function statusOf(tx: Tx, email: string): Promise<string | undefined> {
    const [row] = await tx`select status from early_access_signups where email = ${email}`;
    return row?.status as string | undefined;
  }

  it('can be applied twice in a row', async () => {
    await inTransaction(async (tx) => {
      await tx.unsafe(inviteGateSql);
      expect(await gate(tx, eventFor('nobody@invite-gate-test.example'))).toMatchObject(REJECTED);
    });
  });

  it('refuses an address that is not on the list, with a 403 and a readable message', async () => {
    await inTransaction(async (tx) => {
      const result = (await gate(tx, eventFor(`stranger-${randomUUID()}@invite-gate-test.example`))) as typeof REJECTED;
      expect(result).toMatchObject(REJECTED);
      expect(result.error.message).toMatch(/invitation/i);
      expect(result.error.message).not.toMatch(/waiting|on the list|not invited|your email/i);
    });
  });

  it('refuses someone who joined the list but has not been invited, with the same answer as a stranger', async () => {
    await inTransaction(async (tx) => {
      const waiting = `waiting-${randomUUID()}@invite-gate-test.example`;
      await addSignup(tx, waiting, 'waiting');
      const stranger = await gate(tx, eventFor(`stranger-${randomUUID()}@invite-gate-test.example`));
      const result = await gate(tx, eventFor(waiting));
      expect(result).toMatchObject(REJECTED);
      expect(result).toEqual(stranger);
    });
  });

  it('allows an invited address with an empty object, which is what Supabase reads as "go ahead"', async () => {
    await inTransaction(async (tx) => {
      const invited = `invited-${randomUUID()}@invite-gate-test.example`;
      await addSignup(tx, invited, 'invited');
      expect(await gate(tx, eventFor(invited))).toEqual({});
    });
  });

  it('lets a person who already joined create an account again (for example after deleting theirs)', async () => {
    await inTransaction(async (tx) => {
      const joined = `joined-${randomUUID()}@invite-gate-test.example`;
      await addSignup(tx, joined, 'joined');
      expect(await gate(tx, eventFor(joined))).toEqual({});
    });
  });

  it('matches case and surrounding whitespace the way the stored address is normalized', async () => {
    await inTransaction(async (tx) => {
      const tag = randomUUID();
      await addSignup(tx, `mixed-${tag}@invite-gate-test.example`, 'invited');
      expect(await gate(tx, eventFor(`  Mixed-${tag.toUpperCase()}@Invite-Gate-Test.EXAMPLE  `))).toEqual({});
      // Only spaces are trimmed, as in the table's own CHECK: an address with a control character is not an address.
      expect(await gate(tx, eventFor(`mixed-${tag}@invite-gate-test.example\n`))).toMatchObject(REJECTED);
      expect(await gate(tx, eventFor(`mixed-${tag}@invite-gate-test.example\t`))).toMatchObject(REJECTED);
    });
  });

  it('compares addresses for equality, never as patterns', async () => {
    await inTransaction(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      await addSignup(tx, `ab-${tag}@invite-gate-test.example`, 'invited');
      for (const lookalike of [`a%-${tag}@invite-gate-test.example`, `a_-${tag}@invite-gate-test.example`, `%@invite-gate-test.example`, '%', '_']) {
        expect(await gate(tx, eventFor(lookalike)), lookalike).toMatchObject(REJECTED);
      }
    });
  });

  it('refuses every malformed event instead of erroring, so a bad payload can never let anyone in', async () => {
    await inTransaction(async (tx) => {
      const invited = `invited-${randomUUID()}@invite-gate-test.example`;
      await addSignup(tx, invited, 'invited');
      const events: unknown[] = [
        null,
        [],
        'x',
        42,
        {},
        { user: null },
        { user: [] },
        { user: 'x' },
        { user: {} },
        { user: { email: null } },
        { user: { email: '' } },
        { user: { email: '   ' } },
        { user: { email: 7 } },
        { user: { email: [invited] } },
        { user: { email: { value: invited } } },
        { user: { email: true } },
        { email: invited }, // right address, wrong place in the payload
        eventFor("x'; update public.early_access_signups set status='invited'; --"),
        eventFor('a'.repeat(100_000)),
      ];
      for (const event of events) {
        expect(await gate(tx, event), JSON.stringify(event)?.slice(0, 80)).toMatchObject(REJECTED);
      }
      // An event that is SQL NULL (not JSON null) is refused too.
      const [row] = await tx`select public.early_access_before_user_created(null) as result`;
      expect(row!.result).toMatchObject(REJECTED);
      // ...and none of that changed the list.
      const [{ n }] = (await tx`select count(*)::int as n from early_access_signups where status = 'invited' and email = ${invited}`) as [{ n: number }];
      expect(n).toBe(1);
    });
  });

  it('is callable by the role Supabase Auth runs hooks as, and by no one else', async () => {
    await inTransaction(async (tx) => {
      const invited = `invited-${randomUUID()}@invite-gate-test.example`;
      await addSignup(tx, invited, 'invited');
      const [privileges] = await tx`
        select has_function_privilege('supabase_auth_admin', 'public.early_access_before_user_created(jsonb)', 'execute') as auth_admin,
               has_function_privilege('authenticated',       'public.early_access_before_user_created(jsonb)', 'execute') as authenticated,
               has_function_privilege('anon',                'public.early_access_before_user_created(jsonb)', 'execute') as anon`;
      expect(privileges).toEqual({ auth_admin: true, authenticated: false, anon: false });

      const [trigger] = await tx`
        select has_function_privilege('authenticated', 'public.mark_early_access_joined()', 'execute') as authenticated,
               has_function_privilege('anon',          'public.mark_early_access_joined()', 'execute') as anon`;
      expect(trigger).toEqual({ authenticated: false, anon: false });

      // As that role, with no access of its own to the list table, the answer is still right.
      await tx`set local role supabase_auth_admin`;
      expect(await gate(tx, eventFor(invited))).toEqual({});
      expect(await gate(tx, eventFor(`stranger-${randomUUID()}@invite-gate-test.example`))).toMatchObject(REJECTED);
      await tx`reset role`;
    });
  });

  it('moves a person from waiting to joined when their account is created, and leaves everyone else alone', async () => {
    await inTransaction(async (tx) => {
      const tag = randomUUID();
      const waiting = `join-waiting-${tag}@invite-gate-test.example`;
      const invited = `join-invited-${tag}@invite-gate-test.example`;
      const bystander = `join-bystander-${tag}@invite-gate-test.example`;
      const lookalike = `join-lookalike-${tag}@invite-gate-test.example`;
      await addSignup(tx, waiting, 'waiting');
      await addSignup(tx, invited, 'invited');
      await addSignup(tx, bystander, 'waiting');
      await addSignup(tx, lookalike, 'waiting');

      await createAccount(tx, waiting);
      await createAccount(tx, invited);
      // A different address that only resembles a waiting one changes nothing.
      await createAccount(tx, `x-${lookalike}`);

      expect(await statusOf(tx, waiting)).toBe('joined');
      expect(await statusOf(tx, invited)).toBe('joined');
      expect(await statusOf(tx, bystander)).toBe('waiting');
      expect(await statusOf(tx, lookalike)).toBe('waiting');

      // The person left the line, and invited_at is untouched.
      const [row] = await tx`select invited_at from early_access_signups where email = ${invited}`;
      expect(row!.invited_at).not.toBeNull();
    });
  });

  it('treats an account email in other case as the same person', async () => {
    await inTransaction(async (tx) => {
      const tag = randomUUID();
      const email = `case-${tag}@invite-gate-test.example`;
      await addSignup(tx, email, 'waiting');
      await createAccount(tx, email.toUpperCase());
      expect(await statusOf(tx, email)).toBe('joined');
    });
  });

  it('works end to end: refused, then invited, then allowed, then in', async () => {
    await inTransaction(async (tx) => {
      const email = `flow-${randomUUID()}@invite-gate-test.example`;
      await addSignup(tx, email, 'waiting');
      expect(await gate(tx, eventFor(email))).toMatchObject(REJECTED);

      await tx`update early_access_signups set status = 'invited', invited_at = now() where email = ${email}`;
      expect(await gate(tx, eventFor(email))).toEqual({});

      await createAccount(tx, email);
      expect(await statusOf(tx, email)).toBe('joined');
      expect(await gate(tx, eventFor(email))).toEqual({});
    });
  });
});
