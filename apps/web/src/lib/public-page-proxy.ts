import { DEFAULT_LOCALE_COOKIE_NAME } from '@tuturuuu/utils/locale-cookie';
import { supportedLocales, type Locale } from '@/i18n/routing';
import { type NextRequest, NextResponse } from 'next/server';
import {
  getLegacyDocsRedirect,
  getLegacyOfficeRedirect,
  getLegacyWikiRedirect,
} from './office-legacy-redirect';
import { proxyRoadmapPublicRequest } from './roadmap-public-proxy';
import {
  publicDocsRoutePattern,
  publicWikiRoutePattern,
} from './wiki/public-share-policy';

export async function proxyPublicPageRequest(request: NextRequest) {
  if (
    publicWikiRoutePattern.test(request.nextUrl.pathname) ||
    publicDocsRoutePattern.test(request.nextUrl.pathname)
  ) {
    const { handlePublicWikiRequest } =
      await import('./wiki/public-share-proxy');
    return handlePublicWikiRequest(request);
  }
  const wikiLocation = getLegacyWikiRedirect(request);
  if (wikiLocation) {
    const response = NextResponse.redirect(wikiLocation, 307);
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set(
      'Vary',
      'Accept, Sec-Fetch-Mode, Sec-Fetch-Dest, Upgrade, RSC, Next-Router-State-Tree, Next-Router-Prefetch'
    );
    const locale = request.nextUrl.pathname.split('/')[1] as Locale;
    if (supportedLocales.includes(locale)) {
      // An explicit Web locale selects the shared apex preference. Keep
      // one host-only cookie at / so Web and Wiki read the same value.
      response.cookies.set(DEFAULT_LOCALE_COOKIE_NAME, locale, {
        path: '/',
        secure: true,
        sameSite: 'lax',
      });
    }
    return response;
  }
  const docsLocation = getLegacyDocsRedirect(
    new URL(request.nextUrl.href),
    request.method
  );
  if (docsLocation) return NextResponse.redirect(docsLocation, 308);
  const officeLocation = getLegacyOfficeRedirect(
    new URL(request.nextUrl.href),
    request.method
  );
  if (officeLocation) return NextResponse.redirect(officeLocation, 308);
  return proxyRoadmapPublicRequest(request);
}
