import type { NextRequest } from 'next/server';
import { proxyRoadmapPublicRequest } from './roadmap-public-proxy';
import { publicWikiRoutePattern } from './wiki/public-share-policy';

export async function proxyPublicPageRequest(request: NextRequest) {
  if (publicWikiRoutePattern.test(request.nextUrl.pathname)) {
    const { handlePublicWikiRequest } =
      await import('./wiki/public-share-proxy');
    return handlePublicWikiRequest(request);
  }
  return proxyRoadmapPublicRequest(request);
}
