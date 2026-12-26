'use client';

import { toApplicationDisplay, type ApplicationItem } from '@/components/applications/view-model';
import { SkeletonGroup } from '@/components/dashboard/SkeletonGroup';
import { firstName } from '@/components/dashboard/nav-state';
import {
  deriveNextStep,
  formatCount,
  formatCountLabel,
  hasMorePages,
  isNextStepPending,
  latestAtsScore,
  pipelineSummary,
  type NextStep,
} from '@/components/dashboard/overview-model';
import { pickTopMatches, toTopMatchCard, topMatchesSummary } from '@/components/dashboard/top-matches-model';
import { useSession } from '@/lib/auth-context';
import { getRecommendations } from '@/lib/services/jobs';
import { listApplications } from '@/lib/services/applications';
import { listReferrals } from '@/lib/services/referrals';
import { listResumes } from '@/lib/services/profile';
import { statusLabel, statusVariant } from '@/lib/status-badge';
import { useResource } from '@/lib/use-resource';
import { Badge, Button, Card, CardDescription, CardTitle, ProgressRing, Skeleton, fadeUp, staggerContainer } from '@atlas/ui';
import { motion } from 'framer-motion';
import { ArrowRight, FileText, RefreshCw, SendHorizontal, Search, Users } from 'lucide-react';
import Link from 'next/link';

const SECTION_HEADING = 'font-[var(--font-display)] text-xl font-medium text-[var(--color-ink)]';
const TEXT_LINK =
  'rounded text-sm font-medium text-[var(--color-accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

/** How many applications the home page previews; the Applications page has the full list. */
const RECENT_APPLICATIONS = 3;

function StatCard({
  href,
  icon: Icon,
  title,
  loading,
  error,
  value,
  valueNote,
  hint,
}: {
  href: string;
  icon: typeof FileText;
  title: string;
  loading: boolean;
  error: string | null;
  value: string;
  /** Spoken in place of a placeholder value such as an em dash. */
  valueNote?: string;
  hint: string;
}) {
  return (
    <motion.li variants={fadeUp}>
      <Card interactive className="relative h-full p-4 sm:p-5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
        <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-full bg-[var(--color-accent-soft)]">
          <Icon aria-hidden="true" className="h-4 w-4 text-[var(--color-accent)]" />
        </div>
        <p className="text-sm font-medium text-[var(--color-ink-soft)]">
          {/* The overlay makes the whole card the link target while the title stays the accessible name. */}
          <Link href={href} className="after:absolute after:inset-0 after:rounded-[var(--radius-card)] focus-visible:outline-none">
            {title}
          </Link>
        </p>
        {loading ? (
          <SkeletonGroup label={`Loading ${title}…`} className="mt-2">
            <Skeleton className="h-9 w-16" />
          </SkeletonGroup>
        ) : error ? (
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">Unavailable</p>
        ) : (
          <p className="mt-1 font-[var(--font-display)] text-3xl font-medium text-[var(--color-ink)]">
            {valueNote ? (
              <>
                <span aria-hidden="true">{value}</span>
                <span className="sr-only">{valueNote}</span>
              </>
            ) : (
              value
            )}
          </p>
        )}
        <CardDescription className="mt-1">{hint}</CardDescription>
      </Card>
    </motion.li>
  );
}

function NextStepCard({ step }: { step: NextStep }) {
  return (
    <motion.section
      initial="hidden"
      animate="visible"
      variants={fadeUp}
      aria-labelledby="next-step-heading"
      className="rounded-[var(--radius-card)] border border-[var(--color-accent)]/30 bg-[var(--color-accent-soft)] p-5 md:p-6"
    >
      <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-accent)]">Next step</p>
      <h2 id="next-step-heading" className={`mt-1 ${SECTION_HEADING}`}>
        {step.title}
      </h2>
      <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-soft)]">{step.body}</p>
      {step.href && step.cta ? (
        <Button asChild className="mt-4">
          <Link href={step.href}>
            {step.cta}
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </Button>
      ) : null}
    </motion.section>
  );
}

/**
 * Holds the next-step card's place so the stat cards below do not jump when it
 * appears: a hidden box with the card's minimum height while the decision is
 * pending, nothing once it is settled with no card.
 */
function NextStepSlot({ step, pending }: { step: NextStep | null; pending: boolean }) {
  if (step) return <NextStepCard step={step} />;
  if (pending) return <div aria-hidden="true" className="min-h-[11rem] sm:min-h-[10rem]" />;
  return null;
}

