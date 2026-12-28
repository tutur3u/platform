import { InternalApiError } from '@tuturuuu/internal-api';

const KEY_BY_CODE = {
  COURSE_CREDITS_INSUFFICIENT: 'errors.notEnoughCredits',
  COURSE_FILE_NOT_READ: 'errors.fileNotRead',
  COURSE_NOT_CREATED: 'errors.notCreated',
  COURSE_TOO_LONG: 'errors.tooLong',
  COURSE_TOO_MANY_TRIES: 'errors.tooManyTries',
  RATE_LIMIT_EXCEEDED: 'errors.tooManyTries',
  ai_consent_required: 'errors.consentNeeded',
} as const;

/** The `teachModules.aiGenerate` text for a failed course generation. */
export function courseGenerationErrorKey(error: unknown) {
  if (error instanceof InternalApiError) {
    if (error.code && error.code in KEY_BY_CODE) {
      return KEY_BY_CODE[error.code as keyof typeof KEY_BY_CODE];
    }
    // A guard in front of the route refuses for other reasons than permission.
    if (error.status === 403 && !error.code && !error.guardReason) {
      return 'errors.notAllowed';
    }
    // Refused before any work started.
    if (error.status < 500) return 'errors.notCreated';
  }
  // Without the route's own answer the course may still have been saved.
  return 'errors.unknownOutcome';
}
