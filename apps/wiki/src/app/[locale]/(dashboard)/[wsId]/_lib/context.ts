import 'server-only';

import { InternalApiError } from '@tuturuuu/internal-api/client';
import { workspaceWiki } from '@tuturuuu/internal-api/wiki';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { cache } from 'react';
import { isPersonalWorkspaceSlug } from '@/lib/entry';
import { requireWikiSession, wikiApiOptions } from '@/lib/wiki-api';

const HIDDEN_STATUSES = new Set([401, 403, 404]);

export async function readWiki<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (
      error instanceof InternalApiError &&
      HIDDEN_STATUSES.has(error.status)
    ) {
      notFound();
    }
    throw error;
  }
}

export type WikiWorkspaceHomeResult =
  | {
      status: 'ready';
      wsId: string;
      canCreate: boolean;
    }
  | { status: 'not_enabled' };

export async function loadWikiWorkspaceOrNotEnabled(
  ws: string
): Promise<WikiWorkspaceHomeResult> {
  await requireWikiSession();
  const options = await wikiApiOptions();
  try {
    const context = await workspaceWiki(ws, options).getWorkspaceContext();
    return {
      status: 'ready',
      wsId: context.ws_id,
      canCreate: context.can_create,
    };
  } catch (error) {
    if (
      error instanceof InternalApiError &&
      HIDDEN_STATUSES.has(error.status)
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

export const loadWikiWorkspace = cache(async (ws: string) => {
  await requireWikiSession();
  const options = await wikiApiOptions();
  const context = await readWiki(() =>
    workspaceWiki(ws, options).getWorkspaceContext()
  );
  return {
    wsId: context.ws_id,
    canCreate: context.can_create,
    wiki: workspaceWiki(context.ws_id, options),
  };
});

export const loadWikiSpace = cache(async (ws: string, slug: string) => {
  const { wsId, wiki } = await loadWikiWorkspace(ws);
  const { space, pages } = await readWiki(() => wiki.getSpace(slug));
  return { wsId, space, pages, access: space.access };
});

export type WikiSpaceContext = Awaited<ReturnType<typeof loadWikiSpace>>;
