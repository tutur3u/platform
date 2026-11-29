import 'server-only';

import type { WikiImport, WikiPutResult } from '@tuturuuu/wiki-core/source';
import { type WikiPageRow, type WikiSpaceRow, wikiDb } from './db';
import { WikiHttpError } from './http';
import { putWikiPageWithParents } from './pages';

type ImportPage = WikiImport['pages'][number];
type ExistingPage = Pick<
  WikiPageRow,
  'id' | 'path' | 'title' | 'body_md' | 'icon' | 'revision' | 'archived_at'
>;

function ancestorPaths(path: string) {
  const segments = path.split('/');
  return segments
    .slice(1)
    .map((_, index) => segments.slice(0, index + 1).join('/'));
}

function orderPages(pages: readonly ImportPage[]) {
  if (new Set(pages.map((page) => page.path)).size !== pages.length) {
    throw new WikiHttpError(400, 'Import contains duplicate page paths');
  }
  return [...pages].sort(
    (a, b) => a.path.split('/').length - b.path.split('/').length
  );
}

async function loadImportPages(spaceId: string, pages: readonly ImportPage[]) {
  const paths = new Set(
    pages.flatMap(({ path }) => [...ancestorPaths(path), path])
  );
  const db = await wikiDb();
  const existing: ExistingPage[] = [];
  let batch: string[] = [];
  let batchLength = 0;

  async function loadBatch() {
    const { data, error } = await db
      .from('wiki_pages')
      .select('id, path, title, body_md, icon, revision, archived_at')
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

export function planWikiImport(
  ordered: readonly ImportPage[],
  existing: readonly ExistingPage[]
): WikiPutResult[] {
  const byPath = new Map(existing.map((page) => [page.path, page]));
  const live = new Set(
    existing
      .filter((page) => page.archived_at === null)
      .map((page) => page.path)
  );
  return ordered.map((page) => {
    const current = byPath.get(page.path);
    const parents = ancestorPaths(page.path);
    const parent = parents.at(-1);
    const result = {
      path: page.path,
      page_id: current?.id ?? null,
      revision: current?.revision ?? null,
    };
    // Creating or restoring a page requires a live parent.
    if (
      (!current || current.archived_at !== null) &&
      parent &&
      !live.has(parent)
    ) {
      if (
        !page.create_parents ||
        parents.some((ancestor) => byPath.has(ancestor) && !live.has(ancestor))
      ) {
        return { ...result, status: 'parent_missing' };
      }
      for (const ancestor of parents) live.add(ancestor);
    }
    live.add(page.path);
    if (!current) return { ...result, status: 'created' };
    const unchanged =
      current.archived_at === null &&
      current.title === page.title.trim() &&
      current.body_md === page.body &&
      current.icon === (page.icon ?? null);
    return { ...result, status: unchanged ? 'unchanged' : 'updated' };
  });
}

export async function importWikiPages(
  space: Pick<WikiSpaceRow, 'id' | 'slug'>,
  input: WikiImport,
  actorId: string
) {
  const ordered = orderPages(input.pages);
  if (input.dry_run !== false) {
    return {
      dry_run: true,
      pages: planWikiImport(ordered, await loadImportPages(space.id, ordered)),
    };
  }

  const results: WikiPutResult[] = [];
  for (const page of ordered) {
    results.push(await putWikiPageWithParents(space, page, actorId));
  }
  return { dry_run: false, pages: results };
}
