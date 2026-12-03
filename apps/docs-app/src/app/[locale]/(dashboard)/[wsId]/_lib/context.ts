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

export async function loadDocsDocument(ws: string, documentId: string) {
  const { wsId, options } = await loadDocsWorkspace(ws);
  const { data, realtime } = await readDocs(() =>
    getWorkspaceDocument(wsId, documentId, options)
  );
  return { wsId, document: data, realtime: realtime === true };
}
