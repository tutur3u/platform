import {
  getCanonicalLocaleCookieOptions,
  withCanonicalLocaleCookie,
} from '@tuturuuu/auth/locale-cookie';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import { NextRequest, NextResponse } from '@tuturuuu/start-bridge/next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { BASE_URL, LOCALE_COOKIE_NAME } from './constants/common';
import { type Locale, routing, supportedLocales } from './i18n/routing';

import { GATEWAY_SEARCH_HEADER } from './lib/apps-registry';

const intlMiddleware = createIntlMiddleware(routing);
const LOCALE_COOKIE_OPTIONS = {
  maxAge: 365 * 24 * 60 * 60,
  path: '/',
  sameSite: 'lax',
} as const;
const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: [BASE_URL],
};

function setLocaleCookie(
  response: NextResponse,
  request: NextRequest,
  locale: string
) {
  response.cookies.set(
    LOCALE_COOKIE_NAME,
    locale,
    getCanonicalLocaleCookieOptions(
      request,
      LOCALE_COOKIE_ORIGINS,
      LOCALE_COOKIE_OPTIONS
    )
  );
}

function stripLocale(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);
  const firstSegment = segments[0];
  const hasLocale =
    firstSegment && supportedLocales.includes(firstSegment as Locale);
  return `/${segments.slice(hasLocale ? 1 : 0).join('/')}`;
}

function getPathLocale(pathname: string) {
  const [firstSegment] = pathname.split('/').filter(Boolean);
  return firstSegment && supportedLocales.includes(firstSegment as Locale)
    ? (firstSegment as Locale)
    : null;
}

function getCanonicalLocaleRedirect(request: NextRequest) {
  const pathLocale = getPathLocale(request.nextUrl.pathname);

  if (!pathLocale) {
    return null;
  }

  const url = new URL(
    `${stripLocale(request.nextUrl.pathname)}${request.nextUrl.search}`,
    request.url
  );
  const response = NextResponse.redirect(url);
  setLocaleCookie(response, request, pathLocale);
  return response;
}

async function handleProxy(request: NextRequest): Promise<NextResponse> {
  if (request.nextUrl.pathname.startsWith('/api')) {
    return guardBrowserApiSession(request, () =>
      guardApiProxyRequest(request, { prefixBase: 'proxy:apps:api' })
    );
  }

  const canonicalLocaleRedirect = getCanonicalLocaleRedirect(request);

  if (canonicalLocaleRedirect) {
    return canonicalLocaleRedirect;
  }

  // The redirect page receives the original query through the locale rewrite.
  const headers = new Headers(request.headers);
  headers.set(GATEWAY_SEARCH_HEADER, request.nextUrl.search);
  return intlMiddleware(new NextRequest(request, { headers }));
}

export const proxy = withCanonicalLocaleCookie(
  handleProxy,
  LOCALE_COOKIE_ORIGINS
);

export const config = {
  matcher: ['/((?!_next(?:/|$)|[^/]*\\.[^/]*(?:/|$)).*)'],
};
