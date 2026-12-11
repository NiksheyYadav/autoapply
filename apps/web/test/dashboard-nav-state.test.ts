import { afterEach, describe, expect, it } from 'vitest';
import { DASHBOARD_NAV_ITEMS } from '../src/components/dashboard/nav-items';
import {
  FALLBACK_SECTION_LABEL,
  currentSection,
  firstName,
  initialsOf,
  isNavItemActive,
  type NavMatchItem,
} from '../src/components/dashboard/nav-state';

const OVERVIEW = { href: '/dashboard', exact: true };
const JOBS = { href: '/dashboard/jobs' };

/** Every page that exists under /dashboard, plus a detail route. */
const REAL_ROUTES = [
  '/dashboard',
  '/dashboard/resume',
  '/dashboard/jobs',
  '/dashboard/jobs/9b2f0c1e-1111-4111-8111-111111111111',
  '/dashboard/applications',
  '/dashboard/referrals',
  '/dashboard/messages',
  '/dashboard/settings',
];

function activeLabels(pathname: string): string[] {
  return DASHBOARD_NAV_ITEMS.filter((item) => isNavItemActive(pathname, item)).map((item) => item.label);
}

describe('isNavItemActive', () => {
  it('lights Overview only on exactly /dashboard', () => {
    expect(isNavItemActive('/dashboard', OVERVIEW)).toBe(true);
    expect(isNavItemActive('/dashboard/jobs', OVERVIEW)).toBe(false);
    expect(isNavItemActive('/dashboard/anything/else', OVERVIEW)).toBe(false);
    expect(isNavItemActive('/', OVERVIEW)).toBe(false);
  });

  it('lights a section for its own page and for pages beneath it', () => {
    expect(isNavItemActive('/dashboard/jobs', JOBS)).toBe(true);
    expect(isNavItemActive('/dashboard/jobs/abc', JOBS)).toBe(true);
    expect(isNavItemActive('/dashboard/jobs/abc/more', JOBS)).toBe(true);
  });

  it('respects the segment boundary: a longer sibling name is not the section', () => {
    expect(isNavItemActive('/dashboard/jobsx', JOBS)).toBe(false);
    expect(isNavItemActive('/dashboard/jobs-archive', JOBS)).toBe(false);
    expect(isNavItemActive('/dashboard/resumes', { href: '/dashboard/resume' })).toBe(false);
    expect(isNavItemActive('/dashboard', JOBS)).toBe(false);
  });

  it('ignores a trailing slash on either side', () => {
    expect(isNavItemActive('/dashboard/', OVERVIEW)).toBe(true);
    expect(isNavItemActive('/dashboard/jobs/', JOBS)).toBe(true);
    expect(isNavItemActive('/dashboard/jobs//', JOBS)).toBe(true);
    expect(isNavItemActive('/dashboard/jobs', { href: '/dashboard/jobs/' })).toBe(true);
    expect(isNavItemActive('/dashboard/jobs/abc/', JOBS)).toBe(true);
  });

  it('ignores a query string or hash if one reaches it', () => {
    expect(isNavItemActive('/dashboard?tab=1', OVERVIEW)).toBe(true);
    expect(isNavItemActive('/dashboard/jobs#top', JOBS)).toBe(true);
    expect(isNavItemActive('/dashboard/jobsx?next=/dashboard/jobs', JOBS)).toBe(false);
  });

  it('is false when there is no pathname', () => {
    expect(isNavItemActive(null, OVERVIEW)).toBe(false);
    expect(isNavItemActive(undefined, JOBS)).toBe(false);
    expect(isNavItemActive('', JOBS)).toBe(false);
  });

  it.each(REAL_ROUTES)('exactly one real nav item is active on %s', (pathname) => {
    expect(activeLabels(pathname)).toHaveLength(1);
  });

  it('picks the expected item for each real route', () => {
    expect(activeLabels('/dashboard')).toEqual(['Overview']);
    expect(activeLabels('/dashboard/jobs/9b2f0c1e-1111-4111-8111-111111111111')).toEqual(['Jobs']);
    expect(activeLabels('/dashboard/settings')).toEqual(['Your data']);
  });

  it('lights nothing for a path outside the dashboard', () => {
    expect(activeLabels('/login')).toEqual([]);
    expect(activeLabels('/dashboardx')).toEqual([]);
  });
});

