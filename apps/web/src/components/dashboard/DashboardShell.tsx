'use client';

import { useSession } from '@/lib/auth-context';
import { Sidebar } from '@/components/dashboard/Sidebar';
import { Topbar } from '@/components/dashboard/Topbar';
import { Button, Skeleton } from '@atlas/ui';
import { MotionConfig } from 'framer-motion';
import { useRouter } from 'next/navigation';
import * as React from 'react';

/** Shared by the sidebar column and the content column so the placeholder and the real shell line up. */
const MAIN_WIDTH = 'mx-auto w-full max-w-6xl';

/**
 * Stands in for the whole shell (sidebar, topbar, first screen of content)
 * while the session loads or the redirect to sign-in is under way, so the page
 * does not flash from bare text to a full layout.
 */
function ShellPlaceholder({ label, busy }: { label: string; busy: boolean }) {
  return (
    <div aria-busy={busy} className="flex min-h-screen">
      <div aria-hidden="true" className="hidden w-60 shrink-0 flex-col gap-3 border-r border-[var(--color-line)] bg-[var(--color-canvas-raised)] p-5 md:flex">
        <Skeleton className="mb-5 h-7 w-24" />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div aria-hidden="true" className="flex h-16 items-center justify-between border-b border-[var(--color-line)] px-4 md:px-8">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-9 w-32" />
        </div>
        <div className={`${MAIN_WIDTH} flex-1 p-4 md:p-8`}>
          <p role="status" className="text-sm text-[var(--color-ink-soft)]">
            {label}
          </p>
          <div aria-hidden="true" className="mt-6">
            <Skeleton className="h-8 w-56 max-w-full" />
            <Skeleton className="mt-3 h-4 w-72 max-w-full" />
            <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-32 w-full" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { status, retry, logout } = useSession();

  React.useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [status, router]);

  if (status === 'unavailable') {
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="font-[var(--font-display)] text-2xl font-medium text-[var(--color-ink)]">We can&apos;t reach Atlas right now</h1>
        <p className="max-w-sm text-sm text-[var(--color-ink-soft)]">
          You&apos;re still signed in. This is usually temporary — give it a moment and try again.
        </p>
        <div className="flex items-center gap-3">
          <Button onClick={() => void retry()}>Try again</Button>
          <Button
            variant="ghost"
            onClick={() => {
              void logout().then(() => router.push('/'));
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return (
      <ShellPlaceholder
        busy={status === 'loading'}
        label={status === 'loading' ? 'Loading your dashboard…' : 'Redirecting to sign in…'}
      />
    );
  }

  return (
    // "user" switches off transform and layout animation for people who ask their system for reduced motion.
    <MotionConfig reducedMotion="user">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-[var(--color-accent)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--color-accent-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--color-ink)]"
      >
        Skip to main content
      </a>
      <div className="flex min-h-screen">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar />
          <main id="main-content" tabIndex={-1} className={`${MAIN_WIDTH} flex-1 p-4 outline-none md:p-8`}>
            {children}
          </main>
        </div>
      </div>
    </MotionConfig>
  );
}
