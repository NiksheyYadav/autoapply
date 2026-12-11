import Link from 'next/link';
import { Footer } from '@/components/marketing/Footer';
import { NavBar } from '@/components/marketing/NavBar';

export const metadata = {
  title: 'Terms — Atlas',
  description: 'The plain-language terms for using the Atlas beta and joining its early-access list.',
  alternates: { canonical: '/terms' },
};

const H2 = 'mb-3 text-xl font-medium text-[var(--color-ink)]';

/*
 * A short, plain-language set of terms for a beta. It describes what Atlas does today (see
 * docs/16_launch_checklist.md section 0): assisted apply only, nothing is sent for the user, and
 * matching and drafts come from rules. It is a draft for the owner, and counsel if there is one, to
 * review; it deliberately leaves out governing law and jurisdiction until that decision is made.
 */
export default function TermsPage() {
  return (
    <main className="relative">
      <NavBar />
      <div className="mx-auto max-w-3xl px-6 py-24">
        <p className="mb-3 font-[var(--font-mono)] text-xs uppercase tracking-[0.18em] text-[var(--color-accent)]">
          Last updated December 2026
        </p>
        <h1 className="mb-10 font-[var(--font-display)] text-4xl font-medium text-[var(--color-ink)] md:text-5xl">
          Terms
        </h1>

        <div className="flex flex-col gap-10 text-[var(--color-ink-soft)]">
          <section>
            <p className="leading-relaxed">
              Atlas is an early-stage product, currently in beta. These terms are short on purpose. By joining the
              early-access list or using Atlas you agree to them. If you do not agree, please do not use it.
            </p>
          </section>

          <section>
            <h2 className={H2}>It is a beta</h2>
            <p className="leading-relaxed">
              Atlas is offered as it is. It may be rough, it may change, and we may pause or stop it. We do not promise
              that it will always be available or free of mistakes, or that it will get you a job, an interview or a
              reply.
            </p>
          </section>

          <section>
            <h2 className={H2}>What Atlas does, and what you do</h2>
            <ul className="flex flex-col gap-2 leading-relaxed">
              <li>
                Atlas reads your resume, scores jobs against it and drafts messages. Scores, advice and drafts come from
                fixed rules, not from a person checking them, so read them critically.
              </li>
              <li>
                You apply to jobs yourself, on the employer&apos;s own site, and you mark the application as submitted.
                Atlas does not submit applications for you.
              </li>
              <li>
                Atlas does not send messages in your name. A draft is text you can edit, and you decide whether and
                where to send it.
              </li>
              <li>
                You are responsible for what you submit or send, and for it being true and being yours to share.
              </li>
            </ul>
          </section>

          <section>
            <h2 className={H2}>Your content</h2>
            <p className="leading-relaxed">
              Your resume and profile stay yours. You let us store and process them only to run Atlas for you, as the{' '}
              <Link href="/privacy" className="text-[var(--color-accent)] underline underline-offset-2">
                Privacy Policy
              </Link>{' '}
              describes. Please do not upload anything you do not have the right to share.
            </p>
          </section>

          <section>
            <h2 className={H2}>The early-access list</h2>
            <p className="leading-relaxed">
              Joining the list does not guarantee a place. We invite people in small groups, in the order they joined,
              and we may change how that works as the beta grows. An invitation is a message from us to the address you
              gave. Please use an address that is yours.
            </p>
          </section>

          <section>
            <h2 className={H2}>Using Atlas fairly</h2>
            <p className="leading-relaxed">
              Do not misuse Atlas: no attacking or overloading it, no automated sign-ups, no collecting other
              people&apos;s data from it, and nothing unlawful. We may limit or remove access if that happens.
            </p>
          </section>

          <section>
            <h2 className={H2}>Responsibility</h2>
            <p className="leading-relaxed">
              To the extent the law allows, we are not responsible for losses that come from using a beta, including
              missed opportunities, or from decisions you or an employer make. Nothing here limits rights that the law
              says cannot be limited.
            </p>
          </section>

          <section>
            <h2 className={H2}>Changes and questions</h2>
            <p className="leading-relaxed">
              We will date every change at the top of this page. Questions about these terms: see the contact details in
              the{' '}
              <Link href="/privacy" className="text-[var(--color-accent)] underline underline-offset-2">
                Privacy Policy
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
      <Footer />
    </main>
  );
}
