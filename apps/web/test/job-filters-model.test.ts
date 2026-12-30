import { describe, expect, it } from 'vitest';
import {
  NO_FILTERS,
  WORK_MODE_OPTIONS,
  buildRecommendationsQuery,
  defaultLocationFromProfile,
  describeFilters,
  filtersToSearch,
  hasActiveFilters,
  parseJobFilters,
  resolveFilters,
  resultsAnnouncement,
} from '../src/components/jobs/job-filters-model';

const parse = (search: string) => parseJobFilters(new URLSearchParams(search));

describe('WORK_MODE_OPTIONS', () => {
  it('starts with any and has no unknown', () => {
    expect(WORK_MODE_OPTIONS.map((o) => o.value)).toEqual(['any', 'remote', 'hybrid', 'onsite']);
  });
});

describe('buildRecommendationsQuery', () => {
  it('sends only user_id and limit without filters', () => {
    expect(buildRecommendationsQuery('u1').toString()).toBe('user_id=u1&limit=20');
    expect(buildRecommendationsQuery('u1', NO_FILTERS, 5).toString()).toBe('user_id=u1&limit=5');
  });
  it('adds a trimmed location', () => {
    expect(buildRecommendationsQuery('u1', { location: '  Berlin ', workMode: 'any' }).get('location')).toBe('Berlin');
  });
  it('omits a whitespace-only location', () => {
    expect(buildRecommendationsQuery('u1', { location: '   ', workMode: 'any' }).has('location')).toBe(false);
  });
  it('sets remote_type unless any', () => {
    expect(buildRecommendationsQuery('u1', { location: '', workMode: 'remote' }).get('remote_type')).toBe('remote');
    expect(buildRecommendationsQuery('u1', { location: '', workMode: 'any' }).has('remote_type')).toBe(false);
  });
  it('round-trips special characters', () => {
    const location = 'São Paulo, BR & "co" +1/%';
    const query = buildRecommendationsQuery('u1', { location, workMode: 'any' });
    expect(new URLSearchParams(query.toString()).get('location')).toBe(location);
  });
});

describe('parseJobFilters', () => {
  it('returns null when no params', () => {
    expect(parse('')).toBeNull();
    expect(parse('other=1')).toBeNull();
  });
  it('drops a bogus mode and unknown', () => {
    expect(parse('location=Paris&mode=bogus')).toEqual({ location: 'Paris', workMode: 'any' });
    expect(parse('mode=unknown')).toEqual({ location: '', workMode: 'any' });
  });
  it('trims and caps the location at 200', () => {
    expect(parse('location=%20%20Rome%20')?.location).toBe('Rome');
    expect(parse(`location=${'a'.repeat(300)}`)?.location).toHaveLength(200);
  });
  it('keeps a present-but-empty location as non-null', () => {
    expect(parse('location=')).toEqual({ location: '', workMode: 'any' });
  });
  it('reads a valid mode', () => {
    expect(parse('mode=hybrid')).toEqual({ location: '', workMode: 'hybrid' });
  });
});

describe('resolveFilters', () => {
  it('uses the profile location when the URL has nothing', () => {
    expect(resolveFilters(null, 'Berlin')).toEqual({ location: 'Berlin', workMode: 'any' });
  });
  it('lets the URL win, including an explicit empty location', () => {
    expect(resolveFilters({ location: 'Paris', workMode: 'remote' }, 'Berlin')).toEqual({ location: 'Paris', workMode: 'remote' });
    expect(resolveFilters({ location: '', workMode: 'any' }, 'Berlin').location).toBe('');
  });
});

describe('defaultLocationFromProfile', () => {
  it('handles missing data', () => {
    expect(defaultLocationFromProfile(null)).toBe('');
    expect(defaultLocationFromProfile(undefined)).toBe('');
    expect(defaultLocationFromProfile({})).toBe('');
    expect(defaultLocationFromProfile({ contact: { location: null } })).toBe('');
  });
  it('trims and caps', () => {
    expect(defaultLocationFromProfile({ contact: { location: ' Berlin, DE ' } })).toBe('Berlin, DE');
    expect(defaultLocationFromProfile({ contact: { location: 'x'.repeat(250) } })).toHaveLength(200);
  });
});

describe('filtersToSearch', () => {
  it('round-trips through parseJobFilters', () => {
    for (const f of [
      { location: 'Berlin, DE', workMode: 'remote' as const },
      { location: '', workMode: 'onsite' as const },
      { location: '', workMode: 'any' as const },
    ]) {
      expect(parse(filtersToSearch(f))).toEqual(f);
    }
  });
  it('keeps an explicit empty location so a default is not re-applied', () => {
    expect(filtersToSearch(NO_FILTERS)).toBe('location=');
  });
});

describe('describeFilters and hasActiveFilters', () => {
  it('describes filters', () => {
    expect(describeFilters({ location: 'Berlin', workMode: 'remote' })).toBe('in Berlin, Remote');
    expect(describeFilters({ location: 'Berlin', workMode: 'any' })).toBe('in Berlin');
    expect(describeFilters({ location: '', workMode: 'onsite' })).toBe('On-site');
    expect(describeFilters(NO_FILTERS)).toBe('');
  });
  it('detects active filters', () => {
    expect(hasActiveFilters(NO_FILTERS)).toBe(false);
    expect(hasActiveFilters({ location: '  ', workMode: 'any' })).toBe(false);
    expect(hasActiveFilters({ location: 'x', workMode: 'any' })).toBe(true);
    expect(hasActiveFilters({ location: '', workMode: 'hybrid' })).toBe(true);
  });
});

describe('resultsAnnouncement', () => {
  it('formats counts with and without filters', () => {
    expect(resultsAnnouncement(1, false, NO_FILTERS)).toBe('1 match');
    expect(resultsAnnouncement(3, false, NO_FILTERS)).toBe('3 matches');
    expect(resultsAnnouncement(20, true, { location: 'Berlin', workMode: 'remote' })).toBe('20+ matches in Berlin, Remote');
  });
});
