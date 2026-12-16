import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { connection } from 'next/server';

const headers = { 'Cache-Control': 'no-store' };
function forbidden() {
  return new Response(null, { status: 403, headers });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ wsId: string }> }
) {
  await connection();
  if (hasAppLogoutFence(request)) return forbidden();
  try {
    // Use the browser session that will open the dashboard. Bind the
    // permission lookup to the same revalidated principal.
    const { user, authError } = await resolveAuthenticatedSessionUser(
      await createClient()
    );
    if (authError || !user || !isVerifiedTuturuuuStaffSession(user))
      return forbidden();

    const { wsId } = await params;
    const permissions = await getPermissions({ wsId, user });
    if (!permissions?.containsPermission('manage_workspace_settings'))
      return forbidden();

    return Response.json({ wsId: permissions.wsId }, { headers });
  } catch {
    return forbidden();
  }
}
