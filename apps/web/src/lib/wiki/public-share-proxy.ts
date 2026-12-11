import type { NextRequest } from 'next/server';
import { handleAuthShellLocale } from '@/lib/locale-proxy';
import { getWikiPage } from './pages';
import { resolvePublicLumenSpace } from './public-lumen';
import {
  authorizePublicWikiReader,
  parseWikiReaderPath,
  publicWikiNotFound,
  resolvePublicDocsSpace,
  WIKI_READER_COOKIE,
} from './public-share';
import {
  publicDocsHeaders,
  publicDocsRoutePattern,
  publicWikiHeaders,
  publicWikiRoutePattern,
} from './public-share-policy';

function parseSuffixPath(suffix: string): string | null {
  try {
    return parseWikiReaderPath(
      suffix ? suffix.split('/').map(decodeURIComponent) : []
    );
  } catch {
    return null;
  }
}

export async function handlePublicWikiRequest(request: NextRequest) {
  const docsMatch = publicDocsRoutePattern.exec(request.nextUrl.pathname);
  if (docsMatch) {
    const suffix = request.nextUrl.pathname.slice(docsMatch[0].length);
    const path = parseSuffixPath(suffix);
    if (path === null) return publicWikiNotFound();

    const space =
      docsMatch[1] === 'lumen'
        ? await resolvePublicLumenSpace()
        : await resolvePublicDocsSpace();
    if (!space || (path && !(await getWikiPage(space.id, path)))) {
      return publicWikiNotFound();
    }
    const response = handleAuthShellLocale({ req: request });
    for (const [key, value] of Object.entries(publicDocsHeaders))
      response.headers.set(key, value);
    return response;
  }

  const match = publicWikiRoutePattern.exec(request.nextUrl.pathname);
  if (!match) return null;

  const [, mode, ref] = match;
  if (mode === 's' && (ref || request.nextUrl.searchParams.size > 0))
    return publicWikiNotFound();
  if (mode === 'p') {
    if (!ref) return publicWikiNotFound();
    const suffix = request.nextUrl.pathname.slice(match[0].length);
    const path = parseSuffixPath(suffix);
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
