import { describe, expect, it } from 'vitest';
import {
  STALE_AFTER_DAYS,
  daysSinceLastEvent,
  deriveNextAction,
  groupByStatus,
} from '../src/components/applications/pipeline-model';
import type { ApplicationItem } from '../src/components/applications/view-model';

const NOW = new Date('2026-12-20T12:00:00Z');

let counter = 0;
function application(overrides: Partial<ApplicationItem> = {}): ApplicationItem {
  counter += 1;
  return {
    application_id: `44444444-4444-4444-8444-${String(counter).padStart(12, '0')}`,
    user_id: '55555555-5555-4555-8555-555555555555',
    job_id: '11111111-1111-4111-8111-111111111111',
    resume_id: '22222222-2222-4222-8222-222222222222',
    organization_id: null,
    status: 'draft',
    mode: 'manual',
    idempotency_key: 'atlas-web:start:x',
    submitted_at: null,
    last_event_at: '2026-12-13 12:00:00+00',
    failure_reason: null,
    created_at: '2026-12-01 12:00:00+00',
    job: null,
    ...overrides,
  };
}

const unknown = (status: string, rest: Partial<ApplicationItem> = {}) =>
  application({ ...rest, status: status as ApplicationItem['status'] });

describe('groupByStatus', () => {
  it('returns no groups for no items', () => {
    expect(groupByStatus([])).toEqual([]);
  });

  it('orders groups by lifecycle, not input order', () => {
    const groups = groupByStatus([
      application({ status: 'failed' }),
      application({ status: 'offer' }),
      application({ status: 'draft' }),
      application({ status: 'submitted' }),
      application({ status: 'withdrawn' }),
      application({ status: 'interviewing' }),
    ]);
    expect(groups.map((g) => g.status)).toEqual([
      'draft',
      'submitted',
      'interviewing',
      'offer',
      'withdrawn',
      'failed',
    ]);
    expect(groups[0]?.label).toBe('Draft');
  });

  it('keeps unknown statuses, last', () => {
    const groups = groupByStatus([
      unknown('mystery'),
      application({ status: 'failed' }),
      application({ status: 'draft' }),
    ]);
    expect(groups.map((g) => g.status)).toEqual(['draft', 'failed', 'mystery']);
    expect(groups[2]?.items).toHaveLength(1);
  });

  it('omits statuses with no applications', () => {
    const groups = groupByStatus([
      application({ status: 'queued' }),
      application({ status: 'queued' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.items).toHaveLength(2);
  });

  it('sorts each group newest last_event_at first', () => {
    const old = application({ status: 'submitted', last_event_at: '2026-12-01 08:00:00+00' });
    const mid = application({
      status: 'submitted',
      last_event_at: '2026-12-10 08:00:00.123456+00',
    });
    const recent = application({ status: 'submitted', last_event_at: '2026-12-19 08:00:00+00' });
    const [group] = groupByStatus([old, recent, mid]);
    expect(group?.items.map((i) => i.application_id)).toEqual(
      [recent, mid, old].map((i) => i.application_id),
    );
  });

  it('puts unparseable timestamps last and keeps their input order', () => {
    const bad1 = application({ status: 'submitted', last_event_at: 'garbage' });
    const good = application({ status: 'submitted', last_event_at: '2026-12-01 08:00:00+00' });
    const bad2 = application({ status: 'submitted', last_event_at: '' });
    const [group] = groupByStatus([bad1, good, bad2]);
    expect(group?.items.map((i) => i.application_id)).toEqual(
      [good, bad1, bad2].map((i) => i.application_id),
    );
  });

  it('does not mutate the input', () => {
    const items = [
      application({ status: 'failed', last_event_at: '2026-12-01 08:00:00+00' }),
      application({ status: 'draft', last_event_at: '2026-12-02 08:00:00+00' }),
      application({ status: 'draft', last_event_at: '2026-12-05 08:00:00+00' }),
    ];
    const copy = [...items];
    groupByStatus(items);
    expect(items).toEqual(copy);
    expect(items.map((i) => i.application_id)).toEqual(copy.map((i) => i.application_id));
  });
});

describe('daysSinceLastEvent', () => {
  it('is 0 on the same day', () => {
    expect(daysSinceLastEvent('2026-12-20 09:00:00+00', NOW)).toBe(0);
  });

  it('floors: 6 days 23 hours is 6', () => {
    expect(daysSinceLastEvent('2026-12-13 13:00:00+00', NOW)).toBe(6);
  });

  it('is 7 at exactly 7 days', () => {
    expect(daysSinceLastEvent('2026-12-13 12:00:00+00', NOW)).toBe(7);
  });

  it('clamps a future timestamp to 0', () => {
    expect(daysSinceLastEvent('2026-12-25 12:00:00+00', NOW)).toBe(0);
  });

  it('is null for garbage, null and undefined', () => {
    expect(daysSinceLastEvent('not a date', NOW)).toBeNull();
    expect(daysSinceLastEvent(null, NOW)).toBeNull();
    expect(daysSinceLastEvent(undefined, NOW)).toBeNull();
    expect(daysSinceLastEvent(12345, NOW)).toBeNull();
  });

  it('reads the Postgres shape with microseconds', () => {
    expect(daysSinceLastEvent('2026-12-10 11:00:00.123456+00', NOW)).toBe(10);
  });
});

describe('deriveNextAction', () => {
  const active = ['queued', 'submitting', 'submitted', 'acknowledged', 'interviewing'] as const;
  const terminal = ['offer', 'rejected', 'withdrawn', 'failed'] as const;

  it('tells a draft to be finished and recorded, at any age', () => {
    for (const last_event_at of ['2026-12-20 11:00:00+00', '2026-01-01 00:00:00+00']) {
      expect(deriveNextAction({ status: 'draft', last_event_at }, NOW)).toEqual({
        kind: 'finish-draft',
        label: 'Finish and record it',
        tone: 'neutral',
      });
    }
  });

  it('does not call a submitted application stalled at 6 days', () => {
    const action = deriveNextAction(
      { status: 'submitted', last_event_at: '2026-12-14 12:00:00+00' },
      NOW,
    );
    expect(action).toEqual({ kind: 'recent', label: 'Updated 6 days ago', tone: 'neutral' });
  });

  it('calls it stalled at 7 days', () => {
    expect(STALE_AFTER_DAYS).toBe(7);
    const action = deriveNextAction(
      { status: 'submitted', last_event_at: '2026-12-13 12:00:00+00' },
      NOW,
    );
    expect(action).toEqual({ kind: 'stalled', label: 'No update for 7 days', tone: 'serious' });
  });

  it('uses the singular for 1 day', () => {
    // Only reachable through the stalled label if the threshold were 1, so check the recent copy and the helper.
    expect(
      deriveNextAction({ status: 'submitted', last_event_at: '2026-12-19 12:00:00+00' }, NOW)
        ?.label,
    ).toBe('Updated yesterday');
    expect(
      deriveNextAction({ status: 'submitted', last_event_at: '2026-12-20 01:00:00+00' }, NOW)
        ?.label,
    ).toBe('Updated today');
  });

  it('never writes "1 days" in the stalled copy', () => {
    const labels = [7, 8, 30].map(
      (d) =>
        deriveNextAction(
          {
            status: 'queued',
            last_event_at: new Date(NOW.getTime() - d * 86_400_000).toISOString(),
          },
          NOW,
        )?.label,
    );
    expect(labels).toEqual([
      'No update for 7 days',
      'No update for 8 days',
      'No update for 30 days',
    ]);
    expect(labels.join(' ')).not.toContain('1 days');
  });

  it('lets every active status stall', () => {
    for (const status of active) {
      expect(deriveNextAction({ status, last_event_at: '2026-12-01 12:00:00+00' }, NOW)?.kind).toBe(
        'stalled',
      );
    }
  });

  it('gives terminal statuses no chip', () => {
    for (const status of terminal) {
      expect(deriveNextAction({ status, last_event_at: '2026-12-01 12:00:00+00' }, NOW)).toBeNull();
    }
  });

  it('gives an unknown status no chip', () => {
    expect(
      deriveNextAction(
        { status: 'mystery' as ApplicationItem['status'], last_event_at: '2026-12-01 12:00:00+00' },
        NOW,
      ),
    ).toBeNull();
  });

  it('gives an unparseable timestamp no chip and no NaN in any copy', () => {
    for (const status of active) {
      expect(deriveNextAction({ status, last_event_at: 'garbage' }, NOW)).toBeNull();
    }
    for (const status of [...active, 'draft'] as const) {
      const label =
        deriveNextAction({ status, last_event_at: '2026-12-15 12:00:00+00' }, NOW)?.label ?? '';
      expect(label).not.toMatch(/NaN|undefined|null/);
    }
  });

  it('promises nothing: no due, deadline or guarantee wording', () => {
    const stamps = [
      '2026-12-20 11:00:00+00',
      '2026-12-19 12:00:00+00',
      '2026-12-15 12:00:00+00',
      '2026-11-01 12:00:00+00',
    ];
    for (const status of ['draft', ...active] as const) {
      for (const last_event_at of stamps) {
        const label = deriveNextAction({ status, last_event_at }, NOW)?.label ?? '';
        expect(label).not.toMatch(/due|deadline|guarantee/i);
      }
    }
  });
});
