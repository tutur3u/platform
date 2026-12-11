import 'server-only';

import type {
  WikiImport,
  WikiPutResult,
  WikiWriteProtection,
} from '@tuturuuu/wiki-core/source';
import { type WikiClient, type WikiSpaceRow, wikiDb } from './db';
import { WikiHttpError } from './http';
import { putWikiPageWithParents } from './pages';
import {
  protectedWikiWriteDecision,
  wikiContentMatches,
  wikiParentPaths,
  type WikiWriteTarget,
} from './write-protection';

type ImportPage = WikiImport['pages'][number];
function orderPages(pages: readonly ImportPage[]) {
  if (new Set(pages.map((page) => page.path)).size !== pages.length) {
    throw new WikiHttpError(400, 'Import contains duplicate page paths');
  }
  return [...pages].sort(
    (a, b) => a.path.split('/').length - b.path.split('/').length
  );
}

async function loadImportPages(
  db: WikiClient,
  spaceId: string,
  pages: readonly ImportPage[]
) {
  const paths = new Set(
    pages.flatMap(({ path }) => [...wikiParentPaths(path), path])
  );
  const existing: WikiWriteTarget[] = [];
  let batch: string[] = [];
  let batchLength = 0;

  async function loadBatch() {
    const { data, error } = await db
      .from('wiki_pages')
      .select('id, path, title, body_md, icon, position, revision, archived_at')
      .eq('space_id', spaceId)
      .in('path', batch);
    if (error) throw error;
    existing.push(...data);
    batch = [];
    batchLength = 0;
  }

  for (const path of paths) {
    const size = encodeURIComponent(path).length + 3;
    if (batchLength + size > 4_000) await loadBatch();
    batch.push(path);
    batchLength += size;
  }
  if (batch.length) await loadBatch();
  return existing;
}

async function loadImportSourceIds(
  db: WikiClient,
  spaceId: string,
  pages: readonly ImportPage[],
  existing: readonly WikiWriteTarget[]
) {
  const paths = new Set(existing.map(({ path }) => path));
  const ids = [
    ...new Set(
      pages.flatMap(({ path, base_page_id }) =>
        !paths.has(path) && base_page_id !== undefined ? [base_page_id] : []
      )
    ),
  ];
  const found = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += 80) {
    const { data, error } = await db
      .from('wiki_pages')
      .select('id')
      .eq('space_id', spaceId)
      .in('id', ids.slice(offset, offset + 80));
    if (error) throw error;
    for (const { id } of data) found.add(id);
  }
  return found;
}

export function planWikiImport(
  ordered: readonly ImportPage[],
  existing: readonly WikiWriteTarget[],
  protection?: WikiWriteProtection,
  sourceIds: ReadonlySet<string> = new Set()
): WikiPutResult[] {
  const byPath = new Map(existing.map((page) => [page.path, page]));
  const live = new Set(
    existing
      .filter((page) => page.archived_at === null)
      .map((page) => page.path)
  );
  const movedPaths = new Set<string>();
  return ordered.map((page) => {
    const current = byPath.get(page.path);
    const parents = wikiParentPaths(page.path);
    const parent = parents.at(-1);
    const result = {
      path: page.path,
      page_id: current?.id ?? null,
      revision: current?.revision ?? null,
    };
    const decision = protection
      ? protectedWikiWriteDecision(
          page,
          current,
          protection,
          sourceIds.has(page.base_page_id ?? '')
        )
      : !current
        ? 'created'
        : current.archived_at === null && wikiContentMatches(page, current)
          ? 'unchanged'
          : 'updated';
    if (
      decision !== 'created' &&
      decision !== 'updated' &&
      decision !== 'unchanged'
    ) {
      if (decision === 'page_mismatch' && !current) movedPaths.add(page.path);
      return { ...result, status: 'conflict', reason: decision };
    }
    // Creating or restoring a page requires a live parent.
    if (
      (!current || current.archived_at !== null) &&
      parent &&
      !live.has(parent)
    ) {
      if (
        !page.create_parents ||
        parents.some((ancestor) => movedPaths.has(ancestor)) ||
        parents.some((ancestor) => byPath.has(ancestor) && !live.has(ancestor))
      ) {
        return { ...result, status: 'parent_missing' };
      }
      for (const ancestor of parents) live.add(ancestor);
    }
    live.add(page.path);
    return { ...result, status: decision };
  });
}

export async function importWikiPages(
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  input: WikiImport,
  actorId: string
) {
  const ordered = orderPages(input.pages);
  if (input.dry_run !== false) {
    const db = await wikiDb();
    const existing = await loadImportPages(db, space.id, ordered);
    const sourceIds = input.protection
      ? await loadImportSourceIds(db, space.id, ordered, existing)
      : undefined;
    return {
      dry_run: true,
      pages: planWikiImport(ordered, existing, input.protection, sourceIds),
    };
  }

  const results: WikiPutResult[] = [];
  const movedPaths = new Set<string>();
  for (const page of ordered) {
    const createParents =
      page.create_parents &&
      !wikiParentPaths(page.path).some((ancestor) => movedPaths.has(ancestor));
    const result = await putWikiPageWithParents(
      space,
      { ...page, create_parents: createParents, protection: input.protection },
      actorId
    );
    if (result.reason === 'page_mismatch' && result.page_id === null)
      movedPaths.add(page.path);
    results.push(result);
  }
  return { dry_run: false, pages: results };
}
