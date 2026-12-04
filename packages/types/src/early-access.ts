import { z } from 'zod';

/**
 * Early-access waitlist contract, shared by services/auth (the API) and apps/web
 * (the /early-access page). The list is public-facing and unauthenticated, so
 * everything here is deliberately small and strictly validated.
 */

export const EARLY_ACCESS_INTERESTS = ['job_seeker', 'student', 'university', 'other'] as const;
export type EarlyAccessInterest = (typeof EARLY_ACCESS_INTERESTS)[number];

export const EARLY_ACCESS_STATUSES = ['waiting', 'invited', 'joined'] as const;
export type EarlyAccessStatus = (typeof EARLY_ACCESS_STATUSES)[number];

/**
 * Referral codes are shared in links and typed by hand, so the alphabet leaves out
 * characters that look alike (0/O, 1/I/L) and U (accidental words). 30 symbols over
 * 8 positions is about 6.6e11 codes: far too many to guess within the per-address
 * rate limits on the lookup route.
 */
export const REFERRAL_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const REFERRAL_CODE_LENGTH = 8;
export const REFERRAL_CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{8}$/;

/**
 * Each successful referral moves a person up the queue by one day, and this many days
 * is the most anyone can gain. The same constant is used in the SQL that ranks the list.
 */
export const MAX_REFERRAL_BONUS_DAYS = 10;

/**
 * Whether referrals move anyone up the line. Off for launch: the line is strictly by sign-up time,
 * so nobody can jump it by creating addresses. Referrals are still recorded and counted. Turning
 * this on is one change here and one in the web copy of the contract
 * (apps/web/src/lib/early-access-contract.ts, which a test keeps equal); the SQL that ranks the
 * list, the share link on the page and the credit tests all follow it.
 */
export const REFERRAL_CREDIT_ENABLED = false;

/** RFC 5321 caps an address at 254 characters; nothing longer is a real mailbox. */
export const EARLY_ACCESS_EMAIL_MAX_LENGTH = 254;

export const earlyAccessSignupRequestSchema = z
  .object({
    // Trimmed and lower-cased before validation: the table stores one row per lower-cased
    // address, so "A@x.com " and "a@x.com" are the same person.
    email: z.string().max(320).trim().toLowerCase().pipe(z.email().max(EARLY_ACCESS_EMAIL_MAX_LENGTH)),
    interest: z.enum(EARLY_ACCESS_INTERESTS),
    /** Must be exactly true: the page's checkbox. A missing or false value is refused. */
    consent: z.literal(true),
    /** Another person's referral code. Malformed or unknown codes are ignored, never reported. */
    ref: z.string().max(32).optional(),
    /** Honeypot: hidden from people by the form, filled in by form-stuffing bots. */
    website: z.string().max(200).optional(),
  })
  // Unknown keys are an error, not silently dropped: nothing a client sends can reach a column
  // it was not meant to (status, invited_at, referred_by_code, ...).
  .strict();
export type EarlyAccessSignupRequest = z.infer<typeof earlyAccessSignupRequestSchema>;

/** One person's place in the line. `position` is null once they are no longer waiting. */
export const earlyAccessStandingSchema = z.object({
  code: z.string().regex(REFERRAL_CODE_PATTERN),
  status: z.enum(EARLY_ACCESS_STATUSES),
  position: z.number().int().min(1).nullable(),
  total_waiting: z.number().int().min(0),
  referral_count: z.number().int().min(0),
  /** Days of queue credit earned so far: referral_count, capped at MAX_REFERRAL_BONUS_DAYS. */
  referral_bonus_days: z.number().int().min(0).max(MAX_REFERRAL_BONUS_DAYS),
});
export type EarlyAccessStanding = z.infer<typeof earlyAccessStandingSchema>;