describe('currentSection', () => {
  it('names the section for each real route', () => {
    expect(currentSection('/dashboard', DASHBOARD_NAV_ITEMS)).toBe('Overview');
    expect(currentSection('/dashboard/resume', DASHBOARD_NAV_ITEMS)).toBe('Resume');
    expect(currentSection('/dashboard/jobs/abc', DASHBOARD_NAV_ITEMS)).toBe('Jobs');
    expect(currentSection('/dashboard/applications/', DASHBOARD_NAV_ITEMS)).toBe('Applications');
    expect(currentSection('/dashboard/settings', DASHBOARD_NAV_ITEMS)).toBe('Your data');
  });

  it('falls back to "Dashboard" for an unknown path or a missing one', () => {
    expect(FALLBACK_SECTION_LABEL).toBe('Dashboard');
    expect(currentSection('/dashboard/somewhere-new', DASHBOARD_NAV_ITEMS)).toBe('Dashboard');
    expect(currentSection('/login', DASHBOARD_NAV_ITEMS)).toBe('Dashboard');
    expect(currentSection(null, DASHBOARD_NAV_ITEMS)).toBe('Dashboard');
    expect(currentSection('/dashboard/jobs', [])).toBe('Dashboard');
  });

  it('prefers the most specific item when two overlap', () => {
    const items: NavMatchItem[] = [
      { href: '/dashboard/jobs', label: 'Jobs' },
      { href: '/dashboard/jobs/saved', label: 'Saved jobs' },
    ];
    expect(currentSection('/dashboard/jobs/saved/1', items)).toBe('Saved jobs');
    expect(currentSection('/dashboard/jobs/other', items)).toBe('Jobs');
  });
});

describe('initialsOf', () => {
  it('takes the first and last word', () => {
    expect(initialsOf('Asha Verma')).toBe('AV');
    expect(initialsOf('asha verma')).toBe('AV');
    expect(initialsOf('Mary Jane Watson')).toBe('MW');
  });

  it('gives one letter for a one-word name', () => {
    expect(initialsOf('Asha')).toBe('A');
    expect(initialsOf('madonna')).toBe('M');
  });

  it('copes with extra whitespace', () => {
    expect(initialsOf('   Asha   Verma  ')).toBe('AV');
    expect(initialsOf('Asha\tVerma\n')).toBe('AV');
    expect(initialsOf('   ')).toBe('');
  });

  it('is empty when there is no name', () => {
    expect(initialsOf('')).toBe('');
    expect(initialsOf(null)).toBe('');
    expect(initialsOf(undefined)).toBe('');
  });

  it('works for non-Latin names and does not split a character', () => {
    expect(initialsOf('田中 太郎')).toBe('田太');
    expect(initialsOf('田中太郎')).toBe('田');
    expect(initialsOf('Владимир Путин')).toBe('ВП');
    expect(initialsOf('محمد علي')).toBe('مع');
    // "e" + combining acute accent is one letter to the reader, so both code points stay together.
    expect(initialsOf('élise Martin')).toBe('ÉM');
    // An astral character (a surrogate pair) is not cut in half.
    expect(initialsOf('𠮷野 家')).toBe('𠮷家');
  });
});

describe('initialsOf without Intl.Segmenter', () => {
  // Older browsers (for example Firefox before 125) have no Intl.Segmenter; the shell must still render.
  const original = Object.getOwnPropertyDescriptor(Intl, 'Segmenter');

  function removeSegmenter() {
    Object.defineProperty(Intl, 'Segmenter', { value: undefined, writable: true, configurable: true });
  }

  afterEach(() => {
    if (original) Object.defineProperty(Intl, 'Segmenter', original);
  });

  it('does not throw and still gives the first and last initial', () => {
    removeSegmenter();
    expect(Intl.Segmenter).toBeUndefined();
    expect(() => initialsOf('Asha Verma')).not.toThrow();
    expect(initialsOf('Asha Verma')).toBe('AV');
    expect(initialsOf('  mary   jane  watson ')).toBe('MW');
    expect(initialsOf('Asha')).toBe('A');
    expect(initialsOf('')).toBe('');
    expect(initialsOf(null)).toBe('');
  });

  it('keeps non-Latin and astral characters whole by falling back to the first code point', () => {
    removeSegmenter();
    expect(initialsOf('田中 太郎')).toBe('田太');
    expect(initialsOf('Владимир Путин')).toBe('ВП');
    expect(initialsOf('𠮷野 家')).toBe('𠮷家');
  });

  it('only loses the combining mark of a decomposed accented letter', () => {
    removeSegmenter();
    expect(initialsOf('e\u0301lise Martin')).toBe('EM');
  });

  // Runs last in this block, after the tests above removed the segmenter and afterEach restored it.
  it('leaves the segmenter restored for every other test', () => {
    expect(typeof Intl.Segmenter).toBe('function');
    expect(initialsOf('e\u0301lise Martin')).toBe('E\u0301M');
  });
});

describe('firstName', () => {
  it('returns the first word', () => {
    expect(firstName('Asha Verma')).toBe('Asha');
    expect(firstName('Asha')).toBe('Asha');
    expect(firstName('Mary Jane Watson')).toBe('Mary');
  });

  it('ignores surrounding and repeated whitespace', () => {
    expect(firstName('   Asha   Verma ')).toBe('Asha');
    expect(firstName('\tAsha')).toBe('Asha');
  });

  it('is empty when there is no name', () => {
    expect(firstName('')).toBe('');
    expect(firstName('   ')).toBe('');
    expect(firstName(null)).toBe('');
    expect(firstName(undefined)).toBe('');
  });

  it('works for non-Latin names', () => {
    expect(firstName('田中 太郎')).toBe('田中');
    expect(firstName('Владимир Путин')).toBe('Владимир');
  });
});
