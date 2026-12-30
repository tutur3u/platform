import { NextResponse } from 'next/server';

const STATUS = {
  invalid: 400,
  too_new: 400,
  unauthorized: 401,
  second_step_required: 403,
  cross_site: 403,
  not_found: 404,
  different: 409,
  in_trash: 409,
  not_in_trash: 409,
  newer: 409,
  full: 409,
  erased: 410,
  too_large: 413,
  not_webp: 415,
  photos_missing: 422,
  wrong_photo: 422,
  too_many_requests: 429,
  not_ready: 503,
  try_again: 503,
} as const;
export type VisionCode = keyof typeof STATUS;

/**
 * What the app may know of a refusal. A 5xx has no clear answer, so the app looks
 * again before it goes on. Everything else is a clear no.
 * The app has the words for the person.
 */
export class VisionError extends Error {
  constructor(
    readonly code: VisionCode,
    readonly more: {
      revision?: number;
      photos?: string[];
      retryAfter?: number;
    } = {}
  ) {
    super(code);
  }
}

export const PRIVATE = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

export const visionJson = (value: unknown) =>
  NextResponse.json(value, { headers: PRIVATE });

export function visionRefusal(error: unknown): NextResponse {
  let refused: VisionError;
  if (error instanceof VisionError) refused = error;
  else {
    // Never the message: it could hold a title, a text or a file name.
    const code = (error as { code?: unknown } | null)?.code;
    console.error('Vision board request failed', {
      name: error instanceof Error ? error.name : 'unknown',
      code: typeof code === 'string' ? code.slice(0, 20) : null,
    });
    refused = new VisionError('try_again');
  }
  const { revision, photos, retryAfter } = refused.more;
  return NextResponse.json(
    { error: refused.code, code: refused.code, revision, photos },
    {
      status: STATUS[refused.code],
      headers: {
        ...PRIVATE,
        ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
      },
    }
  );
}
