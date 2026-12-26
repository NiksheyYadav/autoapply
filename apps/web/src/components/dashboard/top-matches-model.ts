import type { JobCardInput } from '../jobs/jobs-list-model';
import { toJobCardDisplay } from '../jobs/jobs-list-model';
import { formatCount } from './overview-model';

/**
 * Pure view logic for the "Top matches" strip on the dashboard home. It only
 * reorders and formats the job matches the home page already loads.
 */

/** How many matches the home page previews; the Job matches page has the full list. */
export const TOP_MATCH_COUNT = 3;

export interface TopMatchCard {
  jobId: string;
  href: string;
  title: string;
  employer: string | null;
  metaLine: string;
  percent: number | null;
  percentLabel: string;
}

type ScoredItem = Pick<JobCardInput, 'score'>;

function finiteScore(score: unknown): number | null {
  return typeof score === 'number' && Number.isFinite(score) ? score : null;
}

/**
 * The best `n` matches by score, highest first. Equal scores keep their
 * original order, and items with a missing or non-finite score go last. The
 * input array is not modified.
 */
export function pickTopMatches<T extends ScoredItem>(items: readonly T[], n: number = TOP_MATCH_COUNT): T[] {
  const limit = Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
  return items
    .map((item, index) => ({ item, index, score: finiteScore(item.score) }))
    .sort((a, b) => {
      if (a.score === null && b.score === null) return a.index - b.index;
      if (a.score === null) return 1;
      if (b.score === null) return -1;
      return b.score - a.score || a.index - b.index;
    })
    .slice(0, limit)
    .map((entry) => entry.item);
}

export function toTopMatchCard(item: JobCardInput & { job: { job_id: string } }): TopMatchCard {
  const display = toJobCardDisplay(item);
  return {
    jobId: item.job.job_id,
    href: `/dashboard/jobs/${encodeURIComponent(item.job.job_id)}`,
    title: display.title,
    employer: display.employer,
    metaLine: display.metaLine,
    percent: display.percent,
    percentLabel: display.percentLabel,
  };
}

/** "3 of 20+ matches". `total` is what was loaded; a trailing "+" means more pages exist. */
export function topMatchesSummary(total: number, hasMore: boolean, shown: number = TOP_MATCH_COUNT): string {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.trunc(total)) : 0;
  const safeShown = Math.min(Math.max(0, Math.trunc(shown)), safeTotal);
  return `${safeShown} of ${formatCount(safeTotal, hasMore)} matches`;
}
