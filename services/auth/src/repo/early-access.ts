import { randomInt } from 'node:crypto';
import type postgres from 'postgres';
import {
  MAX_REFERRAL_BONUS_DAYS,
  REFERRAL_CODE_ALPHABET,
  REFERRAL_CODE_LENGTH,
  REFERRAL_CODE_PATTERN,
  REFERRAL_CREDIT_ENABLED,
  type EarlyAccessInterest,
  type EarlyAccessStanding,
} from '@atlas/types';

/** A fresh referral code from a CSPRNG: never derived from the email or anything guessable. */
export function newReferralCode(): string {
  let code = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i += 1) {
    code += REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)];
  }
  return code;
}

/** The code as typed or pasted (case, spaces) in canonical form, or null when it cannot be one. */
export function canonicalReferralCode(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const code = input.trim().toUpperCase();
  return REFERRAL_CODE_PATTERN.test(code) ? code : null;
}

/** How many times a colliding random code is replaced before giving up (a collision is a 1-in-6e11 event). */
const MAX_CODE_ATTEMPTS = 5;

interface PgError {
  code?: string;
  constraint_name?: string;
}

function isReferralCodeCollision(error: unknown): boolean {
  const { code, constraint_name: constraint } = (error ?? {}) as PgError;
  return code === '23505' && constraint === 'early_access_signups_referral_code_key';
}

export interface EarlyAccessInput {
  /** Already trimmed and lower-cased by the request schema. */
  email: string;
  interest: EarlyAccessInterest;
  /** Canonical code of the referrer, or null. Whether anyone holds it is checked in SQL. */
  referredByCode: string | null;
}

/**
 * Adds an address to the list, or finds its existing row, and returns that row's referral code and
 * whether this call created the row.
 * Safe to call any number of times, concurrently, for the same address: the unique index on
 * `email` decides, `ON CONFLICT DO NOTHING` makes the loser fall through to a read, and every
 * caller ends up with the same code.
 *
 * What an existing row keeps: everything. A repeat call never changes the referrer, the interest
 * or the place in line, so re-submitting (or someone else submitting your address) cannot be used
 * to move anything. That is also why a person cannot refer themselves: their own code only ever
 * arrives through this path for an address that already has a row.
 *
 * A referral code nobody holds is not an error and is not reported: the row is stored without a
 * referrer, so the endpoint is not an oracle for which codes exist.
 */
export async function signUpForEarlyAccess(
  sql: postgres.Sql,
  input: EarlyAccessInput,
): Promise<{ code: string; created: boolean }> {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    try {
      const inserted = await sql<{ referral_code: string }[]>`
        INSERT INTO early_access_signups (email, interest, referral_code, referred_by_code, consented_at)
        VALUES (
          ${input.email},
          ${input.interest},
          ${newReferralCode()},
          (SELECT referral_code FROM early_access_signups WHERE referral_code = ${input.referredByCode}),
          now()
        )
        ON CONFLICT (email) DO NOTHING
        RETURNING referral_code`;
      // Only the call that actually inserted the row reports `created`, so a repeat or lost race
      // never reads as a new person (the owner is emailed once per address).
      if (inserted[0] !== undefined) return { code: inserted[0].referral_code, created: true };

      const existing = await sql<{ referral_code: string }[]>`
        SELECT referral_code FROM early_access_signups WHERE email = ${input.email}`;
      if (existing[0] !== undefined) return { code: existing[0].referral_code, created: false };
      // The row was removed between the conflict and the read (deletion on request): go round again.
    } catch (error) {
      if (!isReferralCodeCollision(error)) throw error;
    }
  }
  throw new Error('could not allocate an early-access referral code');
}

interface StandingRow {
  code: string;
  status: EarlyAccessStanding['status'];
  position: number | null;
  total_waiting: number;
  referral_count: number;
  referral_bonus_days: number;
}

/**
 * One person's place in the line, by referral code; null when no row holds the code.
 *
 * The rule, entirely in SQL so it is one consistent snapshot:
 *   - only `waiting` rows are in the line;
 *   - a row's rank time is its created_at minus one day per referral it has earned, at most
 *     MAX_REFERRAL_BONUS_DAYS days (a referral is any row whose referred_by_code is its code) ... but
 *     only while REFERRAL_CREDIT_ENABLED is on. It is off for launch, so the cap below is 0, every
 *     rank time is created_at, and the line is strictly by sign-up time. Referrals are still counted;
 *     they just earn no days, so creating addresses cannot move anyone up;
 *   - position is 1 + the number of waiting rows with an earlier rank time, ties broken by
 *     created_at and then signup_id, so positions are unique and stable;
 *   - anyone not waiting (invited, joined) has no position.
 * The counts come back as ::int because Postgres count() is a bigint, which postgres.js returns as text.
 */
export async function findStanding(sql: postgres.Sql, code: string): Promise<EarlyAccessStanding | null> {
  const bonusCap = REFERRAL_CREDIT_ENABLED ? MAX_REFERRAL_BONUS_DAYS : 0;
  const rows = await sql<StandingRow[]>`
    WITH referrals AS (
      SELECT referred_by_code AS code, count(*)::int AS n
        FROM early_access_signups
       WHERE referred_by_code IS NOT NULL
       GROUP BY referred_by_code
    ), ranked AS (
      SELECT s.signup_id, s.referral_code, s.status, s.created_at,
             coalesce(r.n, 0) AS referral_count,
             s.created_at - make_interval(days => least(coalesce(r.n, 0), ${bonusCap}::int)) AS rank_at
        FROM early_access_signups s
        LEFT JOIN referrals r ON r.code = s.referral_code
    ), waiting AS (
      SELECT * FROM ranked WHERE status = 'waiting'
    )
    SELECT me.referral_code AS code,
           me.status,
           me.referral_count,
           least(me.referral_count, ${bonusCap}::int) AS referral_bonus_days,
           CASE WHEN me.status = 'waiting' THEN
             1 + (SELECT count(*)::int FROM waiting w
                   WHERE (w.rank_at, w.created_at, w.signup_id) < (me.rank_at, me.created_at, me.signup_id))
           END AS position,
           (SELECT count(*)::int FROM waiting) AS total_waiting
      FROM ranked me
     WHERE me.referral_code = ${code}`;
  return rows[0] ?? null;
}

/**
 * How many rows were created since 00:00 UTC today, whatever their status. The owner's sign-up
 * emails are capped per UTC day (the sending allowance resets at midnight UTC); counting rows
 * rather than keeping a counter in memory means every function instance agrees.
 */
export async function countSignedUpToday(sql: postgres.Sql): Promise<number> {
  const rows = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n
      FROM early_access_signups
     WHERE created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`;
  return rows[0]?.n ?? 0;
}

/** How many people are waiting, for answering a honeypot hit with something plausible. */
export async function countWaiting(sql: postgres.Sql): Promise<number> {
  const rows = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM early_access_signups WHERE status = 'waiting'`;
  return rows[0]?.n ?? 0;
}
