import { Logo } from '@atlas/ui';
import Link from 'next/link';

export function Footer() {
  return (
    <footer className="border-t border-[var(--color-line)] px-6 py-10 md:pb-28">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-sm text-[var(--color-ink-faint)] md:flex-row">
        <Logo size={20} />
        <span>Built incrementally, one honest workflow at a time.</span>
        <span className="flex gap-5">
          <Link href="/privacy" className="transition-colors hover:text-[var(--color-ink)]">
            Privacy Policy
          </Link>
          <Link href="/terms" className="transition-colors hover:text-[var(--color-ink)]">
            Terms
          </Link>
          <Link href="/contact" className="transition-colors hover:text-[var(--color-ink)]">
            Contact
          </Link>
        </span>
      </div>
    </footer>
  );
}
