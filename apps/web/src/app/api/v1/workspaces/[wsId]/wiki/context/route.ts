import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { notFound, wikiJson, wikiRoute } from '@/lib/wiki/http';

export const GET = wikiRoute(async ({ wsId, viewer }) => {
  if (!viewer.workspaceMember) notFound();
  // Workspace page access requires the flag even for the root workspace.
  if (
    wsId === ROOT_WORKSPACE_ID &&
    !(await getFeatureFlag(wsId, 'ENABLE_WIKI'))
  ) {
    notFound();
  }

  return wikiJson({
    ws_id: wsId,
    can_create: viewer.canManageDocuments,
  });
});
