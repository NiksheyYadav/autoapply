import { describe, expect, it } from 'vitest';
import { toJobCardDisplay, type JobCardJob } from '../src/components/jobs/jobs-list-model';

function job(overrides: Partial<JobCardJob> = {}): JobCardJob {
  return {
    title: 'Backend Engineer',
    company_name: 'Acme',
    location: 'Berlin',
    remote_type: 'remote',
    skills: ['TypeScript', 'SQL'],
    ...overrides,
  };
}

describe('toJobCardDisplay', () => {
  it('shows employer, location and a readable work arrangement for a full job', () => {
    const display = toJobCardDisplay({ job: job(), score: 0.82, reasons: ['Skills overlap'] });
    expect(display.title).toBe('Backend Engineer');
    expect(display.employer).toBe('Acme');
    expect(display.metaLine).toBe('Berlin · Remote');
    expect(display.percent).toBe(82);
    expect(display.percentLabel).toBe('Match score 82 percent');
    expect(display.reasons).toEqual(['Skills overlap']);
    expect(display.skills).toEqual(['TypeScript', 'SQL']);
    expect(display.extraSkills).toBe(0);
  });

  it('has no employer when the company is missing or blank', () => {
    expect(toJobCardDisplay({ job: job({ company_name: undefined }), score: 0.5, reasons: [] }).employer).toBeNull();
    expect(toJobCardDisplay({ job: job({ company_name: null }), score: 0.5, reasons: [] }).employer).toBeNull();
    expect(toJobCardDisplay({ job: job({ company_name: '   ' }), score: 0.5, reasons: [] }).employer).toBeNull();
  });

  it('says the location is unspecified when it is null or blank', () => {
    expect(toJobCardDisplay({ job: job({ location: null }), score: 0.5, reasons: [] }).metaLine).toBe(
      'Location unspecified · Remote',
    );
    expect(toJobCardDisplay({ job: job({ location: ' ' }), score: 0.5, reasons: [] }).metaLine).toBe(
      'Location unspecified · Remote',
    );
  });

  it.each([[Number.NaN], [undefined], [null], ['0.8'], [Number.POSITIVE_INFINITY]])(
    'has no percent for the score %j',
    (score) => {
      const display = toJobCardDisplay({ job: job(), score, reasons: [] });
      expect(display.percent).toBeNull();
      expect(display.percentLabel).toBe('Match score unavailable');
    },
  );

  it('clamps an out-of-range finite score to 0-100', () => {
    expect(toJobCardDisplay({ job: job(), score: 1.4, reasons: [] }).percent).toBe(100);
    expect(toJobCardDisplay({ job: job(), score: -0.2, reasons: [] }).percent).toBe(0);
  });

  it('keeps only the first two reasons', () => {
    const display = toJobCardDisplay({ job: job(), score: 0.5, reasons: ['a', 'b', 'c', 'd'] });
    expect(display.reasons).toEqual(['a', 'b']);
  });

  it('shows six skills and counts the rest', () => {
    const skills = Array.from({ length: 9 }, (_, i) => `skill-${i}`);
    const display = toJobCardDisplay({ job: job({ skills }), score: 0.5, reasons: [] });
    expect(display.skills).toEqual(skills.slice(0, 6));
    expect(display.extraSkills).toBe(3);
  });

  it('handles empty reasons and skills', () => {
    const display = toJobCardDisplay({ job: job({ skills: [] }), score: 0.5, reasons: [] });
    expect(display.reasons).toEqual([]);
    expect(display.skills).toEqual([]);
    expect(display.extraSkills).toBe(0);
  });

  it('passes an unknown remote type through without throwing', () => {
    const odd = job({ remote_type: 'office_flex' as JobCardJob['remote_type'] });
    expect(toJobCardDisplay({ job: odd, score: 0.5, reasons: [] }).metaLine).toBe('Berlin · office flex');
  });

  it('never shows the raw "unknown" remote type', () => {
    const display = toJobCardDisplay({ job: job({ remote_type: 'unknown' }), score: 0.5, reasons: [] });
    expect(display.metaLine).toBe('Berlin · Work arrangement not stated');
  });
});
