import type {
  WikiPagePut,
  WikiPutRefusal,
  WikiWriteProtection,
} from '@tuturuuu/wiki-core/source';
import type { WikiPageRow } from './db';

export type WikiWriteTarget = Pick<
  WikiPageRow,
  | 'id'
  | 'path'
  | 'title'
  | 'body_md'
  | 'icon'
  | 'position'
  | 'revision'
  | 'archived_at'
>;

export function wikiParentPaths(path: string) {
  const segments = path.split('/');
  return segments
    .slice(1)
    .map((_, index) => segments.slice(0, index + 1).join('/'));
}

export function wikiPlaceholderPage(path: string): WikiPagePut {
  const slug = path.split('/').at(-1) ?? path;
  return {
    path,
    title: slug
      .replace(/-/g, ' ')
      .replace(/^./, (c) => c.toUpperCase())
      .slice(0, 200)
      .trimEnd(),
    body: '',
    message: 'Created as a parent page',
  };
}

export function wikiContentMatches(
  input: WikiPagePut,
  current: WikiWriteTarget
) {
  return (
    current.title === input.title.trim() &&
    current.body_md === input.body &&
    current.icon === (input.icon ?? null)
  );
}

type WriteDecision = 'created' | 'updated' | 'unchanged' | WikiPutRefusal;

export function protectedWikiWriteDecision(
  input: WikiPagePut,
  current: WikiWriteTarget | undefined,
  protection: WikiWriteProtection,
  sourceExists = false
): WriteDecision {
  if (!current) {
    if (sourceExists) return 'page_mismatch';
    return input.base_revision !== undefined &&
      input.base_page_id === undefined &&
      !protection.overwrite
      ? 'revision_mismatch'
      : 'created';
  }
  if (current.archived_at !== null && !protection.unarchive) return 'archived';
  if (wikiContentMatches(input, current)) {
    return current.archived_at === null ? 'unchanged' : 'updated';
  }
  if (protection.overwrite) return 'updated';
  if (input.base_page_id !== undefined && input.base_page_id !== current.id)
    return 'page_mismatch';
  if (input.base_revision === undefined) return 'base_revision_required';
  return current.revision === input.base_revision
    ? 'updated'
    : 'revision_mismatch';
}
