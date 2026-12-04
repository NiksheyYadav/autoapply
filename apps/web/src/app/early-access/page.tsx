import type { Metadata } from 'next';
import { Suspense } from 'react';
import { EarlyAccessForm } from '@/components/early-access/EarlyAccessForm';

// Public and indexable. The referral links people share carry `?ref=CODE`; every one of them
// points search engines back at the plain URL so they are not indexed as separate pages.
export const metadata: Metadata = {
  title: 'Get early access', // the layout's template adds "| Project Atlas"
  description: 'Atlas is in beta. Join the early-access list and get a place in line.',
  alternates: { canonical: '/early-access' },
  openGraph: { url: '/early-access' },
};

export default function EarlyAccessPage() {
  // The form reads ?ref= on the client, which needs a Suspense boundary so the page can still be prerendered.
  return (
    <Suspense fallback={null}>
      <EarlyAccessForm />
    </Suspense>
  );
}
