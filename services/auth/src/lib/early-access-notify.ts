import { z } from 'zod';
import type { EarlyAccessInterest } from '@atlas/types';
import type { Logger } from '@atlas/utils';
import type { AuthServiceEnv } from '../env.js';

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';

/** What the owner is told about one new sign-up. Everything here is already validated. */
export interface EarlyAccessSignupNotice {
  email: string;
  interest: EarlyAccessInterest;
  /** Place in the line right now (null if the row is no longer waiting). */
  position: number | null;
  totalWaiting: number;
  /** How many sign-ups exist since 00:00 UTC today, this one included. */
  signedUpToday: number;
  at: Date;
}

export interface EarlyAccessNotifier {
  /**
   * Emails the owner about a new sign-up, or about the daily limit being reached, or does nothing
   * (past the limit). Never throws and never rejects: a notice is a courtesy, and the sign-up it
   * describes is already saved.
   */
  signup(notice: EarlyAccessSignupNotice): Promise<void>;
}

export interface NotifierConfig {
  apiKey: string;
  from: string;
  to: string;
  dailyCap: number;
  timeoutMs: number;
}

const emailSchema = z.string().email();

/** `a@b.c` or `Some Name <a@b.c>`: the only two shapes Resend's `from` needs here. */
const SENDER = /^(?:[^<>\r\n]{0,100}<([^<>\s]+)>|([^<>\s]+))$/;

function isValidSender(from: string): boolean {
  const match = SENDER.exec(from);
  const address = match?.[1] ?? match?.[2];
  return address !== undefined && emailSchema.safeParse(address).success;
}

/** Resolves the settings, or `undefined` when the notices are off (nothing, or only part, is set). */
export function notifierConfigFromEnv(
  env: Pick<
    AuthServiceEnv,
    | 'RESEND_API_KEY'
    | 'EARLY_ACCESS_NOTIFY_FROM'
    | 'EARLY_ACCESS_NOTIFY_TO'
    | 'EARLY_ACCESS_NOTIFY_DAILY_CAP'
    | 'EARLY_ACCESS_NOTIFY_TIMEOUT_MS'
  >,
  logger?: Pick<Logger, 'warn'>,
): NotifierConfig | undefined {
  const apiKey = env.RESEND_API_KEY;
  const from = env.EARLY_ACCESS_NOTIFY_FROM;
  const to = env.EARLY_ACCESS_NOTIFY_TO;
  const present = [apiKey, from, to].filter((value) => value !== undefined).length;
  if (present === 0) return undefined;
  if (apiKey === undefined || from === undefined || to === undefined) {
    // Names only, never values: a half-set group is a mistake worth saying out loud, once.
    const missing = [
      apiKey === undefined ? 'RESEND_API_KEY' : null,
      from === undefined ? 'EARLY_ACCESS_NOTIFY_FROM' : null,
      to === undefined ? 'EARLY_ACCESS_NOTIFY_TO' : null,
    ].filter((name): name is string => name !== null);
    logger?.warn({ missing }, 'early-access sign-up emails are off: the settings are incomplete');
    return undefined;
  }
  if (!isValidSender(from) || !emailSchema.safeParse(to).success) {
    const invalid = [
      isValidSender(from) ? null : 'EARLY_ACCESS_NOTIFY_FROM',
      emailSchema.safeParse(to).success ? null : 'EARLY_ACCESS_NOTIFY_TO',
    ].filter((name): name is string => name !== null);
    logger?.warn({ invalid }, 'early-access sign-up emails are off: an address setting is not a valid email');
    return undefined;
  }
  if (env.EARLY_ACCESS_NOTIFY_DAILY_CAP === 0) return undefined;
  return {
    apiKey,
    from,
    to,
    dailyCap: env.EARLY_ACCESS_NOTIFY_DAILY_CAP,
    timeoutMs: env.EARLY_ACCESS_NOTIFY_TIMEOUT_MS,
  };
}

/** The text of the email for a sign-up. Plain text only, built from validated fields. */
export function signupEmail(notice: EarlyAccessSignupNotice): { subject: string; text: string } {
  const place =
    notice.position === null ? 'no longer waiting' : `#${notice.position} of ${notice.totalWaiting} waiting`;
  return {
    // No address in the subject: subjects show up in lock-screen notifications and mail previews.
    subject: notice.position === null ? 'Atlas waitlist: new sign-up' : `Atlas waitlist: sign-up #${notice.position}`,
    text: [
      'A new person joined the Atlas early-access list.',
      '',
      `Email:    ${notice.email}`,
      `Role:     ${notice.interest}`,
      `Place:    ${place}`,
      `Time:     ${notice.at.toISOString()} (UTC)`,
      '',
      'This copy is for you only. Atlas sent nothing to this person.',
      'The whole list, in order, is in the early_access_signups table.',
    ].join('\n'),
  };
}

/** The one notice sent when the daily cap is reached. */
export function capReachedEmail(cap: number): { subject: string; text: string } {
  return {
    subject: 'Atlas waitlist: daily email limit reached',
    text: [
      `${cap} sign-ups have been emailed to you so far today (UTC).`,
      '',
      'Sign-ups after this one are still saved, but they will not be emailed today. The cap keeps a',
      'busy day from using up the sending allowance your Resend account needs for other mail.',
      'The whole list, in order, is in the early_access_signups table.',
      '',
      'To change the cap, set EARLY_ACCESS_NOTIFY_DAILY_CAP on the auth service.',
    ].join('\n'),
  };
}

export interface CreateNotifierOptions {
  config: NotifierConfig;
  logger: Pick<Logger, 'warn'>;
  /** Injected in tests; the global `fetch` in production. */
  fetchImpl?: typeof fetch;
}

export function createEarlyAccessNotifier(options: CreateNotifierOptions): EarlyAccessNotifier {
  const { config, logger } = options;
  const doFetch = options.fetchImpl ?? fetch;

  async function send(message: { subject: string; text: string }): Promise<void> {
    try {
      const response = await doFetch(RESEND_EMAILS_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json',
          // Resend can answer a client with no User-Agent with a 403 (code 1010).
          'user-agent': 'atlas-auth-service/1.0',
        },
        body: JSON.stringify({ from: config.from, to: [config.to], subject: message.subject, text: message.text }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      if (!response.ok) {
        // The status is enough to act on (401 key, 403 domain, 422 sender, 429 quota). The body and
        // the request are deliberately not logged: the request holds the address that just signed up.
        logger.warn({ status: response.status }, 'early-access sign-up email was not accepted');
      }
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown';
      logger.warn({ reason }, 'early-access sign-up email could not be sent');
    }
  }

  return {
    async signup(notice) {
      if (notice.signedUpToday > config.dailyCap + 1) return;
      await send(notice.signedUpToday === config.dailyCap + 1 ? capReachedEmail(config.dailyCap) : signupEmail(notice));
    },
  };
}
