/**
 * Pure logic for the mobile navigation drawer, kept out of the component so it
 * is unit tested (the repo has no DOM test library).
 */

export type DrawerCloseReason = 'escape' | 'close-button' | 'backdrop' | 'navigation' | 'viewport-widened';

/**
 * Where focus goes after the drawer closes. Following a link means the user
 * wants the new page, so focus goes to the main content; every other way of
 * closing returns focus to the button that opened the drawer.
 */
export function focusTargetAfterClose(reason: DrawerCloseReason): 'main' | 'trigger' {
  return reason === 'navigation' ? 'main' : 'trigger';
}

/** The inline styles the scroll lock touches. An empty string means "not set inline". */
export interface InlineScrollStyles {
  overflow: string;
  paddingRight: string;
}

export interface ScrollLockPatch {
  apply: InlineScrollStyles;
  restore: InlineScrollStyles;
}

/**
 * Styles to set on <body> while the drawer is open, and the exact inline
 * values to put back afterwards. Hiding overflow removes the scrollbar and
 * shifts the page sideways, so the scrollbar's width is added as padding; a
 * width of zero or less (overlay scrollbars, bad measurements) adds none.
 * `current` must be the values read before locking: the caller keeps `restore`
 * from the first lock, so a second apply cannot overwrite the originals.
 */
export function scrollLockPatch(open: boolean, current: InlineScrollStyles, scrollbarWidth: number): ScrollLockPatch {
  const restore = { overflow: current.overflow, paddingRight: current.paddingRight };
  if (!open) return { apply: restore, restore };
  const width = Number.isFinite(scrollbarWidth) && scrollbarWidth > 0 ? Math.round(scrollbarWidth) : 0;
  return {
    apply: { overflow: 'hidden', paddingRight: width > 0 ? `${width}px` : current.paddingRight },
    restore,
  };
}
