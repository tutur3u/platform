import 'server-only';

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  ROOT_LUMEN_SPACE_ID,
  wikiSourcePathSchema,
} from '@tuturuuu/wiki-core/source';
import { NextResponse } from 'next/server';
import type { Locale } from '@/i18n/routing';
import { wikiDb } from './db';
import {
  PUBLIC_DOCS_HANDLE,
  PUBLIC_DOCS_SPACE_SLUG,
  type PublicWikiDocsHandle,
  publicWikiHeaders,
} from './public-share-policy';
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

/**
 * Public reader path for a space. It carries no locale prefix: the locale
 * middleware serves the reader's language from their cookie or
 * Accept-Language, and the grant cookie is scoped to this exact path.
 */
export function wikiReaderBase(spaceRef: string) {
  return `/wiki/p/${spaceRef}`;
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
    // Upstream errors may contain credentials.
  }
  console.error('Public wiki share lookup failed');
  return null;
}

/** `locale` is accepted for older clients; reader paths carry no locale. */
export async function exchangePublicWikiShare({
  token,
}: {
  locale?: Locale;
  token: string;
}) {
  const spaceRef = wikiShareTokenSpaceRef(token);
  if (!spaceRef) return publicWikiNotFound();

  const space = await lookupShare(spaceRef);
  if (!wikiShareTokenMatches(space?.share_token ?? null, token))
    return publicWikiNotFound();

  const base = wikiReaderBase(spaceRef);
  const response = NextResponse.json(
    { href: base },
    { headers: publicWikiHeaders }
  );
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

/**
 * Resolves an explicitly admitted documentation space in the root workspace.
 * Lumen's identity is pinned to its original space. Only public, shared,
 * unarchived spaces can be returned.
 */
export async function resolvePublicDocsSpace(
  handle: PublicWikiDocsHandle = PUBLIC_DOCS_HANDLE
) {
  const slug = handle === 'lumen' ? 'lumen' : PUBLIC_DOCS_SPACE_SLUG;
  const spaceId = handle === 'lumen' ? ROOT_LUMEN_SPACE_ID : null;
  try {
    const db = await wikiDb();
    const query = db
      .from('wiki_spaces')
      .select(
        'id, ws_id, slug, title, description, visibility, share_token, archived_at'
      )
      .eq('ws_id', ROOT_WORKSPACE_ID)
      .eq('slug', slug)
      .eq('visibility', 'public')
      .not('share_token', 'is', null)
      .is('archived_at', null);
    if (spaceId) query.eq('id', spaceId);
    const { data, error } = await query.maybeSingle();
    if (error || !data) return null;
    if (
      data.ws_id !== ROOT_WORKSPACE_ID ||
      data.slug !== slug ||
      (spaceId !== null && data.id !== spaceId) ||
      data.visibility !== 'public' ||
      !data.share_token ||
      data.archived_at !== null
    ) {
      return null;
    }
    return {
      id: data.id,
      slug: data.slug,
      title: data.title,
      description: data.description,
    };
  } catch {
    // Upstream errors may contain credentials.
  }
  console.error('Public docs wiki space lookup failed');
  return null;
}
