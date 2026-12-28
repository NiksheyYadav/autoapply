/** The error digest Next.js attaches to server-side errors, trimmed; null when there is none worth showing. */
export function errorReference(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const digest = (error as { digest?: unknown }).digest;
  if (typeof digest !== 'string') return null;
  const trimmed = digest.trim();
  return trimmed === '' ? null : trimmed;
}
