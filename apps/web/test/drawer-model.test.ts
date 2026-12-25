import { describe, expect, it } from 'vitest';
import { focusTargetAfterClose, scrollLockPatch, type DrawerCloseReason } from '../src/components/dashboard/drawer-model';

describe('focusTargetAfterClose', () => {
  it('sends focus to the main content after following a link', () => {
    expect(focusTargetAfterClose('navigation')).toBe('main');
  });

  it.each<DrawerCloseReason>(['escape', 'close-button', 'backdrop', 'viewport-widened'])(
    'returns focus to the trigger after %s',
    (reason) => {
      expect(focusTargetAfterClose(reason)).toBe('trigger');
    },
  );
});

describe('scrollLockPatch', () => {
  const none = { overflow: '', paddingRight: '' };

  it('hides overflow and pads by the scrollbar width, restoring the empty originals', () => {
    const patch = scrollLockPatch(true, none, 15);
    expect(patch.apply).toEqual({ overflow: 'hidden', paddingRight: '15px' });
    expect(patch.restore).toEqual(none);
  });

  it('restores existing inline values exactly', () => {
    const original = { overflow: 'scroll', paddingRight: '4px' };
    expect(scrollLockPatch(true, original, 12).restore).toEqual(original);
  });

  it.each([[0], [-5], [Number.NaN]])('adds no padding for a scrollbar width of %s', (width) => {
    const patch = scrollLockPatch(true, none, width);
    expect(patch.apply).toEqual({ overflow: 'hidden', paddingRight: '' });
  });

  it('applying the same patch twice still restores the originals', () => {
    const body = { overflow: 'auto', paddingRight: '2px' };
    const patch = scrollLockPatch(true, body, 15);
    const style = { ...body };
    Object.assign(style, patch.apply);
    Object.assign(style, patch.apply);
    Object.assign(style, patch.restore);
    expect(style).toEqual(body);
  });

  it('when closed, applying leaves the styles as they are', () => {
    const original = { overflow: 'auto', paddingRight: '2px' };
    const patch = scrollLockPatch(false, original, 15);
    expect(patch.apply).toEqual(original);
    expect(patch.restore).toEqual(original);
  });
});
