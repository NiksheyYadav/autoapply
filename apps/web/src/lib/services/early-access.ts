import type { EarlyAccessInterest, EarlyAccessStanding } from '@atlas/types';
import { ApiError, apiFetch } from '../api';
import { SERVICE_URLS } from '../config';
import { earlyAccessStandingSchema } from '../early-access-contract';

/**
 * The public early-access routes of the auth service. No account, no token: these are the only
 * auth-service calls that work signed out.
 */

export interface EarlyAccessRequest {
  email: string;
  interest: EarlyAccessInterest;
  /** The checkbox. The form only submits when it is ticked. */
  consent: true;
  ref?: string;
  /** Honeypot: always empty from the real form, filled by bots. */
  website?: string;
}

/** Joins the list, or returns the existing place of an address that is already on it. */
export async function requestEarlyAccess(input: EarlyAccessRequest): Promise<EarlyAccessStanding> {
  const data = await apiFetch<unknown>(SERVICE_URLS.auth, '/v1/auth/early-access', { method: 'POST', body: input });
  return earlyAccessStandingSchema.parse(data);
}

/** A person's current place by their referral code; null when the code is unknown. */
export async function fetchEarlyAccessStanding(code: string): Promise<EarlyAccessStanding | null> {
  try {
    const data = await apiFetch<unknown>(SERVICE_URLS.auth, `/v1/auth/early-access/${encodeURIComponent(code)}`);
    return earlyAccessStandingSchema.parse(data);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
