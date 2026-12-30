/** Extracts a safe, single-line server/client error message with fallback. */
export function extractSafeErrorMessage(
  error: unknown,
  fallback: string
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'object' &&
          error !== null &&
          'message' in error &&
          typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : null;
  if (!raw) return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (cleaned.length === 0 || cleaned.length > 240) return fallback;
  return cleaned;
}
