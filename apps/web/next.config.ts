import type { NextConfig } from 'next';
import { buildCspReportOnly } from './src/lib/csp';

// Report-only: the browser logs violations to its console, nothing is blocked and nothing is
// collected. Evaluated when the config loads (build/start), from the same env the app reads.
const cspReportOnly = buildCspReportOnly({
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  apiBaseUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
  serviceUrls: [
    process.env.NEXT_PUBLIC_AUTH_SERVICE_URL,
    process.env.NEXT_PUBLIC_PROFILE_SERVICE_URL,
    process.env.NEXT_PUBLIC_JOBS_SERVICE_URL,
    process.env.NEXT_PUBLIC_MATCHING_SERVICE_URL,
    process.env.NEXT_PUBLIC_APPLICATIONS_SERVICE_URL,
    process.env.NEXT_PUBLIC_REFERRALS_SERVICE_URL,
    process.env.NEXT_PUBLIC_OUTREACH_SERVICE_URL,
  ],
  isProduction: process.env.NODE_ENV === 'production',
});

const nextConfig: NextConfig = {
  transpilePackages: ['@atlas/ui', '@atlas/types'],
  reactStrictMode: true,
  // No need to tell every visitor which framework answered.
  poweredByHeader: false,
  async headers() {
    return [
      {
        // Never let the app be framed (the dashboard holds resumes and an account-deletion button, a
        // clickjacking target), stop browsers guessing content types, and keep full addresses (job
        // and application ids) from leaving for other sites. Powerful browser features the app has
        // no use for are switched off. Pages only: the fingerprinted bundles under /_next/static keep
        // Next's own long-lived cache headers.
        source: '/((?!_next/static|_next/image|favicon.ico).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Content-Security-Policy-Report-Only', value: cspReportOnly },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
