import { databaseErrorCode } from '@tuturuuu/ai/request-error-metadata';
import { NextResponse } from 'next/server';

const FAILURES = {
  COURSE_CREDITS_INSUFFICIENT: {
    message:
      "You don't have enough AI credits to create this course. You weren't charged.",
    status: 403,
  },
  COURSE_FILE_NOT_READ: {
    message:
      "We couldn't read this file. You weren't charged. Please try another file, or try again in a few minutes.",
    status: 500,
  },
  COURSE_NOT_CREATED: {
    message:
      "We couldn't create the course. You weren't charged. Please try again in a few minutes.",
    status: 500,
  },
  COURSE_TOO_LONG: {
    message:
      "The course from this file got too long or took too long to create. You weren't charged. Please try a shorter file.",
    status: 422,
  },
  COURSE_TOO_MANY_TRIES: {
    message:
      "You've tried this too often in the last 10 minutes. You weren't charged. Please wait a few minutes and try again.",
    status: 429,
  },
} as const;

export type CourseFailureCode = keyof typeof FAILURES;

/** Clients translate `code`; `message` is the plain English sentence. */
export function courseFailure(
  code: CourseFailureCode,
  headers?: Record<string, string>
) {
  const { message, status } = FAILURES[code];
  return NextResponse.json(
    { code, error: message, message },
    { headers, status }
  );
}

/** Provider and database errors can quote the document, so only codes are logged. */
export function logCourseFailure(step: string, error?: unknown) {
  const code =
    error && typeof error === 'object' && 'code' in error ? error.code : null;
  console.error('Failed to generate course', {
    code: databaseErrorCode(code),
    errorName: error instanceof Error ? 'Error' : 'UnknownError',
    step,
  });
}
