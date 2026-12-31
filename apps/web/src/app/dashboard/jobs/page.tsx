'use client';

import { useSession } from '@/lib/auth-context';
import { getRecommendations } from '@/lib/services/jobs';
import { listResumes } from '@/lib/services/profile';
import { useResource } from '@/lib/use-resource';
import { ResourceError } from '@/components/dashboard/ResourceError';
import { hasMorePages } from '@/components/dashboard/overview-model';
import {
  MAX_LOCATION_LENGTH,
  NO_FILTERS,
  WORK_MODE_OPTIONS,
  defaultLocationFromProfile,
  describeFilters,
  filtersToSearch,
  hasActiveFilters,
  parseJobFilters,
  resolveFilters,
  resultsAnnouncement,
  type JobFilters,
  type WorkModeFilter,
} from '@/components/jobs/job-filters-model';
import { toJobCardDisplay } from '@/components/jobs/jobs-list-model';
import { SkeletonGroup } from '@/components/dashboard/SkeletonGroup';
import { Badge, Button, Card, CardDescription, CardTitle, ProgressRing, Skeleton, fadeUp, staggerContainer } from '@atlas/ui';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

const CONTROL_CLASS =
  'h-11 w-full rounded-[var(--radius-control)] border border-[var(--color-line-strong)] bg-[var(--color-canvas-raised)] px-3.5 text-sm text-[var(--color-ink)] outline-none transition-colors placeholder:text-[var(--color-ink-faint)] focus-visible:border-[var(--color-accent)] focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]';

// useSearchParams needs a Suspense boundary for the production build.
export default function JobsPage() {
  return (
    <React.Suspense fallback={null}>
      <JobsContent />
    </React.Suspense>
  );
}

