import type { FastifyInstance } from 'fastify';
import { contactMessageRequestSchema, type ContactMessageResponse } from '@atlas/types';
import { AppError } from '@atlas/utils';
import type { AppDeps } from '../../app.js';

/**
 * The contact form: one public route, no account needed, that forwards a visitor's message to the
 * owner's inbox through the owner notifier (see lib/owner-notify.ts). Anyone on the internet can call
 * it, so it is defensive in the same ways the early-access routes are:
 *
 *  - A strict per-address rate limit (see app.ts) and a strict request schema: unknown keys, a bad
 *    address, a message that is too short or too long, or control characters are all a plain 400.
 *  - The message is NOT stored. It is forwarded and forgotten, so there is no table of what visitors
 *    wrote. The cost is that a failed send loses it, which is why a failure is an error the page
 *    shows (503), never a pretend success: the visitor keeps what they typed and can try again.
 *  - Nothing about the body is logged. Fastify's request log carries the method and URL only, and
 *    the notifier logs at most a status code or an error name, never the address or the text.
 *  - The visitor's address is only ever the email's `reply_to` and appears in its body. Nothing is
 *    ever emailed to the visitor, and the recipient is always the configured inbox.
 *  - Responses are `no-store`.
 */
export function contactRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post('/v1/auth/contact', async (request, reply) => {
    const body = contactMessageRequestSchema.parse(request.body);
    reply.header('cache-control', 'no-store');

    // Honeypot: the page never shows this field, so only a form-stuffing bot fills it in. Answer
    // like a success, send nothing.
    if (body.website !== undefined && body.website.trim() !== '') {
      const decoy: ContactMessageResponse = { ok: true };
      reply.status(200).send(decoy);
      return;
    }

    if (deps.ownerNotifier === undefined) {
      // No mail provider is configured, so there is nowhere to send it. Say so rather than accept a
      // message that would go nowhere.
      throw new AppError('UPSTREAM_UNAVAILABLE', 'Messages cannot be sent right now');
    }

    const outcome = await deps.ownerNotifier.contact({
      name: body.name === undefined || body.name === '' ? undefined : body.name,
      email: body.email,
      message: body.message,
      at: new Date(),
    });

    if (outcome === 'limited') {
      throw new AppError('RATE_LIMITED', 'Too many messages today. Please try again later');
    }
    if (outcome !== 'sent') {
      throw new AppError('UPSTREAM_UNAVAILABLE', 'Messages cannot be sent right now');
    }

    const response: ContactMessageResponse = { ok: true };
    reply.status(200).send(response);
  });
}
