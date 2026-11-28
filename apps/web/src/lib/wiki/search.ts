import 'server-only';

import {
  foldWikiQuery,
  foldWikiText,
  markdownToPlainText,
} from '@tuturuuu/wiki-core/source';
import { wikiDb } from './db';
import { summaryColumns } from './pages';
import type { ReadableWikiSpace } from './spaces';

export function wikiSearchSnippet(body: string, foldedQuery: string) {
  const text = markdownToPlainText(body).replace(/\s+/g, ' ');
  const words = new Set(foldedQuery.match(/[\p{L}\p{N}]+/gu) ?? []);
  const folded = foldWikiText(text);
  const exact = folded.indexOf(foldedQuery);
  let match = exact < 0 ? 0 : exact;
  if (exact < 0) {
    for (const token of folded.matchAll(/[\p{L}\p{N}]+/gu)) {
      if (words.has(token[0])) {
        match = token.index;
        break;
      }
    }
  }
  let start = 0;
  if (match > 60) {
    // Folded text can be shorter when the original uses decomposed marks.
    let foldedOffset = 0;
    for (const character of text) {
      if (foldedOffset >= match - 60) break;
      foldedOffset += foldWikiText(character).length;
      start += character.length;
    }
  }
  const end = start + 200;
  return `${start ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

function spaceSlugMap(spaces: readonly ReadableWikiSpace[]) {
  return new Map(spaces.map(({ space }) => [space.id, space.slug]));
}

function compareNewest(a: { updated_at: string; id: string }, b: typeof a) {
  return (
    Date.parse(b.updated_at) - Date.parse(a.updated_at) ||
    b.updated_at.localeCompare(a.updated_at) ||
    b.id.localeCompare(a.id)
  );
}

export async function searchWikiPages(
  spaces: readonly ReadableWikiSpace[],
  query: string,
  limit: number
) {
  const folded = foldWikiQuery(query);
  if (!/[\p{L}\p{N}]/u.test(folded) || !spaces.length) return [];
  const slugById = spaceSlugMap(spaces);
  const ids = [...slugById.keys()];
  const db = await wikiDb();
  const hits = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await db
      .from('wiki_pages')
      .select('id, space_id, path, title, body_md, updated_at')
      .in('space_id', ids.slice(offset, offset + 100))
      .is('archived_at', null)
      .textSearch('fts', folded, { type: 'websearch', config: 'simple' })
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit);
    if (error) throw error;
    hits.push(...data);
  }
  return hits
    .sort(compareNewest)
    .slice(0, limit)
    .map((page) => ({
      space_slug: slugById.get(page.space_id)!,
      path: page.path,
      title: page.title,
      snippet: wikiSearchSnippet(page.body_md, folded),
      updated_at: page.updated_at,
    }));
}

export async function listRecentWikiPages(
  spaces: readonly ReadableWikiSpace[]
) {
  if (!spaces.length) return [];
  const slugById = spaceSlugMap(spaces);
  const ids = [...slugById.keys()];
  const db = await wikiDb();
  const recent = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await db
      .from('wiki_pages')
      .select(`space_id, ${summaryColumns}`)
      .in('space_id', ids.slice(offset, offset + 100))
      .is('archived_at', null)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(20);
    if (error) throw error;
    recent.push(...data);
  }
  return recent
    .sort(compareNewest)
    .slice(0, 20)
    .map(({ space_id, ...page }) => ({
      ...page,
      space_slug: slugById.get(space_id)!,
    }));
}

export async function listStarredWikiPages(
  spaces: readonly ReadableWikiSpace[],
  userId: string
) {
  if (!spaces.length) return [];
  const slugById = spaceSlugMap(spaces);
  const ids = [...slugById.keys()];
  const db = await wikiDb();
  const starred = [];
  for (let index = 0; index < ids.length; index += 100) {
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await db
        .from('wiki_page_stars')
        .select(`created_at, wiki_pages!inner(space_id, ${summaryColumns})`)
        .eq('user_id', userId)
        .in('wiki_pages.space_id', ids.slice(index, index + 100))
        .is('wiki_pages.archived_at', null)
        .order('created_at', { ascending: false })
        .order('page_id')
        .range(offset, offset + 99);
      if (error) throw error;
      for (const {
        created_at,
        wiki_pages: { space_id, ...page },
      } of data) {
        starred.push({
          ...page,
          space_slug: slugById.get(space_id)!,
          starred_at: created_at,
        });
      }
      if (data.length < 100) break;
    }
  }
  return starred.sort(
    (a, b) =>
      b.starred_at.localeCompare(a.starred_at) || a.id.localeCompare(b.id)
  );
}