function JobsContent() {
  const { user, accessToken } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const resumes = useResource(() => listResumes(accessToken!), [accessToken]);
  // Recommendations are scored against the newest *parsed* resume, so the default
  // location comes from that one, not from a newer pending or failed upload.
  const parsedResume = resumes.data?.items.find((resume) => resume.status === 'parsed');
  const profileLocation = defaultLocationFromProfile(parsedResume?.parsed_profile);

  const searchKey = searchParams.toString();
  const fromUrl = React.useMemo(() => parseJobFilters(new URLSearchParams(searchKey)), [searchKey]);
  const filters = resolveFilters(fromUrl, profileLocation);
  const defaultApplied = fromUrl === null && profileLocation !== '';
  // Explicit URL filters are already known, so only wait for the resume call
  // when the profile default is still needed.
  const resumeSettled = fromUrl !== null || !resumes.loading;

  const [draftLocation, setDraftLocation] = React.useState(filters.location);
  // True once the user has typed in the box. The resume default arriving late
  // must not overwrite what they typed; applying or clearing resets it.
  const draftDirty = React.useRef(false);
  React.useEffect(() => {
    if (!draftDirty.current) setDraftLocation(filters.location);
  }, [filters.location]);

  // With no URL filters, the jobs call waits for the resume call to settle (success
  // or error) so the first request already carries the default location. Until then the promise
  // stays pending and the skeleton shows.
  const jobs = useResource(
    () =>
      resumeSettled
        ? getRecommendations(user!.user_id, accessToken!, filters)
        : new Promise<never>(() => undefined),
    [accessToken, user?.user_id, resumeSettled, filters.location, filters.workMode],
  );

  function apply(next: JobFilters) {
    draftDirty.current = false;
    setDraftLocation(next.location);
    const search = filtersToSearch(next);
    router.replace(`${pathname}${search ? `?${search}` : ''}`, { scroll: false });
  }

  function clearFilters() {
    apply(NO_FILTERS);
    // The Clear button disappears once no filter is active, so keep keyboard focus on the form.
    document.getElementById('job-filter-location')?.focus();
  }

  const active = hasActiveFilters(filters);
  const loaded = !jobs.loading && !jobs.error && jobs.data !== null;
  const count = jobs.data?.items.length ?? 0;
  const announcement =
    loaded && count > 0 ? resultsAnnouncement(count, hasMorePages(jobs.data), filters) : loaded ? 'No matches' + (active ? ` ${describeFilters(filters)}` : '') : '';

  return (
    <div>
      <h1 className="font-[var(--font-display)] text-3xl font-medium text-[var(--color-ink)]">Job matches</h1>
      <p className="mt-1 text-[var(--color-ink-soft)]">Scored against your most recent resume.</p>

      <form
        role="search"
        aria-label="Filter job matches"
        className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          apply({ location: draftLocation, workMode: filters.workMode });
        }}
      >
        <div className="flex-1">
          <label htmlFor="job-filter-location" className="mb-1 block text-sm font-medium text-[var(--color-ink)]">
            Location
          </label>
          <input
            id="job-filter-location"
            type="text"
            name="location"
            value={draftLocation}
            maxLength={MAX_LOCATION_LENGTH}
            autoComplete="off"
            placeholder="Any location"
            onChange={(event) => {
              draftDirty.current = true;
              setDraftLocation(event.target.value);
            }}
            className={CONTROL_CLASS}
          />
        </div>
        <div className="sm:w-48">
          <label htmlFor="job-filter-mode" className="mb-1 block text-sm font-medium text-[var(--color-ink)]">
            Work mode
          </label>
          <select
            id="job-filter-mode"
            name="mode"
            value={filters.workMode}
            onChange={(event) => apply({ location: draftLocation, workMode: event.target.value as WorkModeFilter })}
            className={CONTROL_CLASS}
          >
            {WORK_MODE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex gap-2">
          <Button type="submit">Apply</Button>
          {active ? (
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </div>
      </form>
      {defaultApplied ? (
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          Location pre-filled from your resume. Clear it to see all locations.
        </p>
      ) : null}

      <p role="status" aria-live="polite" className="mt-2 min-h-5 text-sm tabular-nums text-[var(--color-ink-soft)]">
        {announcement}
      </p>


      {jobs.loading ? (
        <SkeletonGroup label="Loading job matches…" className="mt-6 grid gap-4 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40 w-full" />
          ))}
        </SkeletonGroup>
      ) : jobs.error ? (
        <ResourceError what="your job matches" onRetry={jobs.reload} />
      ) : jobs.data?.items.length === 0 && active ? (
        <Card className="mt-6">
          <CardTitle>No matches {describeFilters(filters)}</CardTitle>
          <CardDescription className="mt-1">Try a different location or work mode, or clear the filters.</CardDescription>
          <Button variant="secondary" className="mt-4" onClick={clearFilters}>
            Clear filters
          </Button>
        </Card>
      ) : jobs.data?.items.length === 0 ? (
        <Card className="mt-6">
          <CardTitle>No matches yet</CardTitle>
          <CardDescription className="mt-1">
            Matches appear once you&apos;ve uploaded a resume and it has been scored against open roles. Check back shortly.
          </CardDescription>
          <Button asChild className="mt-4">
            <Link href="/dashboard/resume">Upload a resume</Link>
          </Button>
        </Card>
      ) : (
        <motion.div
          initial="hidden"
          animate="visible"
          variants={staggerContainer}
          className="mt-6 grid gap-4 sm:grid-cols-2"
        >
          {jobs.data?.items.map(({ job, score, reasons }) => {
            const card = toJobCardDisplay({ job, score, reasons });
            return (
              <motion.div key={job.job_id} variants={fadeUp}>
                <Card interactive className="relative flex h-full gap-4 focus-within:border-[var(--color-accent)]/60">
                  <div role="img" aria-label={card.percentLabel} className="shrink-0">
                    {card.percent !== null ? (
                      <ProgressRing value={card.percent} size={64} strokeWidth={6} />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded-full border-[6px] border-[var(--color-line)] text-sm text-[var(--color-ink-soft)]">
                        —
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <CardTitle>
                      {/* The overlay makes the whole card the link target while the title stays the accessible name. */}
                      <Link
                        href={`/dashboard/jobs/${job.job_id}`}
                        className="after:absolute after:inset-0 after:rounded-[var(--radius-card)] focus-visible:outline-none"
                      >
                        {card.title}
                      </Link>
                    </CardTitle>
                    {card.employer ? <p className="mt-0.5 break-words text-sm text-[var(--color-ink-soft)]">{card.employer}</p> : null}
                    <CardDescription className="mt-1">{card.metaLine}</CardDescription>
                    {card.reasons.length > 0 ? (
                      <ul className="mt-2 space-y-1 text-xs text-[var(--color-ink-soft)]">
                        {card.reasons.map((reason, index) => (
                          <li key={`${index}:${reason}`}>{reason}</li>
                        ))}
                      </ul>
                    ) : null}
                    {card.skills.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {card.skills.map((skill) => (
                          <Badge key={skill} variant="neutral">
                            {skill}
                          </Badge>
                        ))}
                        {card.extraSkills > 0 ? (
                          <Badge variant="neutral">
                            <span aria-hidden="true">+{card.extraSkills}</span>
                            <span className="sr-only">and {card.extraSkills} more skills</span>
                          </Badge>
                        ) : null}
                      </div>
                    ) : null}
                    <p className="mt-3 text-xs font-medium text-[var(--color-accent)]">View details</p>
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </div>
  );
}
