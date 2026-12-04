import type { EarlyAccessStanding } from '@atlas/types';
import { z } from 'zod';

/**
 * The few runtime values the early-access page needs from the shared contract in
 * packages/types/src/early-access.ts.
 *
 * Why they are mirrored here instead of imported: the web app only ever imports TYPES from
 * `@atlas/types` (they are erased at build time). That package's index re-exports its files with
 * Node-style `./x.js` specifiers for the TypeScript sources, which `next build` (Turbopack) cannot
 * resolve, so a runtime import fails the production build even though typecheck and the tests pass.
 *
 * Nothing can drift silently: apps/web/test/early-access.test.ts pins every value below to the
 * shared one and checks that this schema and the shared schema accept and refuse the same input,
 * and it fails if any web source file imports a runtime value from `@atlas/types`.
 */

export const REFERRAL_CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{8}$/;

/** The most queue credit one person can earn, in days. Also the cap in the SQL that ranks the list. */
export const MAX_REFERRAL_BONUS_DAYS = 10;

/** Whether referrals move anyone up the line. Off for launch; mirrors `@atlas/types` (a test keeps them equal). */
export const REFERRAL_CREDIT_ENABLED = false;

/** RFC 5321 caps an address at 254 characters. */
export const EARLY_ACCESS_EMAIL_MAX_LENGTH = 254;

/** What the API answers. Parsing it keeps a wrong or tampered response from reaching the page. */
export const earlyAccessStandingSchema = z.object({
  code: z.string().regex(REFERRAL_CODE_PATTERN),
  status: z.enum(['waiting', 'invited', 'joined']),
  position: z.number().int().min(1).nullable(),
  total_waiting: z.number().int().min(0),
  referral_count: z.number().int().min(0),
  referral_bonus_days: z.number().int().min(0).max(MAX_REFERRAL_BONUS_DAYS),
}) satisfies z.ZodType<EarlyAccessStanding>;
