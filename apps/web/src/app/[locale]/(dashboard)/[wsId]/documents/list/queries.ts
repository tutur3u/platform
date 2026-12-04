import type { WorkspaceDocumentSummary } from '@tuturuuu/internal-api/documents';

/** Query keys for the Docs list; the hierarchy keeps docs-core's own key. */
export const docsKeys = {
  all: (wsId: string) => ['docs', wsId] as const,
  list: (wsId: string, search: string) =>
    ['docs', wsId, 'list', search] as const,
};

export type DocsListItem = Pick<
  WorkspaceDocumentSummary,
  | 'id'
  | 'name'
  | 'created_at'
  | 'is_public'
  | 'content'
  | 'updated_at'
  | 'owner'
  | 'owner_is_viewer'
  | 'source'
>;

/** The most docs one list request returns; filters and sorts run over these. */
export const DOCS_LIST_LIMIT = 100;

/** Longest search text the list sends; the server page applies the same cap. */
export const DOCS_SEARCH_MAX = 200;

export function normalizeDocsSearch(raw: string | null | undefined) {
  return (raw ?? '').trim().slice(0, DOCS_SEARCH_MAX);
}
