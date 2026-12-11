import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

/**
 * The early-access waitlist: people who asked for a spot before the product opens to everyone.
 *
 * Global data, not tenant data, and not tied to `users`: a row exists before its owner has an
 * account (or ever will). It holds an email address, so it is personal data: only the auth
 * service writes it (two public, rate-limited routes), nothing else reads it, and RLS is enabled
 * by packages/db/supabase/rls.sql like every table in `public`, which leaves `anon` and
 * `authenticated` (the Data API roles) no access at all.
 *
 * The CHECK constraints repeat what the API validates. They are the last line of defence for rows
 * that bypass it (SQL seeds, the dashboard), and they keep the ranking query's assumptions true.
 */
export const earlyAccessSignups = pgTable(
  'early_access_signups',
  {
    signupId: uuid('signup_id').primaryKey().defaultRandom(),
    /** Stored lower-cased and trimmed; one row per address. */
    email: text('email').notNull(),
    /** `job_seeker` | `student` | `university` | `other`. */
    interest: text('interest').notNull(),
    /** What this person shares to move up the line. Random, 8 characters, never derived from the email. */
    referralCode: text('referral_code').notNull(),
    /** The code of the person who referred this one. Null when none, or when that code was unknown. */
    referredByCode: text('referred_by_code'),
    /** `waiting` | `invited` | `joined`. Only the owner moves a row past `waiting`. */
    status: text('status').notNull().default('waiting'),
    /** When the person ticked the consent box. Required: no consent, no row. */
    consentedAt: timestamp('consented_at', { withTimezone: true, mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    /** Set by the owner when status becomes `invited`. */
    invitedAt: timestamp('invited_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    unique('early_access_signups_email_key').on(table.email),
    unique('early_access_signups_referral_code_key').on(table.referralCode),
    // A referrer who is removed (deletion on request) leaves their referrals standing, just
    // without the credit link.
    foreignKey({
      name: 'early_access_signups_referred_by_fkey',
      columns: [table.referredByCode],
      foreignColumns: [table.referralCode],
    }).onDelete('set null'),
    index('early_access_signups_referred_by_idx').on(table.referredByCode),
    index('early_access_signups_status_created_idx').on(table.status, table.createdAt),
    check(
      'early_access_signups_email_check',
      sql`${table.email} = lower(btrim(${table.email})) AND char_length(${table.email}) BETWEEN 3 AND 254`,
    ),
    check(
      'early_access_signups_interest_check',
      sql`${table.interest} IN ('job_seeker', 'student', 'university', 'other')`,
    ),
    check(
      'early_access_signups_status_check',
      sql`${table.status} IN ('waiting', 'invited', 'joined')`,
    ),
    // Same alphabet and length as REFERRAL_CODE_PATTERN in @atlas/types.
    check(
      'early_access_signups_referral_code_check',
      sql`${table.referralCode} ~ '^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{8}$'`,
    ),
    check(
      'early_access_signups_no_self_referral_check',
      sql`${table.referredByCode} IS NULL OR ${table.referredByCode} <> ${table.referralCode}`,
    ),
  ],
);
