/** Pure copy and state helpers for the "Your data" settings page. */

export const DELETED_ITEMS: readonly string[] = [
  'Your profile and your sign-in account.',
  'Your resumes: the parsed text and profile, and the uploaded files.',
  'Your applications and their history.',
  'Your messages and drafts.',
  'Your job match scores and activity records.',
  'Your organization memberships and student records. A personal workspace you are the only member of is deleted with them.',
];

/** Notice shown when the account is gone but some stored resume files could not be removed. */
export function failedFilesMessage(failedFiles: number): string {
  return failedFiles === 1
    ? '1 uploaded resume file could not be removed from storage automatically.'
    : `${failedFiles} uploaded resume files could not be removed from storage automatically.`;
}

export function downloadButtonLabel(phase: 'idle' | 'working' | 'done' | 'error'): string {
  return phase === 'working' ? 'Preparing…' : 'Download my data';
}

export function deleteButtonLabel(removing: boolean): string {
  return removing ? 'Deleting…' : 'Delete my account';
}

export function isDeleteDisabled({
  hasToken,
  confirmed,
  removing,
}: {
  hasToken: boolean;
  confirmed: boolean;
  removing: boolean;
}): boolean {
  return !hasToken || !confirmed || removing;
}
