import { buildStatusFilters, type ApplicationItem } from '../applications/view-model';

/**
 * Pure view logic for the dashboard home. Everything here is derived from what
 * the four overview calls already return (resumes, job matches, applications,
 * referrals); nothing is invented or estimated.
 */

/** What a data hook exposes. `useResource` satisfies it, without this file importing React. */
export interface LoadState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

function isReady<T>(state: LoadState<T>): state is LoadState<T> & { data: T } {
  return !state.loading && state.error === null && state.data !== null;
}

/** True when the response says there are more pages than the one we asked for. */
export function hasMorePages(page: { next_cursor?: string | null } | null | undefined): boolean {
  return page?.next_cursor !== undefined && page.next_cursor !== null;
}

/**
 * A count for the screen. When more pages exist the loaded count is only a
 * lower bound, so it gets a trailing "+" instead of passing for the total.
 */
export function formatCount(count: number, hasMore: boolean): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  return hasMore ? `${safe}+` : String(safe);
}

/** "1 resume", "3 resumes", "20+ resumes". */
export function formatCountLabel(count: number, hasMore: boolean, singular: string, plural: string): string {
  return `${formatCount(count, hasMore)} ${count === 1 && !hasMore ? singular : plural}`;
}

/**
 * The ATS score of the newest resume (the list is newest first), rounded for
 * display. Null when there is no resume or the newest one is not scored yet:
 * an older resume's score is never shown in its place.
 */
export function latestAtsScore(resumes: { items: readonly { ats_score: number | null }[] } | null | undefined): number | null {
  const score = resumes?.items[0]?.ats_score;
  return typeof score === 'number' && Number.isFinite(score) ? Math.round(score) : null;
}

export interface PipelineEntry {
  /** The application status as the API reports it. */
  status: string;
  label: string;
  count: number;
}

/**
 * One entry per status that occurs, in lifecycle order (statuses the client
 * does not know yet sort last). Absent statuses are left out so the strip has
 * no zero-count chips.
 */
export function pipelineSummary(items: readonly ApplicationItem[]): PipelineEntry[] {
  return buildStatusFilters(items)
    .filter((filter) => filter.value !== 'all')
    .map((filter) => ({ status: filter.value, label: filter.label, count: filter.count }));
}

export type NextStepKind = 'upload-resume' | 'fix-resume' | 'await-matches' | 'start-application' | 'finish-draft';

export interface NextStep {
  kind: NextStepKind;
  title: string;
  body: string;
  /** A dashboard route, or null when there is nothing to open. */
  href: string | null;
  cta: string | null;
}

/**
 * The copy for every step. Plain statements only, each backed by the docs, and
 * none of them promises an outcome or a time:
 * - docs/04_api_design.md:53: Atlas does not submit applications; the user
 *   applies on the employer's page and records it.
 * - docs/15_progress.md:44 and docs/16_launch_checklist.md:219-220: events are
 *   drained at most every five minutes, so matches appear minutes after a
 *   resume upload, not instantly.
 * - docs/16_launch_checklist.md:200-202: a platform admin adds a job source (or
 *   ingests postings) and runs ingestion, after which the matches page lists
 *   scored jobs for the resume. Matches are scored from ingested jobs, which
 *   is why the copy says "only once jobs are available".
 * - docs/16_launch_checklist.md:203-204: open a job, check the resume against
 *   it, start an application.
 * Deliberately no numbers: the screen's figures all come from the API.
 */
export const NEXT_STEP_COPY: Record<NextStepKind, Omit<NextStep, 'kind'>> = {
  'upload-resume': {
    title: 'Upload your resume',
    body: 'Atlas gives your resume an ATS score and matches it against the jobs it has ingested. Start by uploading one.',
    href: '/dashboard/resume',
    cta: 'Upload a resume',
  },
  'fix-resume': {
    title: "Your latest resume couldn't be processed",
    body: 'Your most recent upload is marked as failed. Upload it again, or try a different file.',
    href: '/dashboard/resume',
    cta: 'Go to your resume',
  },
  'await-matches': {
    title: 'No job matches yet',
    body: 'Atlas scores your resume against the jobs it has ingested. Matches usually show up minutes after a resume is processed, and only once jobs are available.',
    href: '/dashboard/resume',
    cta: 'Check resume status',
  },
  'start-application': {
    title: 'Pick a job and start an application',
    body: "Open a match, check your resume against it, then start an application. Atlas doesn't submit applications for you: you apply on the employer's page and record it here.",
    href: '/dashboard/jobs',
    cta: 'Browse job matches',
  },
  'finish-draft': {
    title: 'Finish your draft application',
    body: "A draft means you haven't recorded it as submitted yet. Apply on the employer's page, then record it so your pipeline stays accurate.",
    href: '/dashboard/applications',
    cta: 'Open your applications',
  },
};

function step(kind: NextStepKind): NextStep {
  return { kind, ...NEXT_STEP_COPY[kind] };
}

export interface NextStepInput {
  resumes: LoadState<{ items: readonly { status: string }[] }>;
  jobs: LoadState<{ items: readonly unknown[] }>;
  applications: LoadState<{ items: readonly { status: string }[] }>;
}

/**
 * The single most useful thing to do next, or null when there is nothing to
 * say. It is null while the data it needs is loading or failed: advice built
 * on a guess would be worse than none. Steps are decided in order, so an
 * early answer (no resume) does not wait on later calls.
 */
export function deriveNextStep({ resumes, jobs, applications }: NextStepInput): NextStep | null {
  if (!isReady(resumes)) return null;
  const latest = resumes.data.items[0];
  if (latest === undefined) return step('upload-resume');

  if (!isReady(jobs)) return null;
  if (jobs.data.items.length === 0) return step(latest.status === 'failed' ? 'fix-resume' : 'await-matches');

  if (!isReady(applications)) return null;
  if (applications.data.items.length === 0) return step('start-application');
  if (applications.data.items.some((application) => application.status === 'draft')) return step('finish-draft');
  return null;
}

/**
 * True while the next-step decision is still waiting on a load, mirroring the
 * order of deriveNextStep: only the calls it would still need count, so an
 * early answer (no resume) is never "pending" on a later call. False once it is
 * decided either way, and false on an error (the card will not appear).
 */
export function isNextStepPending({ resumes, jobs, applications }: NextStepInput): boolean {
  if (resumes.loading) return true;
  if (!isReady(resumes)) return false;
  if (resumes.data.items.length === 0) return false;

  if (jobs.loading) return true;
  if (!isReady(jobs)) return false;
  if (jobs.data.items.length === 0) return false;

  if (applications.loading) return true;
  return false;
}
