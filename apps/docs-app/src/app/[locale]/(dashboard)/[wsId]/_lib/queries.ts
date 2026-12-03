import type { WorkspaceDocumentSummary } from '@tuturuuu/internal-api/documents';

/** Query keys for the Docs list; the hierarchy uses docs-core's own key. */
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
