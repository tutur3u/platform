import type { NextRequest } from 'next/server';
import { handleAuthShellLocale } from '@/lib/locale-proxy';
import { getWikiPage } from './pages';
import {
  authorizePublicWikiReader,
  parseWikiReaderPath,
  publicWikiNotFound,
  WIKI_READER_COOKIE,
} from './public-share';
import {
  publicWikiHeaders,
  publicWikiRoutePattern,
} from './public-share-policy';

export async function handlePublicWikiRequest(request: NextRequest) {
  const match = publicWikiRoutePattern.exec(request.nextUrl.pathname);
  if (!match) return null;

  const [, mode, ref] = match;
  if (mode === 's' && (ref || request.nextUrl.searchParams.size > 0))
    return publicWikiNotFound();
  if (mode === 'p') {
    if (!ref) return publicWikiNotFound();
    const suffix = request.nextUrl.pathname.slice(match[0].length);
    let path: string | null;
    try {
      path = parseWikiReaderPath(
        suffix ? suffix.split('/').map(decodeURIComponent) : []
      );
    } catch {
      return publicWikiNotFound();
    }
    if (path === null) return publicWikiNotFound();

    const grant = request.cookies.get(WIKI_READER_COOKIE)?.value;
    const space = await authorizePublicWikiReader(ref, grant);
    // Check the live path before a streaming shell can commit a 200 response.
    if (!space || (path && !(await getWikiPage(space.id, path)))) {
      return publicWikiNotFound();
    }
  }
  const response = handleAuthShellLocale({ req: request });
  for (const [key, value] of Object.entries(publicWikiHeaders))
    response.headers.set(key, value);
  return response;
}
