/**
 * Content-Security-Policy for the web app, sent as Report-Only (nothing is blocked; violations
 * show in the browser console). There is no report-uri / report-to: no collection endpoint exists.
 *
 * Pure so it can be unit tested. Kept free of imports so next.config.ts can load it.
 */

export interface CspInput {
  /** NEXT_PUBLIC_SUPABASE_URL */
  supabaseUrl?: string | undefined;
  /** NEXT_PUBLIC_API_BASE_URL */
  apiBaseUrl?: string | undefined;
  /** NEXT_PUBLIC_*_SERVICE_URL values (see src/lib/config.ts) */
  serviceUrls?: ReadonlyArray<string | undefined> | undefined;
  /** In development, Next's tooling needs eval and the services run on localhost ports. */
  isProduction: boolean;
}

/** Local service ports from .env.example (auth .. outreach), used in development only. */
export const DEV_SERVICE_PORTS = [4001, 4002, 4003, 4004, 4005, 4006, 4007] as const;

/** The http(s) origin of a URL, or undefined for unset, invalid or non-http(s) values. */
export function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/** `https://x` -> `wss://x`, `http://x` -> `ws://x`. */
function websocketOrigin(origin: string): string {
  return origin.replace(/^http/, 'ws');
}

export function buildCspReportOnly(input: CspInput): string {
  const connect = new Set<string>(["'self'"]);

  const supabase = originOf(input.supabaseUrl);
  if (supabase) {
    connect.add(supabase);
    connect.add(websocketOrigin(supabase));
  }

  for (const value of [input.apiBaseUrl, ...(input.serviceUrls ?? [])]) {
    const origin = originOf(value);
    if (origin) connect.add(origin);
  }

  if (!input.isProduction) {
    for (const port of DEV_SERVICE_PORTS) connect.add(`http://localhost:${port}`);
  }

  // 'unsafe-inline' for scripts: Next's inline bootstrap scripts need it until a per-request nonce
  // is added (a separate piece of work, out of scope here). Without a nonce, script-src offers
  // little protection, which is why this policy is report-only for now.
  const scriptSrc = ["'self'", "'unsafe-inline'", ...(input.isProduction ? [] : ["'unsafe-eval'"])];

  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    ['script-src', scriptSrc],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:']],
    // next/font self-hosts the Google fonts.
    ['font-src', ["'self'"]],
    ['connect-src', [...connect]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', ["'none'"]],
  ];

  return directives.map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
}
