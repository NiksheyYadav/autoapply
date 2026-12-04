import type { EarlyAccessInterest, EarlyAccessStanding } from '@atlas/types';
import { ApiError } from './api';
import { EARLY_ACCESS_EMAIL_MAX_LENGTH, MAX_REFERRAL_BONUS_DAYS, REFERRAL_CODE_PATTERN } from './early-access-contract';

/**
 * Pure logic behind the /early-access page, kept out of the component so it can be tested with
 * hostile input and so every sentence that makes a claim lives in one reviewable place.
 */

export const INTEREST_OPTIONS: ReadonlyArray<{ value: EarlyAccessInterest; label: string }> = [
  { value: 'job_seeker', label: 'Looking for a job' },
  { value: 'student', label: 'A student' },
  { value: 'university', label: 'A university or college' },
  { value: 'other', label: 'Something else' },
];

/**
 * Everything the page says about what happens next and what the product does. Atlas has no email
 * provider, matching is rule-based rather than AI-written, applying happens on the employer's own
 * site, and sign-up is not gated, so none of these lines may claim otherwise: early-access.test.ts
 * scans them for the phrases that would.
 */
export const EARLY_ACCESS_COPY = {
  title: 'Get early access',
  subtitle: "Atlas is in beta and opening to people in small groups. Join the list, and we'll email you when a spot opens.",
  whatYouGetTitle: 'What the beta does today',
  whatYouGet: [
    'Reads your resume and checks it for ATS problems.',
    'Scores every open job against your resume, with the reasons behind each score.',
    "Tracks each application you make. You submit on the employer's own site.",
    'Drafts referral and outreach messages that you send yourself.',
  ],
  consent:
    'I agree that Atlas stores my email address and my answer above to run the early-access list, as described in the Privacy Policy.',
  submit: 'Join the list',
  submitting: 'Joining…',
  joinedTitle: "You're on the list",
  joinedNote:
    "We haven't sent you an email. When a spot opens, we'll email the address you gave us with your sign-up link.",
  invitedTitle: "You've been invited",
  invitedNote: 'Your spot is ready. Watch the inbox of the address you signed up with for your sign-up link.',
  joinedAccountTitle: "You're in",
  joinedAccountNote: 'Your account is set up. Sign in to start.',
  shareTitle: 'Move up the line',
  shareNote: `Each person who joins with your link moves you up one day in the line, up to ${MAX_REFERRAL_BONUS_DAYS} days.`,
  copy: 'Copy link',
  copied: 'Copied',
  copyFailed: 'Select the link and copy it',
  referredNote: 'A friend sent you here.',
  emailInvalid: 'Enter a valid email address.',
  consentMissing: 'Please tick the box to continue.',
  rateLimited: 'Too many attempts from this network. Please try again in a little while.',
  invalidInput: 'Check your email address and the consent box, then try again.',
  generic: 'Something went wrong on our side. Please try again.',
} as const;

/** A `?ref=` value: the canonical code, or null for anything that cannot be one. */
export function parseReferralParam(value: string | readonly string[] | null | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== 'string') return null;
  const code = first.trim().toUpperCase();
  return REFERRAL_CODE_PATTERN.test(code) ? code : null;
}

/** The link a person shares. Empty for an origin that is not plain http(s), or a code that is not one. */
export function referralLink(origin: string, code: string): string {
  const canonical = parseReferralParam(code);
  if (canonical === null) return '';
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return '';
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return '';
  const link = new URL('/early-access', base.origin);
  link.searchParams.set('ref', canonical);
  return link.toString();
}

/**
 * A quick, forgiving check so an obvious typo is caught before a request. The server validates
 * for real; this only avoids a round trip.
 */
export function emailLooksValid(email: string): boolean {
  const value = email.trim();
  if (value.length < 3 || value.length > EARLY_ACCESS_EMAIL_MAX_LENGTH) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return false;
  const at = value.indexOf('@');
  if (at < 1 || at !== value.lastIndexOf('@')) return false;
  const domain = value.slice(at + 1);
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.') && !domain.includes('..');
}

export interface StandingView {
  title: string;
  note: string;
  /** "You are #12 of 340", or null when the person is no longer in the line. */
  place: string | null;
}

export function describeStanding(standing: EarlyAccessStanding): StandingView {
  if (standing.status === 'invited') {
    return { title: EARLY_ACCESS_COPY.invitedTitle, note: EARLY_ACCESS_COPY.invitedNote, place: null };
  }
  if (standing.status === 'joined') {
    return { title: EARLY_ACCESS_COPY.joinedAccountTitle, note: EARLY_ACCESS_COPY.joinedAccountNote, place: null };
  }
  const place =
    standing.position === null
      ? null
      : `You are #${standing.position.toLocaleString('en-US')} of ${standing.total_waiting.toLocaleString('en-US')}`;
  return { title: EARLY_ACCESS_COPY.joinedTitle, note: EARLY_ACCESS_COPY.joinedNote, place };
}

/** What to tell the person when a request failed. Never repeats server text. */
export function earlyAccessErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return EARLY_ACCESS_COPY.rateLimited;
    if (error.status === 400) return EARLY_ACCESS_COPY.invalidInput;
  }
  return EARLY_ACCESS_COPY.generic;
}

/** Where the page remembers a person's code, so coming back shows their place without asking again. */
export const EARLY_ACCESS_STORAGE_KEY = 'atlas.early-access.code';

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem' | 'removeItem'>;

/** Storage can be missing, full, or blocked (private windows): every access is allowed to fail. */
export function readStoredCode(storage: ReadableStorage | undefined): string | null {
  try {
    return parseReferralParam(storage?.getItem(EARLY_ACCESS_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storeCode(storage: WritableStorage | undefined, code: string): void {
  try {
    if (parseReferralParam(code) !== null) storage?.setItem(EARLY_ACCESS_STORAGE_KEY, code);
  } catch {
    // Not remembering is fine: the person just sees the form again.
  }
}

export function clearStoredCode(storage: WritableStorage | undefined): void {
  try {
    storage?.removeItem(EARLY_ACCESS_STORAGE_KEY);
  } catch {
    // Nothing to do.
  }
}
