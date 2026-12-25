'use client';

import { Logo, cn } from '@atlas/ui';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { DASHBOARD_NAV_ITEMS } from './nav-items';
import { NAV_FOCUS_RING, isNavItemActive } from './nav-state';

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="hidden w-60 shrink-0 border-r border-[var(--color-line)] bg-[var(--color-canvas-raised)] md:block">
      {/* The column runs the full height of the page; its content stays in view while the page scrolls. */}
      <div className="sticky top-0 flex h-screen flex-col overflow-y-auto p-5">
        <Link href="/" aria-label="Atlas home" className={cn('mb-8 self-start rounded-[var(--radius-control)] px-2 py-1', NAV_FOCUS_RING)}>
          <Logo size={26} />
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {DASHBOARD_NAV_ITEMS.map((item) => {
            const active = isNavItemActive(pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex items-center gap-3 rounded-[var(--radius-control)] px-3 py-2.5 text-sm font-medium transition-colors',
                  NAV_FOCUS_RING,
                  active ? 'text-[var(--color-accent)]' : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]',
                )}
              >
                {active ? (
                  <motion.span
                    layoutId="sidebar-active"
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[var(--radius-control)] border border-[var(--color-accent)]/20 bg-[var(--color-accent-soft)]"
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  />
                ) : null}
                <item.icon aria-hidden="true" className="relative z-10 h-4 w-4" strokeWidth={2} />
                <span className="relative z-10">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
