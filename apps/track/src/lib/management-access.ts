import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { cache } from 'react';

const isStaff = cache(async (userId: string) => {
  const admin = await createAdminClient({ noCookie: true });
  return isVerifiedTuturuuuStaffSession(
    await getVerifiedAuthUser(admin, userId),
    { allowXwf: true }
  );
});

/** Staff who may manage time tracking requests in this workspace. */
export async function canOpenManagement(
  user: { email?: string | null; id: string },
  wsId: string
) {
  if (!(await isStaff(user.id))) return false;
  const permissions = await getPermissions({
    user: { email: user.email ?? null, id: user.id },
    wsId,
  });
  return (
    permissions?.containsPermission('manage_time_tracking_requests') === true
  );
}

/**
 * The management page reads every member's time with the server client, so the
 * page itself requires membership. `wsId` is the workspace's own ID, not a name
 * from the address.
 */
export async function isWorkspaceMember(userId: string, wsId: string) {
  const membership = await verifyWorkspaceMembershipType({
    supabase: await createAdminClient({ noCookie: true }),
    userId,
    wsId,
  });
  return membership.ok;
}
