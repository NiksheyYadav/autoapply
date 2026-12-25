'use client';

import { Logo, cn } from '@atlas/ui';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as React from 'react';
import { focusTargetAfterClose, scrollLockPatch, type DrawerCloseReason } from './drawer-model';
import { DASHBOARD_NAV_ITEMS } from './nav-items';
import { NAV_FOCUS_RING, isNavItemActive } from './nav-state';

const FOCUSABLE = 'a[href], button:not([disabled])';

/** The Sidebar's mobile counterpart — Sidebar is `hidden` below md, so this
 * hamburger + slide-in drawer is the only nav a phone-width user gets.
 *
 * Keyboard behaviour: opening moves focus into the drawer, Tab and Shift+Tab
 * stay inside it, Escape (or closing with the button or the backdrop) puts focus
 * back on the hamburger, and following a link moves focus to the main content
 * of the new page. While the drawer is open the page behind it does not scroll
 * (the body's inline overflow and padding are restored on close and unmount). */
export function MobileNav() {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();
  const panelId = React.useId();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const wasOpen = React.useRef(false);
  // Why the drawer is closing, set by each close handler just before it calls setOpen(false).
  const closeReason = React.useRef<DrawerCloseReason>('close-button');

  const close = React.useCallback((reason: DrawerCloseReason) => {
    closeReason.current = reason;
    setOpen(false);
  }, []);

  // Following a link in the drawer changes the path: close it.
  const lastPath = React.useRef(pathname);
  React.useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    close('navigation');
  }, [pathname, close]);

  // The wrapper is `md:hidden` (768px). If the viewport widens past it while the drawer is open (resize, rotating a
  // tablet), close the drawer so the scroll lock below is released.
  React.useEffect(() => {
    if (!open) return;
    const query = window.matchMedia('(min-width: 768px)');
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) close('viewport-widened');
    };
    if (query.matches) close('viewport-widened');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [open, close]);

  // Lock page scroll while the drawer is open; the cleanup puts the body's inline styles back exactly.
  React.useEffect(() => {
    if (!open) return;
    const { style } = document.body;
    const patch = scrollLockPatch(
      true,
      { overflow: style.overflow, paddingRight: style.paddingRight },
      window.innerWidth - document.documentElement.clientWidth,
    );
    style.overflow = patch.apply.overflow;
    style.paddingRight = patch.apply.paddingRight;
    return () => {
      style.overflow = patch.restore.overflow;
      style.paddingRight = patch.restore.paddingRight;
    };
  }, [open]);

  // Focus goes into the drawer when it opens and back to the hamburger when it closes.
  React.useEffect(() => {
    if (open) {
      wasOpen.current = true;
      closeRef.current?.focus();
    } else if (wasOpen.current) {
      wasOpen.current = false;
      const target = focusTargetAfterClose(closeReason.current);
      closeReason.current = 'close-button';
      const main = target === 'main' ? document.getElementById('main-content') : null;
      (main ?? triggerRef.current)?.focus();
    }
  }, [open]);

  // While the drawer is open: Escape closes it, and Tab stays inside it. This listens on the document, not on
  // the panel, so it still works after a mouse click on empty panel space leaves focus on <body>.
  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        close('escape');
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (panel === null) return;
      // The wrapper is `md:hidden`, so a drawer left open while the viewport widens (resize, rotating a phone)
      // is display:none while `open` stays true. Its controls cannot take focus then, so trapping would swallow
      // every Tab on the page. getClientRects is empty for a hidden panel; offsetParent would not do, because
      // the panel is position:fixed and its offsetParent is always null.
      if (panel.getClientRects().length === 0) return;
      const controls = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (first === undefined || last === undefined) return;
      const active = document.activeElement;
      if (active === null || !panel.contains(active)) {
        // Focus is outside the drawer (for example on <body>): pull it back in.
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  return (
    <div className="md:hidden">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-control)] text-[var(--color-ink-soft)] transition-colors hover:bg-white/5 hover:text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-canvas)]"
      >
        <Menu aria-hidden="true" className="h-5 w-5" />
      </button>

      <AnimatePresence>
        {open ? (
          <React.Fragment>
            <motion.div
              key="backdrop"
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => close('backdrop')}
              className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
            />
            <motion.div
              key="panel"
              id={panelId}
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 34 }}
              className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-[var(--color-line)] bg-[var(--color-canvas-raised)] p-5"
            >
              <div className="mb-8 flex items-center justify-between px-2">
                <Logo size={26} />
                <button
                  ref={closeRef}
                  type="button"
                  onClick={() => close('close-button')}
                  aria-label="Close navigation"
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-[var(--radius-control)] text-[var(--color-ink-soft)] transition-colors hover:bg-white/5 hover:text-[var(--color-ink)]',
                    NAV_FOCUS_RING,
                  )}
                >
                  <X aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>
              <nav aria-label="Main">
                <ul className="flex flex-col gap-1">
                  {DASHBOARD_NAV_ITEMS.map((item) => {
                    const active = isNavItemActive(pathname, item);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'flex items-center gap-3 rounded-[var(--radius-control)] px-3 py-3 text-sm font-medium transition-colors',
                            NAV_FOCUS_RING,
                            active
                              ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                              : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]',
                          )}
                        >
                          <item.icon aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>
            </motion.div>
          </React.Fragment>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
