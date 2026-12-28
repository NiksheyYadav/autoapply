import { describe, expect, it } from 'vitest';
import {
  DELETED_ITEMS,
  deleteButtonLabel,
  downloadButtonLabel,
  failedFilesMessage,
  isDeleteDisabled,
} from '../src/components/settings/settings-model';

describe('failedFilesMessage', () => {
  it('uses the singular for one file', () => {
    expect(failedFilesMessage(1)).toBe('1 uploaded resume file could not be removed from storage automatically.');
  });
  it('uses the plural for two files', () => {
    expect(failedFilesMessage(2)).toBe('2 uploaded resume files could not be removed from storage automatically.');
  });
  it('uses the plural for zero', () => {
    expect(failedFilesMessage(0)).toBe('0 uploaded resume files could not be removed from storage automatically.');
  });
});

describe('isDeleteDisabled', () => {
  const bools = [false, true];
  for (const hasToken of bools) {
    for (const confirmed of bools) {
      for (const removing of bools) {
        it(`hasToken=${hasToken} confirmed=${confirmed} removing=${removing}`, () => {
          const enabled = hasToken && confirmed && !removing;
          expect(isDeleteDisabled({ hasToken, confirmed, removing })).toBe(!enabled);
        });
      }
    }
  }
});

describe('button labels', () => {
  it('download label reflects the phase', () => {
    expect(downloadButtonLabel('working')).toBe('Preparing…');
    expect(downloadButtonLabel('idle')).toBe('Download my data');
    expect(downloadButtonLabel('done')).toBe('Download my data');
    expect(downloadButtonLabel('error')).toBe('Download my data');
  });
  it('delete label reflects removing', () => {
    expect(deleteButtonLabel(true)).toBe('Deleting…');
    expect(deleteButtonLabel(false)).toBe('Delete my account');
  });
});

describe('DELETED_ITEMS', () => {
  it('is non-empty with no duplicates or blanks', () => {
    expect(DELETED_ITEMS.length).toBeGreaterThan(0);
    expect(new Set(DELETED_ITEMS).size).toBe(DELETED_ITEMS.length);
    for (const item of DELETED_ITEMS) expect(item.trim()).not.toBe('');
  });
});
