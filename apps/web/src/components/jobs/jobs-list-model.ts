import type { Job } from '@atlas/types';
import { employerName, matchPercent, remoteTypeLabel } from './job-view-model';

/**
 * Pure view logic for a card on the job matches page. No React, so it is unit
 * tested directly.
 */

/** Reasons shown on a card; the job page has the full list. */
export const MAX_CARD_REASONS = 2;
/** Skill badges shown on a card; the rest collapse into a "+N" badge. */
export const MAX_CARD_SKILLS = 6;

export type JobCardJob = Pick<Job, 'title' | 'location' | 'remote_type' | 'skills' | 'company_name'>;

export interface JobCardInput {
  job: JobCardJob;
  score: unknown;
  reasons: readonly string[];
}

export interface JobCardDisplay {
  title: string;
  employer: string | null;
  /** "Location unspecified · Remote". */
  metaLine: string;
  /** Whole percent, or null when the score is not a finite number. */
  percent: number | null;
  /** Accessible name for the score ring. */
  percentLabel: string;
  reasons: string[];
  skills: string[];
  /** How many skills are hidden; drives the "+N" badge. */
  extraSkills: number;
}

export function toJobCardDisplay({ job, score, reasons }: JobCardInput): JobCardDisplay {
  const percent = matchPercent(score);
  const location = job.location?.trim() || 'Location unspecified';
  const skills = job.skills ?? [];
  return {
    title: job.title,
    employer: employerName(job),
    metaLine: `${location} · ${remoteTypeLabel(job.remote_type)}`,
    percent,
    percentLabel: percent === null ? 'Match score unavailable' : `Match score ${percent} percent`,
    reasons: reasons.slice(0, MAX_CARD_REASONS),
    skills: skills.slice(0, MAX_CARD_SKILLS),
    extraSkills: Math.max(0, skills.length - MAX_CARD_SKILLS),
  };
}
