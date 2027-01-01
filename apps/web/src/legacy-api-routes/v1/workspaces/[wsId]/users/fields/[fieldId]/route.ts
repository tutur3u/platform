import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { userFieldUpdateSchema } from '../schema';

interface Params {
  params: Promise<{
    wsId: string;
    fieldId: string;
  }>;
}

async function authorizeMutation(request: Request, wsId: string) {
  const supabase = await createClient(request);
  const normalizedWsId = await normalizeWorkspaceId(wsId, supabase);

  const { user, authError } = await resolveAuthenticatedSessionUser(supabase);
  if (authError || !user) {
    return {
      error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
    };
  }

  const membership = await verifyWorkspaceMembershipType({
    wsId: normalizedWsId,
    userId: user.id,
    supabase: supabase,
  });

  if (membership.error === 'membership_lookup_failed') {
    return {
      error: NextResponse.json(
        { message: 'Failed to verify workspace access' },
        { status: 500 }
      ),
    };
  }

  if (!membership.ok) {
    return {
      error: NextResponse.json({ message: 'Forbidden' }, { status: 403 }),
    };
  }

  const permissions = await getPermissions({ wsId: normalizedWsId, request });
  if (!permissions?.containsPermission('update_users')) {
    return {
      error: NextResponse.json({ message: 'Forbidden' }, { status: 403 }),
    };
  }

  return { normalizedWsId };
}

export async function PUT(req: Request, { params }: Params) {
  const sbAdmin = await createAdminClient();
  const { fieldId, wsId } = await params;
  const auth = await authorizeMutation(req, wsId);
  if ('error' in auth) return auth.error;

  const parsed = userFieldUpdateSchema.safeParse(
    await req.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request body', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const { error } = await sbAdmin
    .from('workspace_user_fields')
    .update(parsed.data)
    .eq('id', fieldId)
    .eq('ws_id', auth.normalizedWsId);

  if (error) {
    console.log(error);
    return NextResponse.json(
      { message: 'Error updating workspace API config' },
      { status: 500 }
    );
  }

  return NextResponse.json({ message: 'success' });
}

export async function DELETE(request: Request, { params }: Params) {
  const sbAdmin = await createAdminClient();
  const { fieldId, wsId } = await params;
  const auth = await authorizeMutation(request, wsId);
  if ('error' in auth) return auth.error;

  const { error } = await sbAdmin
    .from('workspace_user_fields')
    .delete()
    .eq('id', fieldId)
    .eq('ws_id', auth.normalizedWsId);

  if (error) {
    console.log(error);
    return NextResponse.json(
      { message: 'Error deleting workspace API config' },
      { status: 500 }
    );
  }

  return NextResponse.json({ message: 'success' });
}
