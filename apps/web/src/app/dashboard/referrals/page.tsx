'use client';

import { useSession } from '@/lib/auth-context';
import { listReferrals } from '@/lib/services/referrals';
import { useResource } from '@/lib/use-resource';
import { ResourceError } from '@/components/dashboard/ResourceError';
import { formatCountLabel } from '@/components/dashboard/overview-model';
import { contactLine, relevanceLabel } from '@/components/dashboard/referral-card-model';
import { SkeletonGroup } from '@/components/dashboard/SkeletonGroup';
import { Badge, Card, CardDescription, CardTitle, Skeleton, fadeUp, staggerContainer } from '@atlas/ui';
import { motion } from 'framer-motion';

export default function ReferralsPage() {
  const { accessToken } = useSession();
  const referrals = useResource(() => listReferrals(accessToken!), [accessToken]);

  return (
    <div>
      <h1 className="font-[var(--font-display)] text-3xl font-medium text-[var(--color-ink)]">Referrals</h1>
      <p className="mt-1 text-[var(--color-ink-soft)]">People at companies you&apos;ve already applied to.</p>
      {!referrals.loading && !referrals.error && referrals.data && referrals.data.items.length > 0 ? (
        <p role="status" aria-live="polite" className="mt-2 text-sm tabular-nums text-[var(--color-ink-soft)]">
          {formatCountLabel(referrals.data.items.length, false, 'lead', 'leads')}
        </p>
      ) : null}

      {referrals.loading ? (
        <SkeletonGroup label="Loading referral leads…" className="mt-6 grid gap-4 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </SkeletonGroup>
      ) : referrals.error ? (
        <ResourceError what="your referral leads" onRetry={referrals.reload} />
      ) : referrals.data?.items.length === 0 ? (
        <Card className="mt-6">
          <CardTitle>No referral leads yet</CardTitle>
          <CardDescription className="mt-1">
            Referral contacts are rolling out. When there&apos;s a contact on file at a company you&apos;ve applied to, they&apos;ll appear here.
          </CardDescription>
        </Card>
      ) : (
        <motion.ul role="list" initial="hidden" animate="visible" variants={staggerContainer} className="mt-6 grid gap-4 sm:grid-cols-2">
          {referrals.data?.items.map((candidate) => (
            <motion.li key={candidate.contact.contact_id} variants={fadeUp}>
              <Card>
                <CardTitle>{candidate.contact.full_name ?? 'Unnamed contact'}</CardTitle>
                <CardDescription className="mt-1">
                  {contactLine(candidate.contact, candidate.company)}
                </CardDescription>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge variant="accent">{relevanceLabel(candidate.contact.relevance_score)}</Badge>
                  {candidate.contact.email ? (
                    <Badge variant="neutral" className="break-all">
                      {candidate.contact.email}
                    </Badge>
                  ) : null}
                </div>
              </Card>
            </motion.li>
          ))}
        </motion.ul>
      )}
    </div>
  );
}
