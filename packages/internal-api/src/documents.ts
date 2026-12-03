import type { WorkspaceDocument } from '@tuturuuu/types/db';
import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

/** Display name of a document owner; Web never returns an owner's email. */
export type WorkspaceDocumentOwner = {
  user_id: string;
  full_name: string | null;
};

/** `meeting` when the document backs a Meet meeting; `null` otherwise. */
export type WorkspaceDocumentSource = 'meeting' | null;

/**
 * One document in a list. `updated_at`, `owner`, `owner_is_viewer` and
 * `source` are absent while Web reads the legacy schema or runs an older
 * build, so callers treat them as optional.
 */
export type WorkspaceDocumentSummary = Pick<
  WorkspaceDocument,
  'content' | 'created_at' | 'id' | 'is_public' | 'name'
> &
  Partial<Pick<WorkspaceDocument, 'parent_id' | 'position' | 'updated_at'>> & {
    owner?: WorkspaceDocumentOwner | null;
    owner_is_viewer?: boolean;
    source?: WorkspaceDocumentSource;
  };

export type WorkspaceDocumentDetail = WorkspaceDocumentSummary;

export type ListWorkspaceDocumentsParams = {
  limit?: number;
  offset?: number;
  search?: string;
};

export type ListWorkspaceDocumentsResponse = {
  data: WorkspaceDocumentSummary[];
  pagination: {
    filteredTotal: number;
    limit: number;
    offset: number;
  };
};

export type CreateWorkspaceDocumentPayload = {
  content?: WorkspaceDocument['content'];
  is_public?: boolean;
  name: string;
  parent_id?: WorkspaceDocument['parent_id'];
  position?: WorkspaceDocument['position'];
};

export type CreateWorkspaceDocumentResponse = {
  id: string;
  message: string;
};

export type GetWorkspaceDocumentResponse = {
  data: WorkspaceDocumentDetail;
  /** The editor opens the live co-editing room for this document. */
  realtime?: boolean;
};

export type WorkspaceDocumentsContext = {
  ws_id: string;
  hierarchy: boolean;
};

export type DeleteWorkspaceDocumentResponse = {
  message: string;
};

function workspaceDocumentsPath(workspaceId: string) {
  return `/api/v1/workspaces/${encodePathSegment(workspaceId)}/documents`;
}

function workspaceDocumentPath(workspaceId: string, documentId: string) {
  return `${workspaceDocumentsPath(workspaceId)}/${encodePathSegment(documentId)}`;
}

export function listWorkspaceDocuments(
  workspaceId: string,
  params: ListWorkspaceDocumentsParams = {},
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  const search = params.search?.trim();

  return client.json<ListWorkspaceDocumentsResponse>(
    workspaceDocumentsPath(workspaceId),
    {
      cache: 'no-store',
      query: {
        limit: params.limit,
        offset: params.offset,
        search: search || undefined,
      },
    }
  );
}

export async function listAllWorkspaceDocuments(
  workspaceId: string,
  params: Pick<ListWorkspaceDocumentsParams, 'search'> = {},
  options?: InternalApiClientOptions
): Promise<ListWorkspaceDocumentsResponse> {
  const pageSize = 100;
  const documents: WorkspaceDocumentSummary[] = [];
  let offset = 0;
  let filteredTotal = 0;

  do {
    const page = await listWorkspaceDocuments(
      workspaceId,
      { ...params, limit: pageSize, offset },
      options
    );

    documents.push(...page.data);
    filteredTotal = page.pagination.filteredTotal;
    offset += page.pagination.limit;

    if (page.data.length === 0) {
      break;
    }
  } while (documents.length < filteredTotal);

  return {
    data: documents,
    pagination: {
      filteredTotal,
      limit: documents.length,
      offset: 0,
    },
  };
}

export function createWorkspaceDocument(
  workspaceId: string,
  payload: CreateWorkspaceDocumentPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<CreateWorkspaceDocumentResponse>(
    workspaceDocumentsPath(workspaceId),
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }
  );
}

export function getWorkspaceDocument(
  workspaceId: string,
  documentId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<GetWorkspaceDocumentResponse>(
    workspaceDocumentPath(workspaceId, documentId),
    {
      cache: 'no-store',
    }
  );
}

/** Resolves a workspace handle and its Docs settings for a Docs surface. */
export function getWorkspaceDocumentsContext(
  workspaceId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<WorkspaceDocumentsContext>(
    `${workspaceDocumentsPath(workspaceId)}/context`,
    { cache: 'no-store' }
  );
}

export function deleteWorkspaceDocument(
  workspaceId: string,
  documentId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<DeleteWorkspaceDocumentResponse>(
    workspaceDocumentPath(workspaceId, documentId),
    {
      cache: 'no-store',
      method: 'DELETE',
    }
  );
}

export type UpdateWorkspaceDocumentPayload = { is_public?: boolean } & Partial<
  Pick<WorkspaceDocument, 'name' | 'content' | 'parent_id' | 'position'>
>;

export function updateWorkspaceDocument(
  workspaceId: string,
  documentId: string,
  payload: UpdateWorkspaceDocumentPayload,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ message: string }>(
    workspaceDocumentPath(workspaceId, documentId),
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

export function joinWorkspaceDocumentRoom(
  workspaceId: string,
  documentId: string,
  renewal?: string
) {
  return getInternalApiClient().json<{
    endpoint: string;
    token: string;
    epoch: string;
    actor: string;
  }>(`${workspaceDocumentPath(workspaceId, documentId)}/realtime`, {
    headers: renewal ? { 'x-docs-renewal': renewal } : undefined,
    method: 'POST',
    cache: 'no-store',
  });
}
