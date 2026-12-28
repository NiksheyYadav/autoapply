'use client';

import { Button, Card, CardDescription, CardTitle } from '@atlas/ui';
import { errorReference } from '@/components/dashboard/error-model';
import Link from 'next/link';
import * as React from 'react';

/**
 * Error boundary for any dashboard page. Sits inside the dashboard layout, so
 * the sidebar and topbar stay put and only the page content is replaced.
 */
export default function DashboardError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const alertRef = React.useRef<HTMLDivElement>(null);
  const reference = errorReference(error);

  React.useEffect(() => {
    console.error(error);
  }, [error]);

  // Move focus to the message so keyboard and screen reader users land on it instead of a page that vanished.
  React.useEffect(() => {
    alertRef.current?.focus();
  }, []);

  return (
    <div ref={alertRef} tabIndex={-1} role="alert" className="mx-auto mt-6 max-w-lg focus:outline-none">
      <Card>
        <CardTitle>Something went wrong</CardTitle>
        <CardDescription className="mt-1">
          This page hit an unexpected problem. It&apos;s usually temporary — try again, or head back to your overview.
        </CardDescription>
        {reference ? <p className="mt-3 text-xs text-[var(--color-ink-soft)]">Reference: {reference}</p> : null}
        <div className="mt-5 flex items-center gap-3">
          <Button onClick={() => retry()}>Try again</Button>
          <Button asChild variant="secondary">
            <Link href="/dashboard">Back to overview</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
