import 'server-only';

import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  getWorkspaceExternalProjectStudio,
  getWorkspaceExternalProjectSummary,
} from '@tuturuuu/internal-api/external-projects';
import { cache } from 'react';
import { wikiApiOptions } from '@/lib/wiki-api';
import { loadWikiWorkspace, readWiki } from '../../../_lib/context';

/**
 * The workspace's CMS site, read with the viewer's Wiki session. Web answers
 * 401, 403 or 404 when the workspace has no site or the viewer lacks
 * `manage_external_projects`; every one of those renders not-found.
 */
export const loadWikiSite = cache(async (ws: string) => {
  const { wsId } = await loadWikiWorkspace(ws);
  const options = await wikiApiOptions();
  const studio = await readWiki(() =>
    getWorkspaceExternalProjectStudio(wsId, options)
  );
  return { wsId, studio };
});

/** Whether the Wiki home offers the Website area; never throws. */
export async function hasWikiSite(wsId: string) {
  try {
    await getWorkspaceExternalProjectSummary(wsId, await wikiApiOptions());
    return true;
  } catch (error) {
    if (!(error instanceof InternalApiError) || error.status >= 500)
      console.warn('Wiki could not check the workspace site', error);
    return false;
  }
}
