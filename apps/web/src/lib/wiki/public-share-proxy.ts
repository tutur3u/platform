import type { NextRequest } from 'next/server';
import { handleAuthShellLocale } from '@/lib/locale-proxy';
import {
  authorizePublicWikiReader,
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
  if (mode === 's' && (ref || request.nextUrl.searchParams.has('token')))
    return publicWikiNotFound();
  if (mode === 'p') {
    if (!ref) return publicWikiNotFound();
    const grant = request.cookies.get(WIKI_READER_COOKIE)?.value;
    // Reject before a streaming shell can commit a 200 response.
    if (!(await authorizePublicWikiReader(ref, grant)))
      return publicWikiNotFound();
  }
  const response = handleAuthShellLocale({ req: request });
  for (const [key, value] of Object.entries(publicWikiHeaders))
    response.headers.set(key, value);
  return response;
}
