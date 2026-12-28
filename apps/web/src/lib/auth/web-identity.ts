import { clearAppSessionCookie } from '@tuturuuu/auth/app-session';
import { setResponseCookies } from '@tuturuuu/utils/response-cookies';
import type { NextResponse } from 'next/server';

/** Only Web identity writers invalidate the mounted session. Provider refresh,
 * MFA challenges and satellite cookie maintenance preserve a pending sign-in. */
export function finishWebIdentityChange<T extends NextResponse>(response: T) {
  clearAppSessionCookie(response);
  setResponseCookies(
    response,
    [
      '__Secure-worlds_session',
      '__Secure-worlds_login_state',
      '__Secure-worlds_join',
    ].map((name) => ({
      name,
      value: '',
      path: '/worlds',
      maxAge: 0,
      secure: true,
      httpOnly: true,
      sameSite: 'lax' as const,
    }))
  );
  return response;
}
