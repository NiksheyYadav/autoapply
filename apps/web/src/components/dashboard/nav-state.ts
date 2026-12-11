/**
 * Pure helpers behind the dashboard sidebar, drawer and topbar. Kept free of
 * React, icons and the `@/` alias so they run (and are tested) in plain Node.
 */

/** What the helpers need from a nav item; `DashboardNavItem` satisfies it. */
export interface NavMatchItem {
  href: string;
  label: string;
  /** Match the path exactly (the Overview entry), instead of the path and anything beneath it. */
  exact?: boolean;
}

/**
 * The keyboard focus ring for links and buttons on the nav surfaces (sidebar
 * and drawer, both on the raised canvas). Same ring tokens as `Button`, so
 * focus looks identical across the dashboard.
 */
export const NAV_FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-canvas-raised)]';

/** Shown when the current path belongs to no nav item. */
export const FALLBACK_SECTION_LABEL = 'Dashboard';

/** Drops any query or hash and every trailing slash, so `/dashboard/jobs/` and `/dashboard/jobs` compare equal. */
function normalisePath(path: string): string {
  const withoutSuffix = path.split(/[?#]/)[0] ?? '';
  const trimmed = withoutSuffix.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/**
 * Whether `pathname` is inside the nav item. A non-exact item matches its own
 * path and anything *beneath* it, on a segment boundary: `/dashboard/jobs/abc`
 * belongs to Jobs, `/dashboard/jobsx` does not.
 */
export function isNavItemActive(
  pathname: string | null | undefined,
  item: Pick<NavMatchItem, 'href' | 'exact'>,
): boolean {
  if (!pathname) return false;
  const path = normalisePath(pathname);
  const href = normalisePath(item.href);
  if (item.exact) return path === href;
  return path === href || path.startsWith(`${href}/`);
}

/** The label of the nav item the user is in; the most specific match wins. */
export function currentSection(pathname: string | null | undefined, items: readonly NavMatchItem[]): string {
  let best: NavMatchItem | null = null;
  for (const item of items) {
    if (!isNavItemActive(pathname, item)) continue;
    if (best === null || normalisePath(item.href).length > normalisePath(best.href).length) best = item;
  }
  return best?.label ?? FALLBACK_SECTION_LABEL;
}

function words(name: string | null | undefined): string[] {
  return (name ?? '').split(/\s+/u).filter((word) => word.length > 0);
}

/**
 * The first user-perceived character (so an accented or emoji letter is not cut
 * in half), upper-cased. `Intl.Segmenter` is missing from older browsers (for
 * example Firefox before 125) and this runs while the shell renders, so without
 * it we fall back to the first code point: still right for every name except
 * one that starts with a base letter plus a combining mark.
 */
function leadingCharacter(word: string): string {
  const upper = word.toUpperCase();
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(upper);
    const first = segments[Symbol.iterator]().next();
    return first.done ? '' : first.value.segment;
  }
  return Array.from(upper)[0] ?? '';
}

/**
 * Up to two initials for the account badge: the first letter of the first and
 * last word, or one letter for a single word. Empty when there is no name, so
 * the caller picks its own fallback.
 */
export function initialsOf(name: string | null | undefined): string {
  const parts = words(name);
  const first = parts[0];
  if (first === undefined) return '';
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return leadingCharacter(first) + (last === undefined ? '' : leadingCharacter(last));
}

/** The first word of a name, or an empty string. */
export function firstName(name: string | null | undefined): string {
  return words(name)[0] ?? '';
}
