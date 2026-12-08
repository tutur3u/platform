import type { WorkspaceDocument } from '@tuturuuu/types/db';
import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';
import { InternalApiError } from './internal-api-error';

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

export type UpdateWorkspaceDocumentPayload = {
  is_public?: boolean;
  /**
   * The `updated_at` this copy last read or wrote. Web then applies the
   * update only while the document still carries it, and answers 409
   * `DOCUMENT_VERSION_CONFLICT` otherwise.
   */
  base_updated_at?: string;
} & Partial<
  Pick<WorkspaceDocument, 'name' | 'content' | 'parent_id' | 'position'>
>;

export type UpdateWorkspaceDocumentResponse = {
  message: string;
  /** The document version after this update; absent from older builds. */
  updated_at?: string;
};

export function updateWorkspaceDocument(
  workspaceId: string,
  documentId: string,
  payload: UpdateWorkspaceDocumentPayload,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<UpdateWorkspaceDocumentResponse>(
    workspaceDocumentPath(workspaceId, documentId),
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

/** Another copy of the document was saved after this one was loaded. */
export class WorkspaceDocumentConflictError extends Error {
  constructor() {
    super('The document changed after this copy was loaded');
    this.name = 'WorkspaceDocumentConflictError';
  }
}

export type WorkspaceDocumentWriter = {
  save(
    payload: Omit<UpdateWorkspaceDocumentPayload, 'base_updated_at'>
  ): Promise<void>;
  readonly conflicted: boolean;
  /**
   * Makes this the open editor's writer for its document in this page, so
   * `updateWorkspaceDocumentInTab` routes other writes to it. Returns the
   * cleanup that releases it.
   */
  register(): () => void;
  /**
   * Calls `listener` when this writer stops after a conflict, whichever
   * write met it (body autosave, title, visibility or a sidebar move), and at
   * once when it already has. Returns the cleanup.
   */
  subscribe(listener: () => void): () => void;
};

// The open editor's writer per document id in this page. Writes made outside
// the editor (sidebar moves and sibling renumbering) go through it, so they
// carry and advance its version instead of looking like another copy's save.
const openWriters = new Map<string, WorkspaceDocumentWriter>();

export type WorkspaceDocumentWriterOptions = {
  workspaceId: string;
  documentId: string;
  /** The `updated_at` the editor loaded. */
  baseUpdatedAt: string | null | undefined;
  /**
   * `false` sends writes without a version, for an editor whose body a live
   * co-editing room owns: the room's publications move the version, and only
   * title and visibility go through this API.
   */
  conditional?: boolean;
  update?: typeof updateWorkspaceDocument;
};

/**
 * Sends one editor's writes to a document in order, each with the version
 * the previous write returned. Once Web reports a conflict, this writer
 * refuses every later write, so a stale copy never overwrites newer text and
 * the caller keeps its own text.
 */
export function createWorkspaceDocumentWriter({
  workspaceId,
  documentId,
  baseUpdatedAt,
  conditional = true,
  update = updateWorkspaceDocument,
}: WorkspaceDocumentWriterOptions): WorkspaceDocumentWriter {
  let base = (conditional && baseUpdatedAt) || undefined;
  let conflicted = false;
  const listeners = new Set<() => void>();
  let queue: Promise<unknown> = Promise.resolve();

  const write = async (
    payload: Omit<UpdateWorkspaceDocumentPayload, 'base_updated_at'>
  ) => {
    if (conflicted) throw new WorkspaceDocumentConflictError();
    try {
      const result = await update(
        workspaceId,
        documentId,
        base ? { ...payload, base_updated_at: base } : payload
      );
      if (conditional && result?.updated_at) base = result.updated_at;
    } catch (error) {
      if (
        error instanceof InternalApiError &&
        error.status === 409 &&
        error.code === 'DOCUMENT_VERSION_CONFLICT'
      ) {
        conflicted = true;
        for (const listener of listeners) listener();
        throw new WorkspaceDocumentConflictError();
      }
      throw error;
    }
  };

  const writer: WorkspaceDocumentWriter = {
    save(payload) {
      const run = queue.then(() => write(payload));
      queue = run.catch(() => undefined);
      return run;
    },
    get conflicted() {
      return conflicted;
    },
    subscribe(listener) {
      listeners.add(listener);
      if (conflicted) listener();
      return () => {
        listeners.delete(listener);
      };
    },
    register() {
      openWriters.set(documentId, writer);
      return () => {
        if (openWriters.get(documentId) === writer)
          openWriters.delete(documentId);
      };
    },
  };
  return writer;
}

/**
 * Updates a document from outside its editor. When this page has the
 * document open, the write joins that editor's writer: it waits for pending
 * saves, carries the editor's version and advances it, so the editor does not
 * mistake its own tab's move for another copy's save. A write that meets a
 * newer version rejects with `WorkspaceDocumentConflictError` and stops the
 * editor. Documents not open here are updated unconditionally.
 */
export async function updateWorkspaceDocumentInTab(
  workspaceId: string,
  documentId: string,
  payload: Omit<UpdateWorkspaceDocumentPayload, 'base_updated_at'>,
  update: typeof updateWorkspaceDocument = updateWorkspaceDocument
): Promise<void> {
  const writer = openWriters.get(documentId);
  if (writer) return writer.save(payload);
  await update(workspaceId, documentId, payload);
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
