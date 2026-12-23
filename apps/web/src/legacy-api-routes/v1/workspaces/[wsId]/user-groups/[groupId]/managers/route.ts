import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { nameWithoutEmail } from '@tuturuuu/utils/person-names';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';

interface ManagerRow {
  display_name: string | null;
  full_name: string | null;
  id: string;
}

interface Params {
  params: Promise<{
    wsId: string;
    groupId: string;
  }>;
}

export async function GET(req: Request, { params }: Params) {
  const { wsId, groupId } = await params;

  // Check permissions
  const permissions = await getPermissions({ wsId, request: req });
  if (!permissions) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const sbAdmin = await createAdminClient();

  const { data, error } = await sbAdmin
    .from('workspace_user_groups_users')
    .select(
      'user:workspace_users!workspace_user_roles_users_user_id_fkey!inner(id, full_name, display_name, ws_id)'
    )
    .eq('group_id', groupId)
    .eq('role', 'TEACHER')
    .eq('user.ws_id', wsId);

  if (error) {
    console.error('Error fetching group managers:', error);
    return NextResponse.json(
      { message: 'Error fetching group managers' },
      { status: 500 }
    );
  }

  const canViewPrivateInfo = permissions.containsPermission(
    'view_users_private_info'
  );
  const managers = (data || []).map((row) => {
    const user = row.user as unknown as ManagerRow | ManagerRow[];
    const manager = Array.isArray(user) ? user[0] : user;
    return {
      id: manager?.id,
      // Without the permission, an email address is not used as a name.
      full_name: canViewPrivateInfo
        ? manager?.full_name || manager?.display_name || null
        : (nameWithoutEmail(manager?.full_name) ??
          nameWithoutEmail(manager?.display_name)),
    };
  });

  return NextResponse.json(managers);
}