/** A compact row for the home page: the job, the employer, and where the application stands. */
function RecentApplication({ application }: { application: ApplicationItem }) {
  const display = toApplicationDisplay(application);
  const employerLine = [display.company, display.location].filter((part): part is string => Boolean(part)).join(' · ');

  return (
    <li>
      <Card className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-[var(--color-ink)]">
            {display.jobHref ? (
              <Link
                href={display.jobHref}
                className="rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
              >
                {display.title}
              </Link>
            ) : (
              display.title
            )}
          </p>
          {employerLine ? <p className="mt-0.5 break-words text-sm text-[var(--color-ink-soft)]">{employerLine}</p> : null}
          <p className="mt-0.5 text-xs text-[var(--color-ink-soft)]">Started {display.createdLabel}</p>
        </div>
        <Badge variant={statusVariant(application.status)} className="self-start sm:self-auto">
          {statusLabel(application.status)}
        </Badge>
      </Card>
    </li>
  );
}

export default function DashboardOverviewPage() {
  const { user, accessToken } = useSession();

  const resumes = useResource(() => listResumes(accessToken!), [accessToken]);
  const jobs = useResource(() => getRecommendations(user!.user_id, accessToken!), [accessToken, user?.user_id]);
  const applications = useResource(() => listApplications(accessToken!), [accessToken]);
  const referrals = useResource(() => listReferrals(accessToken!), [accessToken]);

  const failed = [resumes, jobs, applications, referrals].filter((resource) => resource.error);
  const nextStep = deriveNextStep({ resumes, jobs, applications });
  const nextStepPending = isNextStepPending({ resumes, jobs, applications });
  const name = firstName(user?.full_name);

  const resumeCount = resumes.data?.items.length ?? 0;
  const resumesHaveMore = hasMorePages(resumes.data);
  const atsScore = latestAtsScore(resumes.data);
  const jobCount = jobs.data?.items.length ?? 0;
  const applicationItems = applications.data?.items ?? [];
  const applicationsHaveMore = hasMorePages(applications.data);
  const pipeline = pipelineSummary(applicationItems);
  const jobsHaveMore = hasMorePages(jobs.data);
  const topMatches = pickTopMatches(jobs.data?.items ?? []).map(toTopMatchCard);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="font-[var(--font-display)] text-3xl font-medium text-[var(--color-ink)]">
          {name ? `Welcome back, ${name}` : 'Welcome back'}
        </h1>
        <p className="mt-1 text-[var(--color-ink-soft)]">
          Where you stand across your resume, job matches, applications and referrals.
        </p>
      </div>

      {failed.length > 0 ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--color-serious)]/25 bg-[var(--color-serious-soft)] px-4 py-3 text-sm text-[var(--color-serious)]"
        >
          <span>Some of these figures couldn&apos;t be loaded. This is usually temporary.</span>
          <Button variant="secondary" size="sm" onClick={() => failed.forEach((resource) => resource.reload())}>
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Try again
          </Button>
        </div>
      ) : null}

      <NextStepSlot step={nextStep} pending={nextStepPending} />

      <section aria-labelledby="at-a-glance-heading">
        <h2 id="at-a-glance-heading" className="sr-only">
          At a glance
        </h2>
        <motion.ul
          role="list"
          initial="hidden"
          animate="visible"
          variants={staggerContainer}
          className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
        >
          <StatCard
            href="/dashboard/resume"
            icon={FileText}
            title="Latest ATS score"
            loading={resumes.loading}
            error={resumes.error}
            value={atsScore !== null ? String(atsScore) : '—'}
            valueNote={atsScore === null ? (resumeCount === 0 ? 'No resume yet' : 'Not scored yet') : undefined}
            hint={
              // After a failed refetch the hook still holds the old list, so an error falls back to the neutral hint.
              resumes.data && !resumes.error
                ? resumeCount === 0
                  ? 'Upload a resume to start'
                  : `${formatCountLabel(resumeCount, resumesHaveMore, 'resume', 'resumes')} on file`
                : 'From your newest resume'
            }
          />
          <StatCard
            href="/dashboard/jobs"
            icon={Search}
            title="Job matches"
            loading={jobs.loading}
            error={jobs.error}
            value={formatCount(jobCount, hasMorePages(jobs.data))}
            hint="Scored against your resume"
          />
          <StatCard
            href="/dashboard/applications"
            icon={SendHorizontal}
            title="Applications"
            loading={applications.loading}
            error={applications.error}
            value={formatCount(applicationItems.length, applicationsHaveMore)}
            hint="Across every stage"
          />
          <StatCard
            href="/dashboard/referrals"
            icon={Users}
            title="Referral leads"
            loading={referrals.loading}
            error={referrals.error}
            value={formatCount(referrals.data?.items.length ?? 0, false)}
            hint="Contacts on file"
          />
        </motion.ul>
      </section>

      <section aria-labelledby="top-matches-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="top-matches-heading" className={SECTION_HEADING}>
            Top matches
          </h2>
          {!jobs.error && topMatches.length > 0 ? (
            <Link href="/dashboard/jobs" className={TEXT_LINK}>
              View all matches
              <span className="sr-only"> ({topMatchesSummary(jobCount, jobsHaveMore)})</span>
            </Link>
          ) : null}
        </div>

        {jobs.loading ? (
          <SkeletonGroup label="Loading top matches…" className="mt-3 grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </SkeletonGroup>
        ) : jobs.error ? (
          <Card className="mt-3">
            <CardDescription>We couldn&apos;t load your job matches.</CardDescription>
          </Card>
        ) : topMatches.length === 0 ? (
          <Card className="mt-3">
            <CardTitle>No job matches yet</CardTitle>
            <CardDescription className="mt-1">Matches are scored against your resume once jobs are available.</CardDescription>
            <Button asChild variant="secondary" className="mt-5">
              <Link href="/dashboard/jobs">Browse job matches</Link>
            </Button>
          </Card>
        ) : (
          <>
            <p className="mt-1 text-xs tabular-nums text-[var(--color-ink-soft)]">
              {topMatchesSummary(jobCount, jobsHaveMore)}. Scored against your resume.
            </p>
            <ul role="list" className="mt-3 grid gap-3 sm:grid-cols-3">
              {topMatches.map((match) => (
                <li key={match.jobId}>
                  <Card interactive className="relative flex h-full gap-3 p-4 focus-within:border-[var(--color-accent)]/60">
                    <div role="img" aria-label={match.percentLabel} className="shrink-0">
                      {match.percent !== null ? (
                        <ProgressRing value={match.percent} size={48} strokeWidth={5} />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-full border-[5px] border-[var(--color-line)] text-sm text-[var(--color-ink-soft)]">
                          —
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium text-[var(--color-ink)]">
                        {/* The overlay makes the whole card the link target while the title stays the accessible name. */}
                        <Link
                          href={match.href}
                          className="after:absolute after:inset-0 after:rounded-[var(--radius-card)] focus-visible:outline-none"
                        >
                          {match.title}
                        </Link>
                      </p>
                      {match.employer ? (
                        <p className="mt-0.5 break-words text-sm text-[var(--color-ink-soft)]">{match.employer}</p>
                      ) : null}
                      <p className="mt-0.5 break-words text-xs text-[var(--color-ink-soft)]">{match.metaLine}</p>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* After a failed refetch the hook still holds the old data, so an error must hide the strip rather than show stale counts. */}
      {applications.loading || (!applications.error && pipeline.length > 0) ? (
        <section aria-labelledby="pipeline-heading">
          <h2 id="pipeline-heading" className={SECTION_HEADING}>
            Application pipeline
          </h2>
          <Card className="mt-3 p-5">
            {applications.loading ? (
              <SkeletonGroup label="Loading your application pipeline…" className="flex flex-wrap gap-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-7 w-28 rounded-full" />
                ))}
              </SkeletonGroup>
            ) : (
              <>
                <ul role="list" className="flex flex-wrap gap-2">
                  {pipeline.map((entry) => (
                    <li key={entry.status}>
                      <Badge variant={statusVariant(entry.status)}>
                        {entry.label}
                        <span className="sr-only">:</span>
                        <span className="tabular-nums">{formatCount(entry.count, applicationsHaveMore)}</span>
                      </Badge>
                    </li>
                  ))}
                </ul>
                {applicationsHaveMore ? (
                  <p className="mt-3 text-xs text-[var(--color-ink-soft)]">
                    These counts cover your most recent applications only.
                  </p>
                ) : null}
              </>
            )}
          </Card>
        </section>
      ) : null}

      <section aria-labelledby="recent-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="recent-heading" className={SECTION_HEADING}>
            Recent applications
          </h2>
          {!applications.error && applicationItems.length > 0 ? (
            <Link href="/dashboard/applications" className={TEXT_LINK}>
              View all applications
            </Link>
          ) : null}
        </div>

        {applications.loading ? (
          <SkeletonGroup label="Loading recent applications…" className="mt-3 flex flex-col gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </SkeletonGroup>
        ) : applications.error ? (
          <Card className="mt-3">
            <CardDescription>We couldn&apos;t load your applications.</CardDescription>
          </Card>
        ) : applicationItems.length === 0 ? (
          <Card className="mt-3">
            <CardTitle>No applications yet</CardTitle>
            <CardDescription className="mt-1">
              Open a job from your matches, check your resume against it, then start an application. You apply on the
              employer&apos;s site and record it here.
            </CardDescription>
            <Button asChild variant="secondary" className="mt-5">
              <Link href="/dashboard/jobs">Browse job matches</Link>
            </Button>
          </Card>
        ) : (
          <ul role="list" className="mt-3 flex flex-col gap-3">
            {applicationItems.slice(0, RECENT_APPLICATIONS).map((application) => (
              <RecentApplication key={application.application_id} application={application} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
