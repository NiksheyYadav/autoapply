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

/** One message from the contact form. Everything here is already validated by the request schema. */
export interface ContactNotice {
  name: string | undefined;
  email: string;
  message: string;
  at: Date;
}

/**
 * What happened to a contact message:
 *  - `sent`         Resend accepted it.
 *  - `failed`       Resend refused it or could not be reached; the visitor should try again later.
 *  - `limited`      today's cap for contact messages is used up; nothing was sent.
 *  - `unavailable`  the form is switched off (cap 0); nothing was sent.
 */
export type ContactOutcome = 'sent' | 'failed' | 'limited' | 'unavailable';

/**
 * Emails to the owner's own inbox, through Resend. It never emails anyone else: the only recipient
 * is the configured inbox, and a visitor's address appears only inside the body and as `reply_to`.
 */
export interface OwnerNotifier {
  /**
   * Emails the owner about a new sign-up, or about the daily limit being reached, or does nothing
   * (past the limit, or with sign-up notices switched off). Never throws and never rejects: a notice
   * is a courtesy, and the sign-up it describes is already saved.
   */
  signup(notice: EarlyAccessSignupNotice): Promise<void>;
  /**
   * Forwards one contact-form message to the owner, with the sender as `reply_to`. Never throws.
   * Unlike a sign-up notice, the message exists nowhere else (it is not stored), so the caller must
   * tell the visitor when the outcome is not `sent`.
   */
  contact(notice: ContactNotice): Promise<ContactOutcome>;
}

export interface NotifierConfig {
  apiKey: string;
  from: string;
  to: string;
  /** Sign-ups emailed per UTC day. 0 switches sign-up notices off. */
  signupDailyCap: number;
  /** Contact messages forwarded per UTC day, per function instance. 0 switches the form off. */
  contactDailyCap: number;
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

/** Resolves the settings, or `undefined` when owner emails are off (nothing, or only part, is set). */
export function notifierConfigFromEnv(
  env: Pick<
    AuthServiceEnv,
    | 'RESEND_API_KEY'
    | 'EARLY_ACCESS_NOTIFY_FROM'
    | 'EARLY_ACCESS_NOTIFY_TO'
    | 'EARLY_ACCESS_NOTIFY_DAILY_CAP'
    | 'CONTACT_DAILY_CAP'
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
    logger?.warn({ missing }, 'owner emails are off: the settings are incomplete');
    return undefined;
  }
  if (!isValidSender(from) || !emailSchema.safeParse(to).success) {
    const invalid = [
      isValidSender(from) ? null : 'EARLY_ACCESS_NOTIFY_FROM',
      emailSchema.safeParse(to).success ? null : 'EARLY_ACCESS_NOTIFY_TO',
    ].filter((name): name is string => name !== null);
    logger?.warn({ invalid }, 'owner emails are off: an address setting is not a valid email');
    return undefined;
  }
  return {
    apiKey,
    from,
    to,
    signupDailyCap: env.EARLY_ACCESS_NOTIFY_DAILY_CAP,
    contactDailyCap: env.CONTACT_DAILY_CAP,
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
      'To change the cap, set EARLY_ACCESS_NOTIFY_DAILY_CAP on the backend project.',
    ].join('\n'),
  };
}

const SUBJECT_NAME_MAX = 60;

/** A name made safe for one line of a subject: control characters become spaces, then it is cut. */
function subjectLabel(name: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  const oneLine = (name ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (oneLine === '') return 'a visitor';
  return oneLine.length > SUBJECT_NAME_MAX ? `${oneLine.slice(0, SUBJECT_NAME_MAX - 1)}…` : oneLine;
}

/**
 * The text of the email for a contact message. Plain text only: the message goes in verbatim and is
 * never put into markup. The sender's address is in the body and in `reply_to`, not in the subject,
 * which shows in lock-screen notifications and mail previews.
 */
export function contactEmail(notice: ContactNotice): { subject: string; text: string } {
  return {
    subject: `Atlas contact: ${subjectLabel(notice.name)}`,
    text: [
      'Someone sent a message through the Atlas contact form.',
      '',
      `Name:     ${notice.name === undefined || notice.name === '' ? '(not given)' : notice.name}`,
      `Email:    ${notice.email}`,
      `Time:     ${notice.at.toISOString()} (UTC)`,
      '',
      'Reply to this email and your reply goes to the address above. Atlas did not verify that the',
      'person owns it, so treat links and requests in the message the way you would from any stranger.',
      '',
      '--- message ---',
      notice.message,
      '--- end of message ---',
    ].join('\n'),
  };
}

export interface CreateNotifierOptions {
  config: NotifierConfig;
  logger: Pick<Logger, 'warn'>;
  /** Injected in tests; the global `fetch` in production. */
  fetchImpl?: typeof fetch;
}

export function createOwnerNotifier(options: CreateNotifierOptions): OwnerNotifier {
  const { config, logger } = options;
  const doFetch = options.fetchImpl ?? fetch;

  // Contact messages are not stored, so there is no table to count them in. The counter lives in this
  // function instance's memory, like the rate limiter's: it bounds what one instance forwards in a
  // UTC day, which is the safeguard for the sending allowance, not an exact global count.
  let contactDay = '';
  let contactCount = 0;

  /** Sends one plain-text email to the owner. True only when Resend accepted it. Never throws. */
  async function send(
    kind: 'signup' | 'contact',
    message: { subject: string; text: string; replyTo?: string },
  ): Promise<boolean> {
    try {
      const response = await doFetch(RESEND_EMAILS_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          'content-type': 'application/json',
          // Resend can answer a client with no User-Agent with a 403 (code 1010).
          'user-agent': 'atlas-auth-service/1.0',
        },
        body: JSON.stringify({
          from: config.from,
          to: [config.to],
          subject: message.subject,
          text: message.text,
          ...(message.replyTo === undefined ? {} : { reply_to: [message.replyTo] }),
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      if (!response.ok) {
        // The status is enough to act on (401 key, 403 domain, 422 sender, 429 quota). The body and
        // the request are deliberately not logged: the request holds what a visitor just typed.
        logger.warn({ kind, status: response.status }, 'owner email was not accepted');
        return false;
      }
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown';
      logger.warn({ kind, reason }, 'owner email could not be sent');
      return false;
    }
  }

  return {
    async signup(notice) {
      if (config.signupDailyCap === 0) return;
      if (notice.signedUpToday > config.signupDailyCap + 1) return;
      await send(
        'signup',
        notice.signedUpToday === config.signupDailyCap + 1 ? capReachedEmail(config.signupDailyCap) : signupEmail(notice),
      );
    },

    async contact(notice) {
      if (config.contactDailyCap === 0) return 'unavailable';
      // The address becomes a header on the owner's side; the request schema already refused anything
      // odd, and this check keeps the notifier safe for any other caller.
      if (!emailSchema.safeParse(notice.email).success) return 'failed';

      const day = notice.at.toISOString().slice(0, 10);
      if (day !== contactDay) {
        contactDay = day;
        contactCount = 0;
      }
      if (contactCount >= config.contactDailyCap) return 'limited';
      // Attempts count, not only successes: a failing provider must not turn the form into a loop.
      contactCount += 1;

      const { subject, text } = contactEmail(notice);
      return (await send('contact', { subject, text, replyTo: notice.email })) ? 'sent' : 'failed';
    },
  };
}
