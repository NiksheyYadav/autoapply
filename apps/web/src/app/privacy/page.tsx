import Link from 'next/link';
import { Footer } from '@/components/marketing/Footer';
import { NavBar } from '@/components/marketing/NavBar';

export const metadata = {
  title: 'Privacy Policy — Atlas',
  description: 'What Atlas collects, why, and how to request it be deleted.',
};

export default function PrivacyPage() {
  return (
    <main className="relative">
      <NavBar />
      <div className="mx-auto max-w-3xl px-6 py-24">
        <p className="mb-3 font-[var(--font-mono)] text-xs uppercase tracking-[0.18em] text-[var(--color-accent)]">
          Last updated December 2026
        </p>
        <h1 className="mb-10 font-[var(--font-display)] text-4xl font-medium text-[var(--color-ink)] md:text-5xl">
          Privacy Policy
        </h1>

        <div className="flex flex-col gap-10 text-[var(--color-ink-soft)]">
          <section>
            <p className="leading-relaxed">
              Atlas is an early-stage product, currently in beta. This policy describes what we collect today and why —
              it will be revised as the product grows, and we&apos;ll date every change at the top of this page.
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-xl font-medium text-[var(--color-ink)]">What we collect</h2>
            <ul className="flex flex-col gap-2 leading-relaxed">
              <li>
                <strong className="text-[var(--color-ink)]">Account information</strong> — your name and email address,
                either entered directly or provided by Google, Microsoft, or GitHub when you sign in with one of those.
              </li>
              <li>
                <strong className="text-[var(--color-ink)]">Resume and profile data</strong> — resumes you upload, and the
                skills, experience, and contact details Atlas parses out of them to power job matching.
              </li>
              <li>
                <strong className="text-[var(--color-ink)]">Job search activity</strong> — jobs you view or apply to,
                applications you submit through Atlas, and referral contacts Atlas surfaces for you.
              </li>
              <li>
                <strong className="text-[var(--color-ink)]">Basic usage data</strong> — which features you use, so we can
                tell what&apos;s working and what to fix next.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="mb-3 text-xl font-medium text-[var(--color-ink)]">The early-access list</h2>
            <p className="leading-relaxed">
              If you join the early-access list, we store your email address, the answer you give about who you are
              (for example a student or someone looking for a job), the time you agreed, and whether you have been
              invited. We use it only to run the list: to email you when a spot opens and to tell you about Atlas. We
              do not sell it or share it. Each time someone joins, we also get a notification email in our own inbox
              with that person&apos;s email address and answer; it goes to us only, and nothing is emailed to you
              through it. Anyone who has your sign-up code can see your place in line, never your
              address. We keep your entry only as long as we need it to run the list, and we delete it when you ask us
              to: write to the address below from the one you signed up with. Like any website, our host keeps ordinary
              technical request logs.
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-xl font-medium text-[var(--color-ink)]">Messages you send us</h2>
            <p className="leading-relaxed">
              If you write to us through the contact form, your message, your email address, and the name you give (if
              any) are forwarded to our own inbox, and we use them only to reply to you. They go through our email
              provider (named below) and are not saved on the Atlas site itself, so they exist in our inbox and in the
              provider&apos;s sending records. We keep a message only as long as we need it to answer you, and we
              delete it when you ask us to. Nothing is emailed to you through the form; our reply is an ordinary email
              from us.
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-xl font-medium text-[var(--color-ink)]">What we don&apos;t do</h2>
            <p className="leading-relaxed">
              We don&apos;t sell your data. We don&apos;t share your resume or job-search activity with employers or
              third parties except the specific job boards and referral contacts you choose to act on through the
              product.
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-xl font-medium text-[var(--color-ink)]">Who processes it</h2>
            <p className="leading-relaxed">
              Authentication and our database run on{' '}
              <a
                href="https://supabase.com/privacy"
                className="text-[var(--color-accent)] underline underline-offset-2"
                target="_blank"
                rel="noreferrer"
              >
                Supabase
              </a>
              . If you sign in with Google, Microsoft, or GitHub, those providers process your sign-in per their own
              privacy policies. The notification emails about new early-access sign-ups, and the messages you send
              through the contact form, are sent through{' '}
              <a
                href="https://resend.com/legal/privacy-policy"
                className="text-[var(--color-accent)] underline underline-offset-2"
                target="_blank"
                rel="noreferrer"
              >
                Resend
              </a>
              . The site itself is hosted on{' '}
              <a
                href="https://vercel.com/legal/privacy-policy"
                className="text-[var(--color-accent)] underline underline-offset-2"
                target="_blank"
                rel="noreferrer"
              >
                Vercel
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-xl font-medium text-[var(--color-ink)]">Your data, your call</h2>
            <p className="leading-relaxed">
              If you have an account, Settings in the dashboard lets you download a copy of your data or delete your
              account and the data tied to it yourself. For anything else, such as a single resume, your early-access
              entry, or a message you sent us, contact us at the address below and we&apos;ll remove it by hand.
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-xl font-medium text-[var(--color-ink)]">Contact</h2>
            <p className="leading-relaxed">
              Questions about this policy or your data:{' '}
              <a href="mailto:relativity1905e@gmail.com" className="text-[var(--color-accent)] underline underline-offset-2">
                relativity1905e@gmail.com
              </a>
              , or use the{' '}
              <Link href="/contact" className="text-[var(--color-accent)] underline underline-offset-2">
                contact form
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
