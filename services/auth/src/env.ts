import {
  baseEnvSchema,
  databaseEnvSchema,
  httpEnvSchema,
  loadEnv,
  rateLimitWindowSchema,
  storageEnvSchema,
  supabaseAuthEnvSchema,
} from '@atlas/config';
import { z } from 'zod';

/** An env var that Vercel and `.env` files often leave present but blank: blank means "not set". */
function blankToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

export const authServiceEnvSchema = z.object({
  ...baseEnvSchema.shape,
  ...databaseEnvSchema.shape,
  ...httpEnvSchema.shape,
  ...supabaseAuthEnvSchema.shape,
  /**
   * Account deletion removes a user's stored resume files, so this service
   * needs the same storage settings as profile-service. On Vercel all services
   * share one project's environment, so nothing extra is set there.
   */
  ...storageEnvSchema.shape,
  /**
   * Budgets for the two account-privacy routes, per client address per window.
   * They replace (do not add to) the general RATE_LIMIT_* budget on those
   * routes, and the delete budget is deliberately the smaller one. Counters
   * live in each function instance's memory, like the general limiter.
   */
  PRIVACY_EXPORT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
  PRIVACY_DELETE_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(3),
  PRIVACY_RATE_LIMIT_WINDOW: rateLimitWindowSchema.default('1 hour'),
  /**
   * Budgets for the public early-access routes, per client address per window. Like the privacy
   * budgets they replace the general RATE_LIMIT_* budget on those routes, and the counters live
   * in each function instance's memory. Sign-ups are the scarcer one: a person needs one, so thirty
   * an hour leaves room for a shared campus address (the audience is students) while still stopping
   * a script. Raise them if many more real people sit behind one address.
   */
  EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
  EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  EARLY_ACCESS_RATE_LIMIT_WINDOW: rateLimitWindowSchema.default('1 hour'),
  /**
   * Optional: an email to the owner's own inbox for each new early-access sign-up, sent through
   * Resend's HTTP API. All three of the first group must be set for it to run; with any missing it
   * does nothing (a partly set group is reported once at start-up). It never emails the person who
   * signed up, and a failure here never fails or slows the sign-up beyond the timeout below.
   *
   *   RESEND_API_KEY            a Resend API key allowed to send. A secret: set it in the host's
   *                             environment only, never in code or a committed file.
   *   EARLY_ACCESS_NOTIFY_FROM  a sender on a domain verified in Resend, e.g. "Atlas <hello@example.com>".
   *   EARLY_ACCESS_NOTIFY_TO    the one inbox that receives the notices.
   *
   * EARLY_ACCESS_NOTIFY_DAILY_CAP is how many sign-ups per UTC day are emailed. Resend's free plan
   * allows 100 emails a day (sent and received together) and does not queue or retry past that, so
   * an uncapped launch-day spike could use up the allowance other mail from the same account needs.
   * The sign-up after the cap sends one "limit reached" notice; later ones are saved, not emailed.
   * 0 turns the sign-up notices off without removing the keys (the contact form is unaffected).
   *
   * The same three settings also carry the contact form (POST /v1/auth/contact), which forwards a
   * visitor's message to the same inbox with the visitor as reply-to. With them unset the form
   * answers 503 and tells the visitor to use the address on the Privacy page instead.
   * CONTACT_DAILY_CAP is how many messages one function instance forwards per UTC day (0 switches the
   * form off). The messages are not stored anywhere, so this is a per-instance count held in memory,
   * the same trade-off as the rate limiter: it bounds the sending allowance, it is not an exact total.
   */
  // These are deliberately forgiving: a typo in an optional courtesy feature must never stop the
  // auth service (and so sign-in) from starting. The addresses are checked where they are used,
  // which turns the emails off with a warning; a bad number falls back to its default.
  RESEND_API_KEY: z.preprocess(blankToUndefined, z.string().trim().max(500).optional()),
  EARLY_ACCESS_NOTIFY_FROM: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  EARLY_ACCESS_NOTIFY_TO: z.preprocess(blankToUndefined, z.string().trim().max(320).optional()),
  EARLY_ACCESS_NOTIFY_DAILY_CAP: z.coerce.number().int().min(0).max(100000).catch(40).default(40),
  CONTACT_DAILY_CAP: z.coerce.number().int().min(0).max(100000).catch(20).default(20),
  EARLY_ACCESS_NOTIFY_TIMEOUT_MS: z.coerce.number().int().min(250).max(10000).catch(2500).default(2500),
  /**
   * Budget for the public contact route, per client address per window. It replaces (does not add
   * to) the general RATE_LIMIT_* budget on that route; counters live in each function instance's
   * memory. Five an hour is plenty for a person writing to us and small for a script.
   */
  CONTACT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(5),
  CONTACT_RATE_LIMIT_WINDOW: rateLimitWindowSchema.default('1 hour'),
});

export type AuthServiceEnv = z.infer<typeof authServiceEnvSchema>;

/**
 * Local dev runs every service from one shared `.env`, so ports are
 * disambiguated per-service (`AUTH_SERVICE_PORT`, docs/10 § Config layers).
 * Production runs one container per service and can set `PORT` directly.
 */
export function loadAuthServiceEnv(
  source: Record<string, string | undefined> = process.env,
): AuthServiceEnv {
  const normalized = { ...source, PORT: source.PORT ?? source.AUTH_SERVICE_PORT };
  return loadEnv('auth-service', authServiceEnvSchema, normalized);
}
