import 'server-only';
import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';

export async function worldsStaffAccess(wsId: string, request?: Request) {
  try {
    if (request && hasAppLogoutFence(request)) return null;
    const { user, authError } = await resolveAuthenticatedSessionUser(
      await createClient()
    );
    if (authError || !user || !isVerifiedTuturuuuStaffSession(user))
      return null;
    const permissions = await getPermissions({ wsId, user });
    if (!permissions?.containsPermission('manage_workspace_settings'))
      return null;
    return { wsId: permissions.wsId, actorId: user.id };
  } catch {
    return null;
  }
}
