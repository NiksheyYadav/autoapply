import { ApiError } from './api';
import {
  CONTACT_EMAIL_MAX_LENGTH,
  CONTACT_MESSAGE_MAX_LENGTH,
  CONTACT_MESSAGE_MIN_LENGTH,
  CONTACT_NAME_MAX_LENGTH,
} from './contact-contract';

/**
 * Pure logic behind the /contact page, kept out of the component so it can be tested with hostile
 * input and so every sentence that makes a claim lives in one reviewable place.
 */

/**
 * Everything the page says. The form sends the message to Atlas's own inbox through an email
 * provider and sends nothing back to the visitor, stores no copy of it on the site, and promises no
 * reply time, so none of these lines may claim otherwise: contact.test.ts scans them for the phrases
 * that would.
 */
export const CONTACT_COPY = {
  title: 'Contact us',
  subtitle: 'A question, some feedback, or a request about your data. Write to us and we will reply by email.',
  nameLabel: 'Name (optional)',
  emailLabel: 'Your email',
  emailHint: 'Where our reply goes.',
  messageLabel: 'Message',
  /** Ends on "the Privacy Policy." so the form can turn that phrase into a link. */
  notice:
    'Your message and email address go to our inbox through our email provider, and we use them only to reply to you. See the Privacy Policy.',
  submit: 'Send message',
  submitting: 'Sending…',
  successTitle: 'Message sent',
  successNote: "Thanks. We'll reply to the address you gave us. We haven't emailed you a copy.",
  another: 'Write another message',
  emailInvalid: 'Enter a valid email address so we can reply.',
  messageTooShort: `Write at least ${CONTACT_MESSAGE_MIN_LENGTH} characters.`,
  messageTooLong: `Keep your message under ${CONTACT_MESSAGE_MAX_LENGTH.toLocaleString('en-US')} characters.`,
  nameTooLong: `Keep your name under ${CONTACT_NAME_MAX_LENGTH} characters.`,
  messageHasControl: 'Your message has a character we cannot send. Remove it and try again.',
  rateLimited: 'Too many messages from this network just now. Please try again in a little while.',
  invalidInput: 'Check your email address and message, then try again.',
  unavailable:
    "We couldn't send your message right now. What you wrote is still here: try again in a little while, or write to the address on the Privacy Policy page.",
  generic:
    "We couldn't confirm that your message was sent. What you wrote is still here: try again, or write to the address on the Privacy Policy page.",
  fallbackLead: 'You can also write to the address on our',
  fallbackLink: 'Privacy Policy',
} as const;

export interface ContactDraft {
  name: string;
  email: string;
  message: string;
}

/** What goes over the wire. `name` is left out when blank; `website` is the honeypot, empty from people. */
export interface ContactPayload {
  name?: string;
  email: string;
  message: string;
  website?: string;
}

export type ContactCheck =
  | { ok: true; payload: ContactPayload }
  | { ok: false; field: 'name' | 'email' | 'message'; error: string };

/** The same rule the API applies to an address: one `@`, a dot in the domain, no spaces or controls. */
export function contactEmailLooksValid(email: string): boolean {
  const value = email.trim();
  if (value.length < 3 || value.length > CONTACT_EMAIL_MAX_LENGTH) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return false;
  const at = value.indexOf('@');
  if (at < 1 || at !== value.lastIndexOf('@')) return false;
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1 && !domain.startsWith('.');
}

/** Characters the API refuses in a message: every control character except line break, return and tab. */
// eslint-disable-next-line no-control-regex
const FORBIDDEN_IN_MESSAGE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Checks what the person typed before anything is sent, and builds the request. The API checks again;
 * this exists so a mistake is explained next to the field instead of as a failed request.
 */
export function checkContactDraft(draft: ContactDraft, website = ''): ContactCheck {
  const name = draft.name.trim();
  const email = draft.email.trim();
  const message = draft.message.trim();

  if (CONTROL.test(name) || name.length > CONTACT_NAME_MAX_LENGTH) {
    return { ok: false, field: 'name', error: CONTACT_COPY.nameTooLong };
  }
  if (!contactEmailLooksValid(email)) {
    return { ok: false, field: 'email', error: CONTACT_COPY.emailInvalid };
  }
  if (FORBIDDEN_IN_MESSAGE.test(message)) {
    return { ok: false, field: 'message', error: CONTACT_COPY.messageHasControl };
  }
  if (message.length < CONTACT_MESSAGE_MIN_LENGTH) {
    return { ok: false, field: 'message', error: CONTACT_COPY.messageTooShort };
  }
  if (message.length > CONTACT_MESSAGE_MAX_LENGTH) {
    return { ok: false, field: 'message', error: CONTACT_COPY.messageTooLong };
  }
  return {
    ok: true,
    payload: {
      ...(name === '' ? {} : { name }),
      email,
      message,
      ...(website === '' ? {} : { website }),
    },
  };
}

/** What to tell the person when sending failed. Never repeats server text. */
export function contactErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return CONTACT_COPY.rateLimited;
    if (error.status === 400) return CONTACT_COPY.invalidInput;
    if (error.status === 503) return CONTACT_COPY.unavailable;
  }
  return CONTACT_COPY.generic;
}
