import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { PermissionId } from '@tuturuuu/types';

export async function readWorkspaceRolePermissions(
  db: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<PermissionId[] | null> {
  const args = { p_ws_id: wsId, p_user_id: userId };
  const effective = await db
    .schema('private')
    .rpc('workspace_active_role_permissions', args);
  if (!effective.error) return effective.data;
  if (effective.error.code !== 'PGRST202') return null;

  // During app-first rollout, the role RPC may be missing from PostgREST.
  // A raw admin row still needs the database permission evaluator's approval.
  const legacy = await db
    .from('workspace_role_members')
    .select('workspace_roles!inner(workspace_role_permissions(permission))')
    .eq('user_id', userId)
    .eq('workspace_roles.ws_id', wsId)
    .eq('workspace_roles.workspace_role_permissions.ws_id', wsId)
    .eq('workspace_roles.workspace_role_permissions.enabled', true);
  if (legacy.error) return null;

  const permissions = legacy.data.flatMap(
    (row) =>
      row.workspace_roles?.workspace_role_permissions?.map(
        ({ permission }) => permission
      ) ?? []
  );
  if (!permissions.includes('admin')) return permissions;

  const admin = await db.rpc('has_workspace_permission', {
    ...args,
    p_permission: 'admin',
  });
  if (admin.error) return null;
  return admin.data === true
    ? permissions
    : permissions.filter((permission) => permission !== 'admin');
}
