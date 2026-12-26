import { InternalApiError } from '@tuturuuu/internal-api';

const KEY_BY_CODE = {
  COURSE_CREDITS_INSUFFICIENT: 'errors.notEnoughCredits',
  COURSE_FILE_NOT_READ: 'errors.fileNotRead',
  COURSE_NOT_CREATED: 'errors.notCreated',
} as const;

/** The `teachModules.aiGenerate` text for a failed course generation. */
export function courseGenerationErrorKey(error: unknown) {
  if (error instanceof InternalApiError) {
    if (error.code && error.code in KEY_BY_CODE) {
      return KEY_BY_CODE[error.code as keyof typeof KEY_BY_CODE];
    }
    // Refused before any work started.
    if (error.status < 500) return 'errors.notCreated';
  }
  // Without the route's own answer the course may still have been saved.
  return 'errors.unknownOutcome';
}
