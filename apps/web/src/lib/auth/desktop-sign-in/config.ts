import { NextResponse } from 'next/server';

export const DESKTOP_SIGN_IN_ENABLED = false;
export const DESKTOP_SIGN_IN_ORIGIN = 'https://tuturuuu.com';
export const DESKTOP_APPROVE_PATH = '/api/v1/auth/desktop-sign-in/approve';

/** The page and its button. */
export const PAGE_TTL_SECONDS = 600;
/** The one-time code and the server's mark on it. */
export const CODE_TTL_SECONDS = 60;
/** How recent the first factor in the browser must be. */
export const PRIMARY_MAX_AGE_SECONDS = 300;
/** How long approve refuses a session that this flow made. */
export const MADE_SESSION_TTL_SECONDS = 600;

export function desktopSignInNotFound() {
  return new NextResponse(null, {
    headers: { 'Cache-Control': 'private, no-store' },
    status: 404,
  });
}

/** A fixed word only: never a code, secret, mark, token, cookie or address. */
export function logDesktopSignIn(
  part: 'start' | 'approve' | 'exchange',
  reason: string
) {
  console.warn('[desktop-sign-in]', { part, reason });
}
