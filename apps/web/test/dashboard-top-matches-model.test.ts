import { describe, expect, it } from 'vitest';
import {
  TOP_MATCH_COUNT,
  pickTopMatches,
  toTopMatchCard,
  topMatchesSummary,
} from '../src/components/dashboard/top-matches-model';

function item(id: string, score: unknown, overrides: Record<string, unknown> = {}) {
  return {
    job: {
      job_id: id,
      title: `Job ${id}`,
      company_name: 'Acme',
      location: 'Berlin',
      remote_type: 'remote' as const,
      skills: ['SQL'],
      ...overrides,
    },
    score,
    reasons: ['Skills overlap'],
  };
}

const ids = (list: { job: { job_id: string } }[]) => list.map((entry) => entry.job.job_id);

describe('pickTopMatches', () => {
  it('sorts by score, highest first, and keeps the top three by default', () => {
    const list = [item('a', 0.2), item('b', 0.9), item('c', 0.5), item('d', 0.7)];
    expect(TOP_MATCH_COUNT).toBe(3);
    expect(ids(pickTopMatches(list))).toEqual(['b', 'd', 'c']);
  });

  it('keeps the original order for equal scores', () => {
    const list = [item('a', 0.5), item('b', 0.5), item('c', 0.9), item('d', 0.5)];
    expect(ids(pickTopMatches(list, 4))).toEqual(['c', 'a', 'b', 'd']);
  });

  it('puts missing and non-finite scores last, in original order', () => {
    const list = [item('a', Number.NaN), item('b', null), item('c', 0.1), item('d', undefined), item('e', 0.4)];
    expect(ids(pickTopMatches(list, 5))).toEqual(['e', 'c', 'a', 'b', 'd']);
  });

  it('does not modify the input', () => {
    const list = [item('a', 0.1), item('b', 0.9)];
    const copy = [...list];
    const result = pickTopMatches(list);
    expect(list).toEqual(copy);
    expect(result).not.toBe(list);
  });

  it('returns everything when n is larger than the list, and nothing for an empty list', () => {
    expect(ids(pickTopMatches([item('a', 0.1), item('b', 0.2)], 10))).toEqual(['b', 'a']);
    expect(pickTopMatches([])).toEqual([]);
  });

  it('returns nothing for a zero or invalid n', () => {
    expect(pickTopMatches([item('a', 0.1)], 0)).toEqual([]);
    expect(pickTopMatches([item('a', 0.1)], Number.NaN)).toEqual([]);
  });
});

describe('toTopMatchCard', () => {
  it('builds the link, text and score label from the job card display', () => {
    const card = toTopMatchCard(item('abc', 0.82));
    expect(card).toEqual({
      jobId: 'abc',
      href: '/dashboard/jobs/abc',
      title: 'Job abc',
      employer: 'Acme',
      metaLine: 'Berlin · Remote',
      percent: 82,
      percentLabel: 'Match score 82 percent',
    });
  });

  it('encodes the job id in the link', () => {
    expect(toTopMatchCard(item('a/b?c', 0.5)).href).toBe('/dashboard/jobs/a%2Fb%3Fc');
  });

  it('reports an unavailable score without a percent', () => {
    const card = toTopMatchCard(item('a', null));
    expect(card.percent).toBeNull();
    expect(card.percentLabel).toBe('Match score unavailable');
  });
});

describe('topMatchesSummary', () => {
  it('compares what is shown with what is loaded', () => {
    expect(topMatchesSummary(20, false)).toBe('3 of 20 matches');
  });

  it('adds a plus when more pages exist', () => {
    expect(topMatchesSummary(20, true)).toBe('3 of 20+ matches');
  });

  it('never shows more than the total', () => {
    expect(topMatchesSummary(2, false)).toBe('2 of 2 matches');
    expect(topMatchesSummary(0, false)).toBe('0 of 0 matches');
  });
});
