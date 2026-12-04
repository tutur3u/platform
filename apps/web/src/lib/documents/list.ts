import 'server-only';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { DocumentsRequestAuth } from './authorize';
import { loadDocumentOwners } from './owners';
import { attachDocumentOwner, type WorkspaceDocumentRow } from './present';
import {
  restoreDocumentMetadata,
  selectDocumentsWithSchemaFallback,
} from './schema-fallback';
import { attachDocumentSource, loadMeetingDocumentIds } from './source';

export const DOCUMENT_LIST_DEFAULT_LIMIT = 50;
export const DOCUMENT_LIST_MAX_LIMIT = 100;

export type DocumentListQuery = {
  search: string;
  limit: number;
  offset: number;
};

/** Reads `search`, `limit` and `offset` with the documents API's bounds. */
export function parseDocumentListQuery(
  params: URLSearchParams
): DocumentListQuery {
  const search = params.get('search')?.trim() ?? '';
  const parsedLimit = Number.parseInt(
    params.get('limit') ?? `${DOCUMENT_LIST_DEFAULT_LIMIT}`,
    10
  );
  const parsedOffset = Number.parseInt(params.get('offset') ?? '0', 10);
  return {
    search,
    limit: Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), DOCUMENT_LIST_MAX_LIMIT)
      : DOCUMENT_LIST_DEFAULT_LIMIT,
    offset: Number.isFinite(parsedOffset) ? Math.max(parsedOffset, 0) : 0,
  };
}

/**
 * One page of a workspace's documents for an authorized viewer, newest edit
 * first, with owner display names and meeting sources. The documents API and
 * the server-rendered Docs list share it so both return the same rows.
 * Returns null when any read fails, so callers fail instead of mislabelling.
 */
export async function listWorkspaceDocumentsForViewer(
  sbAdmin: TypedSupabaseClient,
  auth: Pick<DocumentsRequestAuth, 'appSession' | 'supabase' | 'wsId'> & {
    userId: string;
  },
  hierarchyEnabled: boolean,
  { search, limit, offset }: DocumentListQuery
) {
  const {
    result: { data, error, count },
    legacy,
  } = await selectDocumentsWithSchemaFallback(
    hierarchyEnabled,
    (columns, legacy) => {
      let query = sbAdmin
        .from('workspace_documents')
        .select(columns, { count: 'exact' })
        .eq('ws_id', auth.wsId)
        .order(legacy ? 'created_at' : 'updated_at', { ascending: false })
        .order('id', { ascending: false });

      if (search) {
        // Match the typed text literally rather than as LIKE wildcards.
        query = query.ilike('name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
      }
      return query.range(offset, offset + limit - 1);
    }
  );

  if (error) {
    console.error('Error listing documents:', error.message);
    return null;
  }

  // documentColumns() is not a select literal, so the client types the rows as a parser error.
  const rows = ((data ?? []) as unknown as WorkspaceDocumentRow[]).map((row) =>
    restoreDocumentMetadata(row, legacy)
  );
  const ownerIds = [
    ...new Set(
      rows
        .map((row) => row.owner_id)
        .filter((id): id is string => typeof id === 'string')
    ),
  ];
  const [owners, meetingIds] = await Promise.all([
    loadDocumentOwners(auth, ownerIds),
    loadMeetingDocumentIds(
      sbAdmin,
      rows.map((row) => row.id)
    ),
  ]);
  if (owners == null || meetingIds == null) return null;

  return {
    data: rows.map((row) =>
      attachDocumentSource(
        attachDocumentOwner(row, owners, auth.userId),
        meetingIds
      )
    ),
    pagination: { limit, offset, filteredTotal: count ?? 0 },
  };
}
