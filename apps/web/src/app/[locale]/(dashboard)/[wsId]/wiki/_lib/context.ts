import 'server-only';

import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { getCurrentSupabaseUser } from '@tuturuuu/utils/user-helper';
import { getWorkspace } from '@tuturuuu/utils/workspace-helper';
import type { WikiPageSummary } from '@tuturuuu/wiki-core/source';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import {
  loadWikiSpaceForViewer,
  loadWikiWorkspaceViewer,
} from '@/lib/wiki/access';
import { listWikiPages } from '@/lib/wiki/pages';

/**
 * Resolves the workspace from the URL segment, computes the viewer facts and
 * enforces ENABLE_WIKI once per request (layouts and pages share it). Every
 * miss is a 404 so the wiki never reveals what exists. Membership is checked
 * before the flag so a non-member never triggers the admin flag lookup.
 *
 * The dashboard wiki is for workspace members only. The dashboard layout also
 * admits non-members who hold a task-board guest share, so membership is
 * checked here rather than inherited from the layout. Outside wiki guests
 * (space roles without membership) read through the Wiki API and published
 * public pages, never this reader.
 */
export const loadWikiWorkspace = cache(async (wsParam: string) => {
  const workspace = await getWorkspace(wsParam);
  if (!workspace) notFound();
  const user = await getCurrentSupabaseUser();
  const viewer = await loadWikiWorkspaceViewer({
    wsId: workspace.id,
    userId: user?.id ?? null,
  });
  if (!viewer.workspaceMember) notFound();
  if (!(await getFeatureFlag(workspace.id, 'ENABLE_WIKI'))) notFound();
  return { workspace, wsId: workspace.id, viewer };
});

/** A readable space and its live pages, or a 404 (missing or unreadable). */
export const loadWikiSpace = cache(
  async (wsParam: string, slug: string, shareToken?: string | null) => {
    const { wsId, viewer } = await loadWikiWorkspace(wsParam);
    const result = await loadWikiSpaceForViewer({
      wsId,
      slug,
      viewer,
      shareToken: shareToken ?? null,
    });
    if (!result) notFound();
    const pages: WikiPageSummary[] = await listWikiPages(result.space.id);
    return { wsId, viewer, ...result, pages };
  }
);

export type WikiSpaceContext = Awaited<ReturnType<typeof loadWikiSpace>>;
