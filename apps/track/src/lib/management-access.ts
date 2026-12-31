import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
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
