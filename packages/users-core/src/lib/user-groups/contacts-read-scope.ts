import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { getWorkspaceUserLinkForUser } from '@tuturuuu/utils/workspace-user-link';

export async function getContactsGroupReadScope(
  permissions: Pick<
    PermissionsResult,
    'containsPermission' | 'membershipType' | 'wsId'
  >,
  actorId: string
): Promise<string[] | null> {
  if (permissions.containsPermission('view_user_groups')) return null;
  if (permissions.membershipType !== 'MEMBER') return [];

  const { wsId } = permissions;
  const client = await createAdminClient({ noCookie: true });
  const link = await getWorkspaceUserLinkForUser(wsId, actorId, {
    authorizationClient: client,
    autoRepair: false,
  });
  if (!link?.virtual_user_id || link.workspace_users?.ws_id !== wsId) return [];

  const { data, error } = await client
    .from('workspace_user_groups_users')
    .select('group_id, workspace_user_groups!inner(ws_id)')
    .eq('user_id', link.virtual_user_id)
    .eq('role', 'TEACHER')
    .eq('workspace_user_groups.ws_id', wsId);

  if (error) throw error;
  return (data ?? []).map(({ group_id }) => group_id);
}
