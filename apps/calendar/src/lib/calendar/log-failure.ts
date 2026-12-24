import { errorCodes } from '@tuturuuu/utils/log-sanitizer';

/** Logs a failed Calendar step with the codes of its error. */
export function logCalendarFailure(
  message: string,
  error: unknown,
  context: Record<string, string | undefined>
) {
  console.error(message, { ...context, ...errorCodes(error) });
}
