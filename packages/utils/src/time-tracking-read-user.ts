import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from './workspace-helper';

type TimeTrackingReadUser =
  | { ok: true; userId: string }
  | { ok: false; error: string; status: 403 | 404 | 500 };

/**
 * Decides whose time tracking data a workspace member may read. Everyone reads
 * their own. Reading another member's needs `manage_time_tracking_requests` in
 * the same workspace. The caller verifies the actor's own membership first.
 */
export async function resolveTimeTrackingReadUser({
  supabase,
  targetUserId,
  user,
  wsId,
}: {
  supabase: TypedSupabaseClient;
  targetUserId: string | null;
  user: SupabaseUser;
  wsId: string;
}): Promise<TimeTrackingReadUser> {
  if (!targetUserId || targetUserId === user.id) {
    return { ok: true, userId: user.id };
  }

  const permissions = await getPermissions({ user, wsId });
  if (!permissions) {
    return { ok: false, error: 'Failed to resolve permissions', status: 500 };
  }
  if (permissions.withoutPermission('manage_time_tracking_requests')) {
    return {
      ok: false,
      error: 'Insufficient permissions to view other users data',
      status: 403,
    };
  }

  const targetMembership = await verifyWorkspaceMembershipType({
    wsId,
    userId: targetUserId,
    supabase,
  });
  if (targetMembership.error === 'membership_lookup_failed') {
    return {
      ok: false,
      error: 'Failed to verify target user access',
      status: 500,
    };
  }
  if (!targetMembership.ok) {
    return {
      ok: false,
      error: 'Target user not found in workspace',
      status: 404,
    };
  }

  return { ok: true, userId: targetUserId };
}
