import 'server-only';

import {
  getWorkspaceDocument,
  getWorkspaceDocumentsContext,
  listWorkspaceDocuments,
} from '@tuturuuu/internal-api/documents';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { docsApiOptions, requireDocsSession } from '@/lib/docs-api';
import { isPersonalWorkspaceSlug } from '@/lib/entry';
import { DOCS_LIST_LIMIT } from './queries';

/** Web answers 401, 403 or 404 for a workspace or document the actor can't open. */
export async function readDocs<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (
      error instanceof InternalApiError &&
      [401, 403, 404].includes(error.status)
    ) {
      notFound();
    }
    throw error;
  }
}

export const loadDocsWorkspace = cache(async (ws: string) => {
  await requireDocsSession();
  const options = await docsApiOptions();
  const context = await readDocs(() =>
    getWorkspaceDocumentsContext(ws, options)
  );
  return { wsId: context.ws_id, hierarchy: context.hierarchy, options };
});

export async function loadDocsList(ws: string, search?: string) {
  const { wsId, options } = await loadDocsWorkspace(ws);
  const page = await readDocs(() =>
    listWorkspaceDocuments(wsId, { search, limit: DOCS_LIST_LIMIT }, options)
  );
  return { wsId, page };
}

export type DocsListResult =
  | {
      status: 'ready';
      wsId: string;
      page: Awaited<ReturnType<typeof listWorkspaceDocuments>>;
    }
  | { status: 'not_enabled' };

export async function loadDocsListOrNotEnabled(
  ws: string,
  search?: string
): Promise<DocsListResult> {
  await requireDocsSession();
  const options = await docsApiOptions();
  let context: Awaited<ReturnType<typeof getWorkspaceDocumentsContext>>;
  try {
    context = await getWorkspaceDocumentsContext(ws, options);
  } catch (error) {
    if (
      error instanceof InternalApiError &&
      [401, 403, 404].includes(error.status)
    ) {
      if (
        isPersonalWorkspaceSlug(ws) &&
        (error.status === 403 || error.status === 404)
      ) {
        return { status: 'not_enabled' };
      }
      notFound();
    }
    throw error;
  }
  const page = await readDocs(() =>
    listWorkspaceDocuments(
      context.ws_id,
      { search, limit: DOCS_LIST_LIMIT },
      options
    )
  );
  return { status: 'ready', wsId: context.ws_id, page };
}

export async function loadDocsDocument(ws: string, documentId: string) {
  const { wsId, options } = await loadDocsWorkspace(ws);
  const { data, realtime } = await readDocs(() =>
    getWorkspaceDocument(wsId, documentId, options)
  );
  return { wsId, document: data, realtime: realtime === true };
}
