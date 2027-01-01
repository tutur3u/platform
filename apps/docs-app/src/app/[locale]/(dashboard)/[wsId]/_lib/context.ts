import 'server-only';

import {
  getWorkspaceDocument,
  getWorkspaceDocumentsContext,
  listWorkspaceDocuments,
} from '@tuturuuu/internal-api/documents';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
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

export type DocsWorkspaceResult =
  | {
      status: 'ready';
      wsId: string;
      hierarchy: boolean;
      options: Awaited<ReturnType<typeof docsApiOptions>>;
    }
  | { status: 'not_enabled' };

export const loadDocsWorkspaceOrNotEnabled = cache(
  async (ws: string): Promise<DocsWorkspaceResult> => {
    await requireDocsSession();
    const options = await docsApiOptions();
    try {
      const context = await getWorkspaceDocumentsContext(ws, options);
      return {
        status: 'ready',
        wsId: context.ws_id,
        hierarchy: context.hierarchy,
        options,
      };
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
  }
);

export const loadDocsWorkspace = cache(async (ws: string) => {
  const workspace = await loadDocsWorkspaceOrNotEnabled(ws);
  if (workspace.status === 'not_enabled') notFound();
  return {
    wsId: workspace.wsId,
    hierarchy: workspace.hierarchy,
    options: workspace.options,
  };
});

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
  const workspace = await loadDocsWorkspaceOrNotEnabled(ws);
  if (workspace.status === 'not_enabled') return { status: 'not_enabled' };
  const page = await readDocs(() =>
    listWorkspaceDocuments(
      workspace.wsId,
      { search, limit: DOCS_LIST_LIMIT },
      workspace.options
    )
  );
  return { status: 'ready', wsId: workspace.wsId, page };
}

export async function loadDocsList(ws: string, search?: string) {
  const result = await loadDocsListOrNotEnabled(ws, search);
  if (result.status === 'not_enabled') notFound();
  return { wsId: result.wsId, page: result.page };
}

export async function loadDocsDocument(ws: string, documentId: string) {
  const { wsId, options } = await loadDocsWorkspace(ws);
  const { data, realtime } = await readDocs(() =>
    getWorkspaceDocument(wsId, documentId, options)
  );
  return { wsId, document: data, realtime: realtime === true };
}
