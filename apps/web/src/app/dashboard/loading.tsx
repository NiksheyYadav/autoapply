import { Card, Skeleton } from '@atlas/ui';
import { SkeletonGroup } from '@/components/dashboard/SkeletonGroup';

/** Shown while a dashboard route segment is loading; mirrors the home page: heading, four stat cards, then two sections. */
export default function DashboardLoading() {
  return (
    <SkeletonGroup label="Loading…" className="flex flex-col gap-8">
      <div>
        <Skeleton className="h-9 w-64 max-w-full" />
        <Skeleton className="mt-3 h-4 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} className="p-4 sm:p-5">
            <Skeleton className="h-9 w-9 rounded-full" />
            <Skeleton className="mt-3 h-4 w-24" />
            <Skeleton className="mt-3 h-9 w-16" />
            <Skeleton className="mt-3 h-4 w-32 max-w-full" />
          </Card>
        ))}
      </div>
      <div>
        <Skeleton className="h-6 w-48" />
        <Skeleton className="mt-3 h-16 w-full" />
      </div>
      <div>
        <Skeleton className="h-6 w-56" />
        <div className="mt-3 flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      </div>
    </SkeletonGroup>
  );
}
