import { describe, expect, it } from 'vitest';
import { contactLine, relevanceLabel } from '../src/components/dashboard/referral-card-model';

describe('relevanceLabel', () => {
  it('rounds a 0-1 score to a whole percent', () => {
    expect(relevanceLabel(0.874)).toBe('87% relevant');
    expect(relevanceLabel(0)).toBe('0% relevant');
    expect(relevanceLabel(1)).toBe('100% relevant');
  });

  it('is unknown for null, undefined and NaN', () => {
    expect(relevanceLabel(null)).toBe('Relevance unknown');
    expect(relevanceLabel(undefined)).toBe('Relevance unknown');
    expect(relevanceLabel(Number.NaN)).toBe('Relevance unknown');
    expect(relevanceLabel(Number.POSITIVE_INFINITY)).toBe('Relevance unknown');
  });

  it('clamps out-of-range scores', () => {
    expect(relevanceLabel(1.4)).toBe('100% relevant');
    expect(relevanceLabel(-0.2)).toBe('0% relevant');
  });
});

describe('contactLine', () => {
  it('joins the title and company', () => {
    expect(contactLine({ title: 'Engineering Manager' }, { name: 'Acme' })).toBe('Engineering Manager at Acme');
  });

  it('falls back when the title is missing or blank', () => {
    expect(contactLine({ title: null }, { name: 'Acme' })).toBe('Role unknown at Acme');
    expect(contactLine({}, { name: 'Acme' })).toBe('Role unknown at Acme');
    expect(contactLine({ title: '  ' }, { name: 'Acme' })).toBe('Role unknown at Acme');
  });
});
