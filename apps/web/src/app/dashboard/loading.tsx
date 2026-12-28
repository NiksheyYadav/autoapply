import { SkeletonGroup } from '@/components/dashboard/SkeletonGroup';
import { Skeleton } from '@atlas/ui';

/** Shown while a dashboard route segment is loading. Generic on purpose: it applies to every page, so it only hints at a heading and a few rows. */
export default function DashboardLoading() {
  return (
    <SkeletonGroup label="Loading…" className="flex flex-col gap-8">
      <div>
        <Skeleton className="h-9 w-64 max-w-full" />
        <Skeleton className="mt-3 h-4 w-80 max-w-full" />
      </div>
      <div className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
    </SkeletonGroup>
  );
}
