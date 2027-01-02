import { parseServiceTimestamp } from './timestamp';
import { buildStatusFilters, type ApplicationItem } from './view-model';

/**
 * Pure model for the applications pipeline view: grouping by lifecycle status
 * and a next-action chip derived only from the current status and
 * `last_event_at`. No React, and the current time is always a parameter.
 */

/** A UI choice, not a fact from the docs: how many days without an event counts as "stalled". */
export const STALE_AFTER_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface PipelineGroup {
  status: string;
  label: string;
  items: ApplicationItem[];
}

function lastEventTime(item: ApplicationItem): number | null {
  const parsed = parseServiceTimestamp(item.last_event_at);
  return parsed ? parsed.getTime() : null;
}

/**
 * One group per status that occurs, in lifecycle order (unknown statuses last),
 * newest `last_event_at` first inside a group, unparseable timestamps last.
 * Does not mutate the input; the sort is stable.
 */
export function groupByStatus(items: readonly ApplicationItem[]): PipelineGroup[] {
  // buildStatusFilters owns the lifecycle order and labels; reuse it.
  const statuses = buildStatusFilters(items).filter((entry) => entry.value !== 'all');
  return statuses.map((entry) => {
    const inGroup = items
      .filter((item) => item.status === entry.value)
      .map((item) => ({ item, time: lastEventTime(item) }));
    inGroup.sort((a, b) => {
      if (a.time === null && b.time === null) return 0;
      if (a.time === null) return 1;
      if (b.time === null) return -1;
      return b.time - a.time;
    });
    return { status: entry.value, label: entry.label, items: inGroup.map((entry) => entry.item) };
  });
}

/** Whole days since the last event, never negative; null when the timestamp can't be read. */
export function daysSinceLastEvent(lastEventAt: unknown, now: Date): number | null {
  const parsed = parseServiceTimestamp(lastEventAt);
  if (!parsed) return null;
  const days = Math.floor((now.getTime() - parsed.getTime()) / MS_PER_DAY);
  if (!Number.isFinite(days)) return null;
  return Math.max(0, days);
}

export interface NextAction {
  kind: 'finish-draft' | 'stalled' | 'recent';
  label: string;
  tone: 'neutral' | 'serious';
}

const ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  'queued',
  'submitting',
  'submitted',
  'acknowledged',
  'interviewing',
]);

function dayCount(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

/**
 * A plain statement about where the application stands, from existing data
 * only. Atlas doesn't submit for the user, so a draft is "finish and record it".
 * Terminal or unknown statuses, and unreadable timestamps, give no chip.
 */
export function deriveNextAction(
  item: Pick<ApplicationItem, 'status' | 'last_event_at'>,
  now: Date,
): NextAction | null {
  if (item.status === 'draft')
    return { kind: 'finish-draft', label: 'Finish and record it', tone: 'neutral' };
  if (!ACTIVE_STATUSES.has(item.status)) return null;

  const days = daysSinceLastEvent(item.last_event_at, now);
  if (days === null) return null;
  if (days >= STALE_AFTER_DAYS)
    return { kind: 'stalled', label: `No update for ${dayCount(days)}`, tone: 'serious' };

  const label =
    days === 0 ? 'Updated today' : days === 1 ? 'Updated yesterday' : `Updated ${days} days ago`;
  return { kind: 'recent', label, tone: 'neutral' };
}
