'use client';

import type { EarlyAccessInterest, EarlyAccessStanding } from '@atlas/types';
import { Button, Input, Label } from '@atlas/ui';
import { Check, Copy } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import {
  EARLY_ACCESS_COPY as COPY,
  INTEREST_OPTIONS,
  clearStoredCode,
  describeStanding,
  earlyAccessErrorMessage,
  emailLooksValid,
  parseReferralParam,
  readStoredCode,
  referralLink,
  storeCode,
} from '@/lib/early-access';
import { REFERRAL_CREDIT_ENABLED } from '@/lib/early-access-contract';
import { fetchEarlyAccessStanding, requestEarlyAccess } from '@/lib/services/early-access';

/** Storage can throw just by being touched (blocked cookies, some private windows). */
function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const SELECT_CLASS =
  'h-11 w-full rounded-[var(--radius-control)] border border-[var(--color-line-strong)] bg-white/[0.03] px-3.5 text-sm text-[var(--color-ink)] outline-none transition-colors focus-visible:border-[var(--color-accent)] focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]/20';

export function EarlyAccessForm() {
  const searchParams = useSearchParams();
  const ref = parseReferralParam(searchParams.get('ref'));

  const [email, setEmail] = React.useState('');
  const [interest, setInterest] = React.useState<EarlyAccessInterest>('job_seeker');
  const [consent, setConsent] = React.useState(false);
  const [website, setWebsite] = React.useState(''); // honeypot: people never see this field
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [standing, setStanding] = React.useState<EarlyAccessStanding | null>(null);

  // Coming back: show the saved place instead of the form. A code the server no longer knows is dropped.
  React.useEffect(() => {
    let cancelled = false;
    const stored = readStoredCode(browserStorage());
    if (stored === null) return;
    fetchEarlyAccessStanding(stored)
      .then((found) => {
        if (cancelled) return;
        if (found === null) clearStoredCode(browserStorage());
        else setStanding(found);
      })
      .catch(() => undefined); // offline or throttled: the form is still there
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!emailLooksValid(email)) {
      setError(COPY.emailInvalid);
      return;
    }
    if (!consent) {
      setError(COPY.consentMissing);
      return;
    }
    setSubmitting(true);
    try {
      const result = await requestEarlyAccess({
        email: email.trim(),
        interest,
        consent: true,
        ...(ref === null ? {} : { ref }),
        ...(website === '' ? {} : { website }),
      });
      storeCode(browserStorage(), result.code);
      setStanding(result);
    } catch (cause) {
      setError(earlyAccessErrorMessage(cause));
    } finally {
      setSubmitting(false);
    }
  }

  if (standing !== null) {
    return <StandingView standing={standing} />;
  }

  return (
    <AuthShell title={COPY.title} subtitle={COPY.subtitle}>
      <p className="mb-6 font-[var(--font-mono)] text-xs uppercase tracking-[0.18em] text-[var(--color-accent)]">
        Beta · early access
      </p>
      {REFERRAL_CREDIT_ENABLED && ref !== null ? (
        <p className="mb-5 text-sm text-[var(--color-progress)]">{COPY.referredNote}</p>
      ) : null}
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div>
          <Label htmlFor="ea-email">Email</Label>
          <Input
            id="ea-email"
            type="email"
            required
            maxLength={254}
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="ea-interest">I am…</Label>
          <select
            id="ea-interest"
            className={SELECT_CLASS}
            value={interest}
            onChange={(e) => setInterest(e.target.value as EarlyAccessInterest)}
          >
            {INTEREST_OPTIONS.map((option) => (
              <option key={option.value} value={option.value} className="bg-[var(--color-surface)]">
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div aria-hidden="true" className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden">
          <label>
            Website
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </label>
        </div>

        <label className="flex items-start gap-3 text-sm leading-relaxed text-[var(--color-ink-soft)]">
          <input
            type="checkbox"
            required
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
          />
          <span>
            {COPY.consent.replace(' the Privacy Policy.', ' ')}
            <Link href="/privacy" className="font-medium text-[var(--color-accent)] underline-offset-2 hover:underline">
              the Privacy Policy
            </Link>
            .
          </span>
        </label>
        <p className="-mt-2 text-xs leading-relaxed text-[var(--color-ink-faint)]">
          By joining you also accept the{' '}
          <Link href="/terms" className="text-[var(--color-accent)] underline-offset-2 hover:underline">
            Terms
          </Link>
          .
        </p>

        {error ? (
          <p role="alert" className="text-sm text-[var(--color-serious)]">
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={submitting}>
          {submitting ? COPY.submitting : COPY.submit}
        </Button>
      </form>

      <div className="mt-10 border-t border-[var(--color-line)] pt-6">
        <h2 className="text-sm font-medium text-[var(--color-ink)]">{COPY.whatYouGetTitle}</h2>
        <ul className="mt-3 flex flex-col gap-2 text-sm leading-relaxed text-[var(--color-ink-soft)]">
          {COPY.whatYouGet.map((line) => (
            <li key={line} className="flex gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-center text-sm text-[var(--color-ink-faint)]">
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-[var(--color-accent)]">
            Sign in
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}

function StandingView({ standing }: { standing: EarlyAccessStanding }) {
  const view = describeStanding(standing);
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const linkRef = React.useRef<HTMLInputElement>(null);
  const link = referralLink(window.location.origin, standing.code);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopyState('copied');
    } catch {
      linkRef.current?.select();
      setCopyState('failed');
    }
    window.setTimeout(() => setCopyState('idle'), 2500);
  }

  return (
    <AuthShell title={view.title} subtitle={view.place ?? ''}>
      <div className="flex flex-col gap-6">
        <p className="text-sm leading-relaxed text-[var(--color-ink-soft)]">{view.note}</p>

        {standing.status === 'joined' ? (
          <Button asChild size="lg">
            <Link href="/login">Sign in</Link>
          </Button>
        ) : null}

        {REFERRAL_CREDIT_ENABLED && standing.status === 'waiting' && link !== '' ? (
          <div>
            <h2 className="text-sm font-medium text-[var(--color-ink)]">{COPY.shareTitle}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-ink-soft)]">{COPY.shareNote}</p>
            <div className="mt-3 flex gap-2">
              <Input
                ref={linkRef}
                readOnly
                value={link}
                aria-label="Your referral link"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button type="button" variant="secondary" size="md" onClick={() => void copyLink()}>
                {copyState === 'copied' ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                {copyState === 'copied' ? COPY.copied : COPY.copy}
              </Button>
            </div>
            <p role="status" aria-live="polite" className="mt-2 text-xs text-[var(--color-ink-faint)]">
              {copyState === 'failed' ? COPY.copyFailed : ''}
            </p>
            {standing.referral_count > 0 ? (
              <p className="mt-3 text-sm text-[var(--color-progress)]">
                {standing.referral_count} {standing.referral_count === 1 ? 'person has' : 'people have'} joined with your
                link ({standing.referral_bonus_days} {standing.referral_bonus_days === 1 ? 'day' : 'days'} of credit).
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </AuthShell>
  );
}
