import { describe, expect, it } from 'vitest';
import type { ApplicationItem } from '../src/components/applications/view-model';
import { DASHBOARD_NAV_ITEMS } from '../src/components/dashboard/nav-items';
import {
  NEXT_STEP_COPY,
  deriveNextStep,
  formatCount,
  formatCountLabel,
  hasMorePages,
  isNextStepPending,
  latestAtsScore,
  pipelineSummary,
  type LoadState,
  type NextStepInput,
  type NextStepKind,
} from '../src/components/dashboard/overview-model';

function application(status: string, index = 0): ApplicationItem {
  return {
    application_id: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`,
    user_id: '55555555-5555-4555-8555-555555555555',
    job_id: '11111111-1111-4111-8111-111111111111',
    resume_id: null,
    organization_id: null,
    // The API only sends known statuses; the unknown-status test deliberately goes around the type.
    status: status as ApplicationItem['status'],
    mode: 'manual',
    idempotency_key: 'atlas-web:start:x',
    submitted_at: null,
    last_event_at: '2026-10-27 12:59:21.123+00',
    failure_reason: null,
    created_at: '2026-10-27 12:59:21.123+00',
    job: null,
  };
}

describe('formatCount', () => {
  it('prints the count as is when the list is complete', () => {
    expect(formatCount(0, false)).toBe('0');
    expect(formatCount(7, false)).toBe('7');
    expect(formatCount(20, false)).toBe('20');
  });

  it('adds a trailing plus when more pages exist, so a lower bound never passes for the total', () => {
    expect(formatCount(20, true)).toBe('20+');
    expect(formatCount(1, true)).toBe('1+');
  });

  it('never prints a negative, fractional or non-finite number', () => {
    expect(formatCount(-3, false)).toBe('0');
    expect(formatCount(2.9, false)).toBe('2');
    expect(formatCount(Number.NaN, false)).toBe('0');
    expect(formatCount(Number.POSITIVE_INFINITY, true)).toBe('0+');
  });
});

describe('formatCountLabel', () => {
  it('pluralises, and a lower bound is never singular', () => {
    expect(formatCountLabel(1, false, 'resume', 'resumes')).toBe('1 resume');
    expect(formatCountLabel(3, false, 'resume', 'resumes')).toBe('3 resumes');
    expect(formatCountLabel(0, false, 'resume', 'resumes')).toBe('0 resumes');
    expect(formatCountLabel(20, true, 'resume', 'resumes')).toBe('20+ resumes');
    expect(formatCountLabel(1, true, 'resume', 'resumes')).toBe('1+ resumes');
  });
});

describe('hasMorePages', () => {
  it('is true only for a non-null cursor', () => {
    expect(hasMorePages({ next_cursor: 'abc' })).toBe(true);
    expect(hasMorePages({ next_cursor: null })).toBe(false);
    expect(hasMorePages({})).toBe(false);
    expect(hasMorePages(null)).toBe(false);
    expect(hasMorePages(undefined)).toBe(false);
  });
});

describe('latestAtsScore', () => {
  it('rounds the newest resume score', () => {
    expect(latestAtsScore({ items: [{ ats_score: 84.6 }] })).toBe(85);
    expect(latestAtsScore({ items: [{ ats_score: 84.4 }] })).toBe(84);
    expect(latestAtsScore({ items: [{ ats_score: 0 }] })).toBe(0);
    expect(latestAtsScore({ items: [{ ats_score: 100 }] })).toBe(100);
  });

  it('reads only the newest resume (items[0]) and never falls back to an older score', () => {
    expect(latestAtsScore({ items: [{ ats_score: 71.2 }, { ats_score: 90 }] })).toBe(71);
    expect(latestAtsScore({ items: [{ ats_score: null }, { ats_score: 90 }] })).toBeNull();
  });

  it('is null when the newest resume is unscored, the list is empty, or there is no data', () => {
    expect(latestAtsScore({ items: [{ ats_score: null }] })).toBeNull();
    expect(latestAtsScore({ items: [] })).toBeNull();
    expect(latestAtsScore(null)).toBeNull();
    expect(latestAtsScore(undefined)).toBeNull();
  });

  it('ignores a score that is not a finite number', () => {
    expect(latestAtsScore({ items: [{ ats_score: Number.NaN }] })).toBeNull();
    expect(latestAtsScore({ items: [{ ats_score: undefined as unknown as number }] })).toBeNull();
  });
});

describe('pipelineSummary', () => {
  it('lists each status that occurs, in lifecycle order, with its count', () => {
    const items = [
      application('rejected', 1),
      application('draft', 2),
      application('submitted', 3),
      application('draft', 4),
      application('interviewing', 5),
      application('offer', 6),
    ];
    expect(pipelineSummary(items)).toEqual([
      { status: 'draft', label: 'Draft', count: 2 },
      { status: 'submitted', label: 'Submitted', count: 1 },
      { status: 'interviewing', label: 'Interviewing', count: 1 },
      { status: 'offer', label: 'Offer', count: 1 },
      { status: 'rejected', label: 'Rejected', count: 1 },
    ]);
  });

  it('leaves out statuses that do not occur, and has no "all" entry', () => {
    const summary = pipelineSummary([application('submitted', 1), application('submitted', 2)]);
    expect(summary).toEqual([{ status: 'submitted', label: 'Submitted', count: 2 }]);
    expect(summary.some((entry) => entry.status === 'all')).toBe(false);
  });

  it('is empty for no applications', () => {
    expect(pipelineSummary([])).toEqual([]);
  });

  it('tolerates a status this client does not know about, sorting it last', () => {
    const summary = pipelineSummary([application('on_hold', 1), application('draft', 2), application('failed', 3)]);
    expect(summary.map((entry) => entry.status)).toEqual(['draft', 'failed', 'on_hold']);
    expect(summary[2]).toEqual({ status: 'on_hold', label: 'On hold', count: 1 });
  });

  it('counts add up to the number of applications', () => {
    const items = ['draft', 'draft', 'submitted', 'offer', 'failed', 'on_hold'].map((status, i) => application(status, i));
    expect(pipelineSummary(items).reduce((sum, entry) => sum + entry.count, 0)).toBe(items.length);
  });
});

function ready<T>(data: T): LoadState<T> {
  return { data, loading: false, error: null };
}
const LOADING: LoadState<never> = { data: null, loading: true, error: null };
const FAILED: LoadState<never> = { data: null, loading: false, error: 'Something went wrong. Please try again.' };

const resume = (status: string) => ({ status });
const NO_RESUMES = ready({ items: [] as { status: string }[] });
const PARSED = ready({ items: [resume('parsed')] });
const PENDING = ready({ items: [resume('pending')] });
const FAILED_RESUME = ready({ items: [resume('failed'), resume('parsed')] });
const NO_JOBS = ready({ items: [] as unknown[] });
const SOME_JOBS = ready({ items: [{}, {}] as unknown[] });
const NO_APPS = ready({ items: [] as { status: string }[] });
const DRAFT_APPS = ready({ items: [{ status: 'submitted' }, { status: 'draft' }] });
const SENT_APPS = ready({ items: [{ status: 'submitted' }, { status: 'rejected' }] });

describe('deriveNextStep', () => {
  const cases: Array<{ name: string; input: NextStepInput; expected: NextStepKind | null }> = [
    // Resume state first.
    {
      name: 'no resume asks for an upload',
      input: { resumes: NO_RESUMES, jobs: NO_JOBS, applications: NO_APPS },
      expected: 'upload-resume',
    },
    {
      name: 'no resume still asks for an upload even if other calls are slow or failed',
      input: { resumes: NO_RESUMES, jobs: LOADING, applications: FAILED },
      expected: 'upload-resume',
    },
    {
      name: 'no resume wins over leftover matches and applications',
      input: { resumes: NO_RESUMES, jobs: SOME_JOBS, applications: SENT_APPS },
      expected: 'upload-resume',
    },
    // Resume, no matches yet.
    {
      name: 'a parsed resume with no matches waits for scoring',
      input: { resumes: PARSED, jobs: NO_JOBS, applications: NO_APPS },
      expected: 'await-matches',
    },
    {
      name: 'a pending resume with no matches waits for scoring',
      input: { resumes: PENDING, jobs: NO_JOBS, applications: NO_APPS },
      expected: 'await-matches',
    },
    {
      name: 'a failed newest resume with no matches asks to upload again',
      input: { resumes: FAILED_RESUME, jobs: NO_JOBS, applications: NO_APPS },
      expected: 'fix-resume',
    },
    // Matches.
    {
      name: 'matches but no applications suggests starting one',
      input: { resumes: PARSED, jobs: SOME_JOBS, applications: NO_APPS },
      expected: 'start-application',
    },
    {
      name: 'a draft application is the next thing to finish',
      input: { resumes: PARSED, jobs: SOME_JOBS, applications: DRAFT_APPS },
      expected: 'finish-draft',
    },
    {
      name: 'applications with no draft leave nothing to suggest',
      input: { resumes: PARSED, jobs: SOME_JOBS, applications: SENT_APPS },
      expected: null,
    },
    {
      name: 'a failed newest resume does not hide an existing match list',
      input: { resumes: FAILED_RESUME, jobs: SOME_JOBS, applications: NO_APPS },
      expected: 'start-application',
    },
    // Loading and error: no advice built on a guess.
    {
      name: 'nothing while resumes load',
      input: { resumes: LOADING, jobs: SOME_JOBS, applications: DRAFT_APPS },
      expected: null,
    },
    {
      name: 'nothing when resumes failed',
      input: { resumes: FAILED, jobs: SOME_JOBS, applications: DRAFT_APPS },
      expected: null,
    },
    {
      name: 'nothing while matches load',
      input: { resumes: PARSED, jobs: LOADING, applications: NO_APPS },
      expected: null,
    },
    {
      name: 'nothing when matches failed',
      input: { resumes: PARSED, jobs: FAILED, applications: NO_APPS },
      expected: null,
    },
    {
      name: 'nothing while applications load',
      input: { resumes: PARSED, jobs: SOME_JOBS, applications: LOADING },
      expected: null,
    },
    {
      name: 'nothing when applications failed',
      input: { resumes: PARSED, jobs: SOME_JOBS, applications: FAILED },
      expected: null,
    },
    {
      name: 'nothing when everything is loading',
      input: { resumes: LOADING, jobs: LOADING, applications: LOADING },
      expected: null,
    },
    {
      name: 'nothing when everything failed',
      input: { resumes: FAILED, jobs: FAILED, applications: FAILED },
      expected: null,
    },
    {
      name: 'nothing while a reload is in flight, even though old data is still held',
      input: { resumes: { data: { items: [] }, loading: true, error: null }, jobs: NO_JOBS, applications: NO_APPS },
      expected: null,
    },
  ];

  it.each(cases)('$name', ({ input, expected }) => {
    expect(deriveNextStep(input)?.kind ?? null).toBe(expected);
  });

  it('returns the copy and link that belong to the kind', () => {
    const step = deriveNextStep({ resumes: NO_RESUMES, jobs: NO_JOBS, applications: NO_APPS });
    expect(step).toEqual({ kind: 'upload-resume', ...NEXT_STEP_COPY['upload-resume'] });
    expect(step?.href).toBe('/dashboard/resume');

    expect(deriveNextStep({ resumes: PARSED, jobs: SOME_JOBS, applications: NO_APPS })?.href).toBe('/dashboard/jobs');
    expect(deriveNextStep({ resumes: PARSED, jobs: SOME_JOBS, applications: DRAFT_APPS })?.href).toBe(
      '/dashboard/applications',
    );
  });
});

describe('next step copy', () => {
  const kinds = Object.keys(NEXT_STEP_COPY) as NextStepKind[];
  const navHrefs = DASHBOARD_NAV_ITEMS.map((item) => item.href);

  it('covers every kind the logic can return', () => {
    expect(kinds.sort()).toEqual(['await-matches', 'finish-draft', 'fix-resume', 'start-application', 'upload-resume']);
  });

  it.each(kinds)('%s links to a real dashboard page, with a call to action, or to nothing at all', (kind) => {
    const { href, cta } = NEXT_STEP_COPY[kind];
    if (href === null) {
      expect(cta).toBeNull();
      return;
    }
    expect(navHrefs).toContain(href);
    expect(cta).toBeTruthy();
  });

  it.each(kinds)('%s carries no number or percentage: every figure on screen comes from the API', (kind) => {
    const { title, body, cta } = NEXT_STEP_COPY[kind];
    for (const text of [title, body, cta ?? '']) {
      expect(text).not.toMatch(/\d/);
      expect(text).not.toContain('%');
    }
  });

  it.each(kinds)('%s promises no outcome or timing the docs do not promise', (kind) => {
    // docs/16: matches take minutes and need ingested jobs, so "on the way" or "soon" could stay false forever.
    const { title, body, cta } = NEXT_STEP_COPY[kind];
    for (const text of [title, body, cta ?? '']) {
      expect(text).not.toMatch(/on the way|soon|guarantee|will (arrive|appear|be)/i);
    }
  });

  it('says what the docs say when there are no matches yet: minutes, and only once jobs are available', () => {
    expect(NEXT_STEP_COPY['await-matches'].title).toBe('No job matches yet');
    expect(NEXT_STEP_COPY['await-matches'].body).toBe(
      'Atlas scores your resume against the jobs it has ingested. Matches usually show up minutes after a resume is processed, and only once jobs are available.',
    );
    expect(NEXT_STEP_COPY['await-matches'].cta).toBe('Check resume status');
    expect(NEXT_STEP_COPY['await-matches'].href).toBe('/dashboard/resume');
  });

  it('describes where matches come from the same way on the upload and the no-matches steps (docs/16: jobs are ingested first)', () => {
    expect(NEXT_STEP_COPY['upload-resume'].body).toContain('the jobs it has ingested');
    expect(NEXT_STEP_COPY['await-matches'].body).toContain('the jobs it has ingested');
    for (const kind of kinds) expect(NEXT_STEP_COPY[kind].body).not.toContain('open jobs');
  });

  it.each(kinds)('%s has a title and a body', (kind) => {
    expect(NEXT_STEP_COPY[kind].title.trim()).not.toBe('');
    expect(NEXT_STEP_COPY[kind].body.trim()).not.toBe('');
  });

  it('says that Atlas does not submit applications wherever it talks about applying', () => {
    // docs/04_api_design.md: "Atlas does not submit applications for the user."
    expect(NEXT_STEP_COPY['start-application'].body).toContain("Atlas doesn't submit applications for you");
    expect(NEXT_STEP_COPY['start-application'].body).toContain("employer's page");
  });
});

describe('isNextStepPending', () => {
  it('is true while resumes load', () => {
    expect(isNextStepPending({ resumes: LOADING, jobs: LOADING, applications: LOADING })).toBe(true);
  });

  it('is false once resumes are empty, whatever the other calls do', () => {
    expect(isNextStepPending({ resumes: NO_RESUMES, jobs: LOADING, applications: LOADING })).toBe(false);
  });

  it('is true when resumes are ready and jobs still load', () => {
    expect(isNextStepPending({ resumes: PARSED, jobs: LOADING, applications: LOADING })).toBe(true);
  });

  it('is true when only applications are still loading and they are needed', () => {
    expect(isNextStepPending({ resumes: PARSED, jobs: SOME_JOBS, applications: LOADING })).toBe(true);
  });

  it('is false when no matches settle the decision before applications load', () => {
    expect(isNextStepPending({ resumes: PARSED, jobs: NO_JOBS, applications: LOADING })).toBe(false);
  });

  it('is false when any needed call errored', () => {
    expect(isNextStepPending({ resumes: FAILED, jobs: LOADING, applications: LOADING })).toBe(false);
    expect(isNextStepPending({ resumes: PARSED, jobs: FAILED, applications: LOADING })).toBe(false);
    expect(isNextStepPending({ resumes: PARSED, jobs: SOME_JOBS, applications: FAILED })).toBe(false);
  });

  it('is false when settled with a draft and when settled with nothing to say', () => {
    expect(isNextStepPending({ resumes: PARSED, jobs: SOME_JOBS, applications: DRAFT_APPS })).toBe(false);
    expect(isNextStepPending({ resumes: PARSED, jobs: SOME_JOBS, applications: SENT_APPS })).toBe(false);
  });
});
