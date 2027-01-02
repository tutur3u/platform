import { MFA_MOBILE_APPROVAL_COOKIE_NAME } from '@tuturuuu/auth/mfa-mobile-approval';
import { setResponseCookies } from '@tuturuuu/utils/response-cookies';
import { type NextRequest, NextResponse } from 'next/server';

// Addresses under /api that a person opens in the browser. The SAML start by
// POST is not one: its form cannot be sent again after the step.
const BROWSER_STARTS = [
  /^\/native-integrity\/desktop-sign-in$/,
  /^\/api\/cli\/auth\/start$/,
  /^\/api\/v1\/sso\/saml\/[^/]+\/sso$/,
];

function isBrowserStart(request: NextRequest) {
  return (
    request.method === 'GET' &&
    request.headers.get('sec-fetch-mode') === 'navigate' &&
    request.headers.get('sec-fetch-dest') === 'document' &&
    BROWSER_STARTS.some((path) => path.test(request.nextUrl.pathname))
  );
}

/** Sends a page load that still needs the account's second step to the sign-in
 * page, which returns to the same address afterwards. Every other request
 * keeps the API answer. */
export function sendNavigationToSecondStep(
  request: NextRequest,
  response: NextResponse
): NextResponse {
  if (
    response.status !== 403 ||
    response.headers.get('X-Tuturuuu-Auth-Assurance') !== 'required' ||
    !isBrowserStart(request)
  )
    return response;

  const login = new URL('/login', request.nextUrl);
  login.searchParams.set('mfa', 'required');
  login.searchParams.set(
    'nextUrl',
    `${request.nextUrl.pathname}${request.nextUrl.search}`
  );
  const redirect = NextResponse.redirect(login, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
  // The session renewed for this request stays; an approval that no longer
  // counts goes, as on the pages.
  for (const cookie of response.headers.getSetCookie())
    redirect.headers.append('set-cookie', cookie);
  return setResponseCookies(redirect, [
    {
      name: MFA_MOBILE_APPROVAL_COOKIE_NAME,
      value: '',
      maxAge: 0,
      path: '/',
      sameSite: 'lax' as const,
      secure: process.env.NODE_ENV === 'production',
    },
  ]);
}
