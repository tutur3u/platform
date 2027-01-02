import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import type { NextRequest } from 'next/server';
import { desktopSignInNotFound } from './config';
import { isDesktopSignInOpen } from './offer';
import { DESKTOP_SIGN_IN_PATH } from './page-headers';

const PAGE_PATHS =
  /^(?:\/(?:en|vi))?\/native-integrity\/desktop-sign-in(?:\/|$)/u;

/**
 * Answers for the page before any other rule: 404 while the sign-in is closed,
 * for every language and method, signed in or not. When it is open, only the
 * exact path goes on. The page then decides itself what a visitor may see.
 */
export async function proxyDesktopSignInPage(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!PAGE_PATHS.test(pathname)) return null;
  if (pathname !== DESKTOP_SIGN_IN_PATH || !(await isDesktopSignInOpen())) {
    return desktopSignInNotFound();
  }
  return guardBrowserApiSession(request, async () => null);
}
