import { describe, expect, it } from 'vitest';
import { errorReference } from '../src/components/dashboard/error-model';

describe('errorReference', () => {
  it('returns the digest when present', () => {
    expect(errorReference({ digest: 'abc123' })).toBe('abc123');
  });
  it('trims surrounding whitespace', () => {
    expect(errorReference({ digest: '  abc123 \n' })).toBe('abc123');
  });
  it('returns null when missing', () => {
    expect(errorReference(new Error('boom'))).toBeNull();
    expect(errorReference({})).toBeNull();
    expect(errorReference(undefined)).toBeNull();
    expect(errorReference(null)).toBeNull();
  });
  it('returns null for blank or whitespace digests', () => {
    expect(errorReference({ digest: '' })).toBeNull();
    expect(errorReference({ digest: '   \t' })).toBeNull();
  });
  it('returns null for non-string digests', () => {
    expect(errorReference({ digest: 42 })).toBeNull();
    expect(errorReference({ digest: { a: 1 } })).toBeNull();
    expect(errorReference('digest')).toBeNull();
  });
});
