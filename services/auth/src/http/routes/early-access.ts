import type { FastifyInstance } from 'fastify';
import { earlyAccessSignupRequestSchema, type EarlyAccessStanding } from '@atlas/types';
import { AppError } from '@atlas/utils';
import type { AppDeps } from '../../app.js';
import {
  canonicalReferralCode,
  countSignedUpToday,
  countWaiting,
  findStanding,
  newReferralCode,
  signUpForEarlyAccess,
} from '../../repo/early-access.js';

/**
 * The early-access waitlist: two public routes, no account needed. Everything about them is
 * defensive because anyone on the internet can call them:
 *
 *  - Strict, per-address rate limits (see app.ts) and a strict request schema: unknown keys,
 *    a missing consent, a bad address or an unknown interest are all a plain 400.
 *  - POST answers 200 with the same shape for a new address and an existing one, so the response
 *    does not say whether the address was already on the list. (The returned link is the one for
 *    that address, which is what makes re-submitting safe: it is idempotent. Atlas does not email
 *    the people who sign up, so it cannot verify ownership of an address; once it does, replace this
 *    with "we've emailed your link".)
 *  - A referral code that is malformed or that nobody holds is ignored, not reported.
 *  - Nothing is logged about the request body. Fastify's request log carries the method and URL
 *    only, and these handlers log at most a status or an error name, so the address never reaches a
 *    log line.
 *  - When it is configured, a new sign-up sends the owner one email (see lib/early-access-notify.ts).
 *    That is the only mail this service sends, it goes to the owner's own inbox, and it cannot fail
 *    the request.
 *  - Responses are `no-store`: a position is only true for a moment.
 */
export function earlyAccessRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post('/v1/auth/early-access', async (request, reply) => {
    const body = earlyAccessSignupRequestSchema.parse(request.body);
    reply.header('cache-control', 'no-store');

    // Honeypot: the page never shows this field, so only a form-stuffing bot fills it in. Answer
    // like a success, store nothing.
    if (body.website !== undefined && body.website.trim() !== '') {
      const waiting = await countWaiting(deps.sql);
      const decoy: EarlyAccessStanding = {
        code: newReferralCode(),
        status: 'waiting',
        position: waiting + 1,
        total_waiting: waiting + 1,
        referral_count: 0,
        referral_bonus_days: 0,
      };
      reply.status(200).send(decoy);
      return;
    }

    const { code, created } = await signUpForEarlyAccess(deps.sql, {
      email: body.email,
      interest: body.interest,
      referredByCode: canonicalReferralCode(body.ref),
    });
    const standing = await findStanding(deps.sql, code);
    if (standing === null) {
      // The row was deleted in the instant between the two statements. Treat it like any other
      // transient failure: the client can simply submit again.
      throw new AppError('UPSTREAM_UNAVAILABLE', 'Please try again');
    }

    // Tell the owner, once per new address. Awaited, because a serverless function may be frozen
    // the moment the response is sent; bounded by the notifier's own timeout, and never able to
    // fail the sign-up, which is already saved.
    if (created && deps.earlyAccessNotifier !== undefined) {
      try {
        await deps.earlyAccessNotifier.signup({
          email: body.email,
          interest: body.interest,
          position: standing.position,
          totalWaiting: standing.total_waiting,
          signedUpToday: await countSignedUpToday(deps.sql),
          at: new Date(),
        });
      } catch (error) {
        deps.logger.warn({ reason: error instanceof Error ? error.name : 'unknown' }, 'early-access notice skipped');
      }
    }
    reply.status(200).send(standing);
  });

  app.get<{ Params: { code: string } }>('/v1/auth/early-access/:code', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const code = canonicalReferralCode(request.params.code);
    // A malformed code and an unknown one are the same answer.
    const standing = code === null ? null : await findStanding(deps.sql, code);
    if (standing === null) {
      throw new AppError('NOT_FOUND', 'Not found');
    }
    reply.status(200).send(standing);
  });
}
