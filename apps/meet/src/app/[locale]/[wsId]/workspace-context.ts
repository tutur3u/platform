import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getWorkspace,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { redirect } from 'next/navigation';
import { cache } from 'react';

export const getMeetWorkspaceContext = cache(async (id: string) => {
  const user = await getSatelliteAppSessionUser('meet');

  if (!user?.id) redirect('/');

  const workspace = await getWorkspace(id, { useAdmin: true, user });

  if (!workspace) redirect('/');
  if (!workspace.joined) redirect('/');

  const wsId = workspace.id;
  const workspaceSlug = toWorkspaceSlug(wsId, {
    personal: !!workspace.personal,
  });

  return {
    user,
    workspace,
    workspaceSlug,
    wsId,
  };
});

/**
 * Whether the actor may open the workspace's own pages, such as a meeting's
 * boards. The workspace context also admits GUEST rows, so this applies the
 * room's rule: only a MEMBER row counts, and a failed lookup counts as none.
 */
export const getMeetWorkspaceMemberAccess = cache(
  async (wsId: string, userId: string) => {
    const membership = await verifyWorkspaceMembershipType({
      supabase: await createAdminClient({ noCookie: true }),
      userId,
      wsId,
      requiredType: 'ANY',
    }).catch(() => null);
    return !!membership?.ok && membership.membershipType === 'MEMBER';
  }
);
