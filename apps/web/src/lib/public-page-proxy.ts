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
  const wikiLocation = getLegacyWikiRedirect(
    new URL(request.nextUrl.href),
    request.method
  );
  if (wikiLocation) return NextResponse.redirect(wikiLocation, 308);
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
