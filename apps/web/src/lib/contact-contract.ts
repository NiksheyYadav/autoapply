import type { ContactMessageResponse } from '@atlas/types';
import { z } from 'zod';

/**
 * The few runtime values the contact page needs from the shared contract in
 * packages/types/src/contact.ts.
 *
 * They are mirrored here instead of imported for the same reason as apps/web/src/lib/early-access-contract.ts:
 * the web app only ever imports TYPES from `@atlas/types`, because `next build` (Turbopack) cannot
 * resolve that package's Node-style `./x.js` re-exports at runtime.
 *
 * Nothing can drift silently: apps/web/test/contact.test.ts pins every value below to the shared one
 * and checks that this schema and the shared schema accept and refuse the same input.
 */

export const CONTACT_NAME_MAX_LENGTH = 100;
export const CONTACT_MESSAGE_MIN_LENGTH = 10;
export const CONTACT_MESSAGE_MAX_LENGTH = 2000;

/** RFC 5321 caps an address at 254 characters. */
export const CONTACT_EMAIL_MAX_LENGTH = 254;

/** What the API answers once the message has been handed to the mail provider. */
export const contactMessageResponseSchema = z.object({ ok: z.literal(true) }) satisfies z.ZodType<ContactMessageResponse>;
