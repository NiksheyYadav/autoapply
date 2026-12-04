/**
 * Whether the public site sends visitors to sign up now, or to the early-access list.
 *
 * `NEXT_PUBLIC_EARLY_ACCESS_MODE`:
 *   - unset, empty, or anything else: `open`. Nothing changes: the landing page's buttons go to
 *     /register, exactly as before this feature existed.
 *   - `waitlist`: the landing page's buttons go to /early-access instead.
 *
 * This only changes where those buttons point. It does not gate sign-up: /register still works
 * for anyone who types the address. A real gate (people who were not invited cannot create an
 * account) is a separate, opt-in database setting: packages/db/supabase/invite-gate.sql. Until
 * that is switched on, nothing here may claim the product is invite-only.
 *
 * The variable is inlined into the bundle at build time (it is a NEXT_PUBLIC_ one), so changing
 * it needs a redeploy.
 */
export type EarlyAccessMode = 'open' | 'waitlist';

export function resolveEarlyAccessMode(value: string | undefined): EarlyAccessMode {
  return value?.trim().toLowerCase() === 'waitlist' ? 'waitlist' : 'open';
}

export const EARLY_ACCESS_MODE: EarlyAccessMode = resolveEarlyAccessMode(process.env.NEXT_PUBLIC_EARLY_ACCESS_MODE);

export interface LandingCtas {
  /** Where the landing page's primary buttons go. */
  href: '/register' | '/early-access';
  hero: string;
  heroNote: string;
  nav: string;
  section: string;
}

const OPEN: LandingCtas = {
  href: '/register',
  hero: 'Start your search',
  heroNote: 'No credit card required',
  nav: 'Get started',
  section: 'Create your free account',
};

const WAITLIST: LandingCtas = {
  href: '/early-access',
  hero: 'Get early access',
  heroNote: 'Join the list. No credit card required',
  nav: 'Get early access',
  section: 'Get early access',
};

export function landingCtas(mode: EarlyAccessMode = EARLY_ACCESS_MODE): LandingCtas {
  return mode === 'waitlist' ? WAITLIST : OPEN;
}
