'use client';

import { useSession } from '@/lib/auth-context';
import { Button } from '@atlas/ui';
import { LogOut } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { MobileNav } from './MobileNav';
import { DASHBOARD_NAV_ITEMS } from './nav-items';
import { currentSection, initialsOf } from './nav-state';

export function Topbar() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, logout } = useSession();

  async function handleLogout() {
    await logout();
    router.push('/');
  }

  const section = currentSection(pathname, DASHBOARD_NAV_ITEMS);
  const name = user?.full_name?.trim() ?? '';
  const email = user?.email ?? '';
  const displayName = name || email;
  const initials = initialsOf(displayName) || '?';

  return (
    // Solid background on purpose: a backdrop-filter (or transform) here would become the containing
    // block of the mobile drawer's fixed panel and shrink it to the height of this bar.
    <header className="sticky top-0 z-30 border-b border-[var(--color-line)] bg-[var(--color-canvas)]">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 md:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <MobileNav />
          {/* A label, not a heading: each page owns the one h1. */}
          <p className="truncate font-[var(--font-display)] text-lg font-medium text-[var(--color-ink)]">{section}</p>
        </div>
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--color-accent)]/25 bg-[var(--color-accent-soft)] text-xs font-semibold text-[var(--color-accent)]"
            >
              {initials}
            </span>
            {displayName ? <span className="sr-only sm:hidden">Signed in as {displayName}</span> : null}
            <div className="hidden min-w-0 max-w-56 sm:block">
              <p className="truncate text-sm font-medium text-[var(--color-ink)]">{displayName || '—'}</p>
              {name && email ? <p className="truncate text-xs text-[var(--color-ink-soft)]">{email}</p> : null}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void handleLogout()}>
            <LogOut aria-hidden="true" className="h-4 w-4" />
            <span className="sr-only sm:not-sr-only">Sign out</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
