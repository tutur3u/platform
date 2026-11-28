import 'server-only';

import { wikiSourcePathSchema } from '@tuturuuu/wiki-core/source';
import { NextResponse } from 'next/server';
import { type Locale, supportedLocales } from '@/i18n/routing';
import { wikiDb } from './db';
import { publicWikiHeaders } from './public-share-policy';
import {
  wikiReaderGrant,
  wikiReaderGrantMatches,
  wikiShareTokenMatches,
  wikiShareTokenSpaceRef,
  wikiSpaceRefPattern,
} from './share-token';

export const WIKI_READER_COOKIE = '__Secure-tuturuuu-wiki-reader';

export function publicWikiNotFound() {
  return new NextResponse(null, { status: 404, headers: publicWikiHeaders });
}

export function wikiReaderBase(locale: string, spaceRef: string) {
  return `/${locale}/wiki/p/${spaceRef}`;
}

/** Next decodes each route segment. Reject embedded separators before joining. */
export function parseWikiReaderPath(segments: string[]) {
  if (!segments.length) return '';
  if (segments.some((segment) => segment.includes('/'))) return null;
  const result = wikiSourcePathSchema.safeParse(segments.join('/'));
  return result.success ? result.data : null;
}

async function lookupShare(spaceRef: string) {
  try {
    const db = await wikiDb();
    const { data, error } = await db
      .from('wiki_spaces')
      .select('id, slug, title, description, share_token')
      .eq('id', spaceRef)
      .eq('visibility', 'public')
      .is('archived_at', null)
      .maybeSingle();
    if (!error) return data;
  } catch {
    // The request URL and upstream errors can carry credentials.
  }
  console.error('Public wiki share lookup failed');
  return null;
}

export async function exchangePublicWikiShare({
  locale,
  token,
  path: segments = [],
}: {
  locale: string;
  token: string;
  path?: string[];
}) {
  const spaceRef = wikiShareTokenSpaceRef(token);
  const path = parseWikiReaderPath(segments);
  if (
    !supportedLocales.includes(locale as Locale) ||
    !spaceRef ||
    path === null
  )
    return publicWikiNotFound();

  const space = await lookupShare(spaceRef);
  if (!wikiShareTokenMatches(space?.share_token ?? null, token))
    return publicWikiNotFound();

  const base = wikiReaderBase(locale, spaceRef);
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      ...publicWikiHeaders,
      Location: path ? `${base}/${path}` : base,
    },
  });
  response.cookies.set(WIKI_READER_COOKIE, wikiReaderGrant(token), {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: base,
  });
  return response;
}

export async function authorizePublicWikiReader(
  spaceRef: string,
  grant?: string
) {
  if (!grant || !wikiSpaceRefPattern.test(spaceRef)) return null;
  const space = await lookupShare(spaceRef);
  const storedToken = space?.share_token ?? null;
  const matches = wikiReaderGrantMatches(storedToken, grant);
  if (
    !space ||
    !storedToken ||
    !matches ||
    wikiShareTokenSpaceRef(storedToken) !== spaceRef
  )
    return null;

  // Keep the capability out of the reader's data and React payload.
  return {
    id: space.id,
    slug: space.slug,
    title: space.title,
    description: space.description,
  };
}
