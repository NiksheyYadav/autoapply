import { z } from 'zod';

/**
 * Contact-form contract, shared by services/auth (the API) and apps/web (the /contact page).
 * The route is public and unauthenticated and forwards the message to the owner's inbox, so the
 * schema is small, strict, and refuses anything that could be used to smuggle extra mail headers
 * or control characters into the email that is built from it.
 */

/** Longest name accepted. It ends up in an email subject, which is cut shorter again there. */
export const CONTACT_NAME_MAX_LENGTH = 100;
export const CONTACT_MESSAGE_MIN_LENGTH = 10;
export const CONTACT_MESSAGE_MAX_LENGTH = 2000;

/** RFC 5321 caps an address at 254 characters; nothing longer is a real mailbox. */
export const CONTACT_EMAIL_MAX_LENGTH = 254;

/** No control characters at all: a name is one line. */
// eslint-disable-next-line no-control-regex
const SINGLE_LINE = /^[^\u0000-\u001f\u007f]*$/;

/** A message may span lines (\n, \r, \t) but carries no other control character, NUL included. */
// eslint-disable-next-line no-control-regex
const MESSAGE_TEXT = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;

export const contactMessageRequestSchema = z
  .object({
    /** Optional. Trimmed; the page omits it when blank. */
    name: z.string().trim().max(CONTACT_NAME_MAX_LENGTH).regex(SINGLE_LINE).optional(),
    /** Where the owner's reply goes. Same rules as the early-access address: trimmed, lower-cased. */
    email: z
      .string()
      .max(320)
      .trim()
      .toLowerCase()
      .pipe(z.email().max(CONTACT_EMAIL_MAX_LENGTH)),
    message: z
      .string()
      .trim()
      .min(CONTACT_MESSAGE_MIN_LENGTH)
      .max(CONTACT_MESSAGE_MAX_LENGTH)
      .regex(MESSAGE_TEXT),
    /** Honeypot: hidden from people by the form, filled in by form-stuffing bots. */
    website: z.string().max(200).optional(),
  })
  // Unknown keys are an error, not silently dropped.
  .strict();
export type ContactMessageRequest = z.infer<typeof contactMessageRequestSchema>;

/** What the API answers once the message has been handed to the mail provider. */
export const contactMessageResponseSchema = z.object({ ok: z.literal(true) });
export type ContactMessageResponse = z.infer<typeof contactMessageResponseSchema>;
