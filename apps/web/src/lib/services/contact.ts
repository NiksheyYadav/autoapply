import { apiFetch } from '../api';
import { SERVICE_URLS } from '../config';
import type { ContactPayload } from '../contact';
import { contactMessageResponseSchema } from '../contact-contract';

/**
 * The public contact route of the auth service. No account, no token. It resolves only when the API
 * confirmed the message was handed to the mail provider; any failure rejects, so the page can keep
 * what the person wrote and say plainly that it was not sent.
 */
export async function sendContactMessage(input: ContactPayload): Promise<void> {
  const data = await apiFetch<unknown>(SERVICE_URLS.auth, '/v1/auth/contact', { method: 'POST', body: input });
  contactMessageResponseSchema.parse(data);
}
