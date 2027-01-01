'use client';

import { useSession } from '@/lib/auth-context';
import { getRecommendations } from '@/lib/services/jobs';
import { useResource } from '@/lib/use-resource';
import { Card, ProgressRing, Skeleton } from '@atlas/ui';
import * as React from 'react';
import { matchPercent, matchReasonsList } from './job-view-model';

/**
 * How many recommendations to scan for this job's score. There is no
 * per-job score endpoint yet, so the score comes from the user's recommendation
 * list; a job outside it simply has no score to show.
 */
const RECOMMENDATION_SCAN_LIMIT = 50;

/**
 * The job's match score and reasons when matching-service has scored it for
 * this user. Strictly optional: while loading it shows a placeholder, and on
 * failure or no score it renders nothing, so it never blocks the page or
 * invents a number.
 */
export function JobMatchSummary({ jobId }: { jobId: string }) {
  const { user, accessToken } = useSession();
  const reasonsId = React.useId();
  const recommendations = useResource(
    () => getRecommendations(user!.user_id, accessToken!, undefined, RECOMMENDATION_SCAN_LIMIT),
    [accessToken, user?.user_id],
  );

  if (recommendations.loading) {
    return (
      <Card className="flex items-center justify-center lg:w-64 lg:shrink-0" aria-hidden="true">
        <Skeleton className="h-16 w-16 rounded-full" />
      </Card>
    );
  }

  const match = recommendations.data?.items.find((item) => item.job.job_id === jobId);
  const percent = match ? matchPercent(match.score) : null;
  if (!match || percent === null) return null;
  const reasons = matchReasonsList(match.reasons);

  return (
    <Card className="flex items-start gap-4 lg:w-64 lg:shrink-0 lg:flex-col">
      <ProgressRing value={percent} size={72} strokeWidth={7} label="match" />
      {reasons.length > 0 ? (
        <div className="min-w-0">
          <h2 id={reasonsId} className="text-sm font-medium text-[var(--color-ink)]">
            Why it matched
          </h2>
          <ul
            aria-labelledby={reasonsId}
            className="mt-1.5 list-disc space-y-1 pl-4 text-sm text-[var(--color-ink-soft)]"
          >
            {reasons.map((reason) => (
              <li key={reason} className="break-words">
                {reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
