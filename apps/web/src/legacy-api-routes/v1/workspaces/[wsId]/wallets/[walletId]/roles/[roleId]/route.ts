import { createClient } from '@tuturuuu/supabase/next/server';
import { viewingWindowBaseSchema } from '@tuturuuu/ui/finance/wallets/wallet-form-schema';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { getRoleWalletWriteAccess } from '@/lib/role-wallet-access';

interface Params {
  params: Promise<{
    wsId: string;
    walletId: string;
    roleId: string;
  }>;
}

// PUT - Update role's viewing window for a wallet
export async function PUT(req: Request, { params }: Params) {
  const supabase = await createClient(req);
  const { wsId, walletId, roleId } = await params;
  const permissions = await getPermissions({
    request: req,
    wsId,
  });
  if (!permissions) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  const { withoutPermission } = permissions;

  if (withoutPermission('manage_workspace_roles')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  const body = await req.json();
  const result = viewingWindowBaseSchema.safeParse(body);

  if (!result.success) {
    return NextResponse.json(
      { message: result.error.issues[0]?.message || 'Invalid request body' },
      { status: 400 }
    );
  }

  const { viewing_window, custom_days } = result.data;

  const access = await getRoleWalletWriteAccess({
    roleId,
    supabase,
    walletId,
    wsId: permissions.wsId,
  });
  if (access.response) return access.response;

  const { data, error } = await access.admin
    .from('workspace_role_wallet_whitelist')
    .update({
      viewing_window,
      custom_days: viewing_window === 'custom' ? custom_days : null,
    })
    .eq('wallet_id', walletId)
    .eq('role_id', roleId)
    .select()
    .single();

  if (error) {
    console.error('Error updating wallet role access', {
      error,
      roleId,
      walletId,
      wsId,
    });
    return NextResponse.json(
      { message: 'Error updating role access' },
      { status: 500 }
    );
  }

  return NextResponse.json(data);
}

// DELETE - Remove role's access to wallet
export async function DELETE(req: Request, { params }: Params) {
  const supabase = await createClient(req);
  const { wsId, walletId, roleId } = await params;
  const permissions = await getPermissions({
    request: req,
    wsId,
  });
  if (!permissions) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  const { withoutPermission } = permissions;

  if (withoutPermission('manage_workspace_roles')) {
    return NextResponse.json(
      { message: 'Insufficient permissions' },
      { status: 403 }
    );
  }

  const { error } = await supabase
    .from('workspace_role_wallet_whitelist')
    .delete()
    .eq('wallet_id', walletId)
    .eq('role_id', roleId);

  if (error) {
    console.error('Error removing wallet role access', {
      error,
      roleId,
      walletId,
      wsId,
    });
    return NextResponse.json(
      { message: 'Error removing role access' },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
