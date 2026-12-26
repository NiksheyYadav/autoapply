/** Pure view logic for a card on the referrals page. */

/** "87% relevant", or "Relevance unknown" when the score is missing or not a number. */
export function relevanceLabel(score: number | null | undefined): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) return 'Relevance unknown';
  const percent = Math.round(Math.min(1, Math.max(0, score)) * 100);
  return `${percent}% relevant`;
}

/** "Title at Company", with "Role unknown" standing in for a missing title. */
export function contactLine(
  contact: { title?: string | null },
  company: { name: string },
): string {
  const title = contact.title?.trim() || 'Role unknown';
  return `${title} at ${company.name}`;
}
