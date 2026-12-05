import type { Metadata } from 'next';
import { ContactForm } from '@/components/contact/ContactForm';
import { Footer } from '@/components/marketing/Footer';
import { NavBar } from '@/components/marketing/NavBar';
import { CONTACT_COPY } from '@/lib/contact';

// Public and indexable. The form is a client component; the page around it is static.
export const metadata: Metadata = {
  title: 'Contact', // the layout's template adds "| Project Atlas"
  description: 'Write to the Atlas team: a question, feedback, or a request about your data.',
  alternates: { canonical: '/contact' },
  openGraph: { url: '/contact' },
};

export default function ContactPage() {
  return (
    <main className="relative">
      <NavBar />
      <div className="mx-auto max-w-xl px-6 py-24">
        <p className="mb-3 font-[var(--font-mono)] text-xs uppercase tracking-[0.18em] text-[var(--color-accent)]">
          Beta · contact
        </p>
        <h1 className="mb-4 font-[var(--font-display)] text-4xl font-medium text-[var(--color-ink)] md:text-5xl">
          {CONTACT_COPY.title}
        </h1>
        <p className="mb-10 leading-relaxed text-[var(--color-ink-soft)]">{CONTACT_COPY.subtitle}</p>
        <ContactForm />
      </div>
      <Footer />
    </main>
  );
}
