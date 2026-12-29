import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';

// Call after checking membership and loading the request in this workspace.
export async function canViewTimeRequest(
  user: SupabaseUser,
  wsId: string,
  owner: string | null
) {
  if (owner === user.id) return true;
  const permissions = await getPermissions({ user, wsId });
  return (
    permissions?.containsPermission('manage_time_tracking_requests') === true
  );
}
