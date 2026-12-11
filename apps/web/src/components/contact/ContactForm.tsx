'use client';

import { Button, Input, Label } from '@atlas/ui';
import { Check } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { CONTACT_COPY as COPY, checkContactDraft, contactErrorMessage } from '@/lib/contact';
import { CONTACT_MESSAGE_MAX_LENGTH, CONTACT_NAME_MAX_LENGTH } from '@/lib/contact-contract';
import { sendContactMessage } from '@/lib/services/contact';

const TEXTAREA_CLASS =
  'min-h-40 w-full resize-y rounded-[var(--radius-control)] border border-[var(--color-line-strong)] bg-white/[0.03] px-3.5 py-3 text-sm leading-relaxed text-[var(--color-ink)] outline-none transition-colors placeholder:text-[var(--color-ink-faint)] focus-visible:border-[var(--color-accent)] focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]/20';

type Field = 'name' | 'email' | 'message';

export function ContactForm() {
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [website, setWebsite] = React.useState(''); // honeypot: people never see this field
  const [error, setError] = React.useState<{ field: Field | null; text: string } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [sent, setSent] = React.useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);

    const checked = checkContactDraft({ name, email, message }, website);
    if (!checked.ok) {
      setError({ field: checked.field, text: checked.error });
      return;
    }

    setSubmitting(true);
    try {
      await sendContactMessage(checked.payload);
      // Only now is anything cleared: until the API confirms, the person keeps what they wrote.
      setName('');
      setEmail('');
      setMessage('');
      setSent(true);
    } catch (cause) {
      setError({ field: null, text: contactErrorMessage(cause) });
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return (
      <div role="status" className="rounded-[var(--radius-card)] border border-[var(--color-line)] p-6">
        <p className="flex items-center gap-2.5 text-lg font-medium text-[var(--color-ink)]">
          <Check className="h-5 w-5 shrink-0 text-[var(--color-accent)]" aria-hidden="true" />
          {COPY.successTitle}
        </p>
        <p className="mt-2 leading-relaxed text-[var(--color-ink-soft)]">{COPY.successNote}</p>
        <Button type="button" variant="secondary" className="mt-5" onClick={() => setSent(false)}>
          {COPY.another}
        </Button>
      </div>
    );
  }

  const invalid = (field: Field) => error?.field === field;

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      <div>
        <Label htmlFor="contact-name">{COPY.nameLabel}</Label>
        <Input
          id="contact-name"
          type="text"
          maxLength={CONTACT_NAME_MAX_LENGTH}
          autoComplete="name"
          value={name}
          aria-invalid={invalid('name')}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="contact-email">{COPY.emailLabel}</Label>
        <Input
          id="contact-email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          inputMode="email"
          value={email}
          aria-invalid={invalid('email')}
          aria-describedby="contact-email-hint"
          onChange={(e) => setEmail(e.target.value)}
        />
        <p id="contact-email-hint" className="mt-1.5 text-xs text-[var(--color-ink-faint)]">
          {COPY.emailHint}
        </p>
      </div>
      <div>
        <Label htmlFor="contact-message">{COPY.messageLabel}</Label>
        <textarea
          id="contact-message"
          required
          rows={7}
          value={message}
          aria-invalid={invalid('message')}
          aria-describedby="contact-message-count"
          className={TEXTAREA_CLASS}
          onChange={(e) => setMessage(e.target.value)}
        />
        <p id="contact-message-count" className="mt-1.5 text-right text-xs text-[var(--color-ink-faint)]">
          {message.trim().length.toLocaleString('en-US')} / {CONTACT_MESSAGE_MAX_LENGTH.toLocaleString('en-US')}
        </p>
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

      <p className="text-xs leading-relaxed text-[var(--color-ink-faint)]">
        {COPY.notice.replace(' See the Privacy Policy.', ' See ')}
        <Link href="/privacy" className="text-[var(--color-accent)] underline-offset-2 hover:underline">
          the Privacy Policy
        </Link>
        .
      </p>

      {error ? (
        <p role="alert" className="text-sm text-[var(--color-serious)]">
          {error.text}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={submitting}>
        {submitting ? COPY.submitting : COPY.submit}
      </Button>
      <p className="text-center text-sm text-[var(--color-ink-faint)]">
        {COPY.fallbackLead}{' '}
        <Link href="/privacy" className="font-medium text-[var(--color-accent)] underline-offset-2 hover:underline">
          {COPY.fallbackLink}
        </Link>{' '}
        page.
      </p>
    </form>
  );
}
