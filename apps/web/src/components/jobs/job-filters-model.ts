import type { RemoteType } from '@atlas/types';
import { formatCountLabel } from '../dashboard/overview-model';

/**
 * Job match filters. Pure helpers, no React. The state lives in the page URL
 * only (`?location=...&mode=...`); nothing is stored in a database or browser
 * storage. There is no title or keyword search: the recommendations query has
 * no `q` parameter.
 */

export type WorkModeFilter = 'any' | Exclude<RemoteType, 'unknown'>;

export const WORK_MODE_OPTIONS: readonly { value: WorkModeFilter; label: string }[] = [
  { value: 'any', label: 'Any work mode' },
  { value: 'remote', label: 'Remote' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'On-site' },
];

export const MAX_LOCATION_LENGTH = 200;

export interface JobFilters {
  location: string;
  workMode: WorkModeFilter;
}

export const NO_FILTERS: JobFilters = { location: '', workMode: 'any' };

const MODE_VALUES: readonly string[] = WORK_MODE_OPTIONS.map((option) => option.value);

function isWorkMode(value: string | null): value is WorkModeFilter {
  return value !== null && MODE_VALUES.includes(value);
}

/**
 * Reads filters from the URL. Null when neither parameter is present, so the
 * caller can tell "nothing chosen" (apply the profile default) from "chosen
 * empty" (`?location=` clears the default and stays empty).
 */
export function parseJobFilters(params: { get(name: string): string | null }): JobFilters | null {
  const rawLocation = params.get('location');
  const rawMode = params.get('mode');
  if (rawLocation === null && rawMode === null) return null;
  return {
    location: (rawLocation ?? '').trim().slice(0, MAX_LOCATION_LENGTH).trim(),
    workMode: isWorkMode(rawMode) ? rawMode : 'any',
  };
}

interface ProfileLocationSource {
  contact?: { location?: string | null } | null;
}

export function defaultLocationFromProfile(profile: ProfileLocationSource | null | undefined): string {
  const location = profile?.contact?.location;
  return typeof location === 'string' ? location.trim().slice(0, MAX_LOCATION_LENGTH).trim() : '';
}

/** URL wins; an explicit empty location in the URL does not re-default. */
export function resolveFilters(fromUrl: JobFilters | null, profileLocation: string): JobFilters {
  return fromUrl ?? { location: profileLocation, workMode: 'any' };
}

export function buildRecommendationsQuery(userId: string, filters?: JobFilters, limit = 20): URLSearchParams {
  const query = new URLSearchParams({ user_id: userId, limit: String(limit) });
  const location = filters?.location.trim() ?? '';
  if (location) query.set('location', location);
  if (filters && filters.workMode !== 'any') query.set('remote_type', filters.workMode);
  return query;
}

/** The URL search string (no leading "?") for the page; empty when nothing to say. */
export function filtersToSearch(filters: JobFilters): string {
  const params = new URLSearchParams();
  const location = filters.location.trim();
  // `location` is always written, even when empty: its presence is what tells
  // the page the user chose these filters, so a cleared location is not
  // re-filled from the resume.
  params.set('location', location);
  if (filters.workMode !== 'any') params.set('mode', filters.workMode);
  return params.toString();
}

export function hasActiveFilters(filters: JobFilters): boolean {
  return filters.location.trim() !== '' || filters.workMode !== 'any';
}

function workModeLabel(mode: WorkModeFilter): string {
  return WORK_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? '';
}

/** For example "in Berlin, Remote". Empty when no filter is active. */
export function describeFilters(filters: JobFilters): string {
  const parts: string[] = [];
  const location = filters.location.trim();
  if (location) parts.push(`in ${location}`);
  if (filters.workMode !== 'any') parts.push(workModeLabel(filters.workMode));
  return parts.join(', ');
}

export function resultsAnnouncement(count: number, hasMore: boolean, filters: JobFilters): string {
  const label = formatCountLabel(count, hasMore, 'match', 'matches');
  const described = describeFilters(filters);
  return described ? `${label} ${described}` : label;
}
