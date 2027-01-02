import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { LOCALE_COOKIE_NAME } from '../constants/common';
import { defaultLocale, type Locale } from '../i18n/routing';
import { redirectToToolsApp } from './apex-app-redirects';
import * as designPublic from './design-public-redirect';

function redirectToPath(req: NextRequest, pathname: string) {
  return NextResponse.redirect(new URL(pathname, req.nextUrl));
}

/** Old public addresses that answer before authentication. */
export function publicMarketingRedirect(
  req: NextRequest,
  {
    locale,
    pathnameWithoutLocale,
  }: { locale: Locale | null; pathnameWithoutLocale: string }
): NextResponse | null {
  const designRedirect = designPublic.designRedirectResponse(req);
  if (designRedirect) return designRedirect;

  if (locale === defaultLocale && pathnameWithoutLocale === '/pricing') {
    return redirectToPath(req, pathnameWithoutLocale);
  }

  // The plans are a section of the landing page, in the same language.
  if (pathnameWithoutLocale === '/pricing') {
    const home = locale === 'vi' ? '/vi' : '/';
    return redirectToPath(req, `${home}?hash-nav=1#pricing`);
  }

  if (pathnameWithoutLocale === '/qr-generator') {
    // The standalone QR app is retired; the generator lives in the tools app.
    return redirectToToolsApp(req, '/qr');
  }

  if (pathnameWithoutLocale === '/tools/random') {
    return redirectToToolsApp(req, '/random');
  }

  if (
    pathnameWithoutLocale === '/calendar/meet-together' ||
    pathnameWithoutLocale.startsWith('/calendar/meet-together/')
  ) {
    return redirectToPath(
      req,
      `${pathnameWithoutLocale.replace('/calendar/meet-together', '/meet-together')}${req.nextUrl.search}${req.nextUrl.hash}`
    );
  }

  if (
    pathnameWithoutLocale === '/products/meet-together' ||
    pathnameWithoutLocale.startsWith('/products/meet-together/')
  ) {
    return redirectToPath(
      req,
      pathnameWithoutLocale.replace('/products/meet-together', '/meet-together')
    );
  }

  return null;
}

/**
 * The landing page at `/` is the English one. A saved Vietnamese choice is
 * sent to its Vietnamese address.
 */
export function savedLanguageRedirect(req: NextRequest): NextResponse | null {
  return req.nextUrl.pathname === '/' &&
    req.cookies.get(LOCALE_COOKIE_NAME)?.value === 'vi'
    ? redirectToPath(req, `/vi${req.nextUrl.search}`)
    : null;
}
