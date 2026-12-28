import { NoObjectGeneratedError } from 'ai';
import { checkRateLimit } from '@/lib/rate-limit';

const COURSE_TRIES = { maxRequests: 10, windowMs: 10 * 60_000 };

export const COURSE_MAX_OUTPUT_TOKENS = 32_000;
/** About one short module. With less there is no course to expect. */
export const COURSE_MIN_OUTPUT_TOKENS = 1_000;
export const COURSE_AI_TIMEOUT_MS = 120_000;

/** Counts one try for this person. Returns the seconds to wait, or null. */
export async function takeCourseTry(userId: string): Promise<string | null> {
  const result = await checkRateLimit(
    `teach:course-generation:user:${userId}`,
    COURSE_TRIES
  );
  return 'allowed' in result
    ? null
    : (result.headers.get('Retry-After') ?? '600');
}

/** The answer was cut off at the token limit or did not arrive in time. */
export function isCourseTooLong(error: unknown, signal: AbortSignal) {
  return (
    signal.aborted ||
    (NoObjectGeneratedError.isInstance(error) &&
      error.finishReason === 'length')
  );
}
