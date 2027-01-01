import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';

type RoleWalletWriteAccess =
  | { admin: TypedSupabaseClient; response?: never }
  | { admin?: never; response: NextResponse };

/**
 * The client that may write one role's access to one wallet.
 *
 * The table's insert and update policies read `private.workspace_wallets`,
 * which is closed to signed-in users, so these writes need server rights.
 * Server rights skip every policy: call this only after checking
 * `manage_workspace_roles`, with the resolved workspace ID of that check.
 */
export async function getRoleWalletWriteAccess({
  roleId,
  supabase,
  walletId,
  wsId,
}: {
  roleId: string;
  supabase: TypedSupabaseClient;
  walletId: string;
  wsId: string;
}): Promise<RoleWalletWriteAccess> {
  // Read as the signed-in user, so the database still applies its own rules,
  // such as a required second sign-in step.
  const { data: role, error: roleError } = await supabase
    .from('workspace_roles')
    .select('id')
    .eq('id', roleId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (roleError || !role) {
    return {
      response: NextResponse.json(
        { message: 'Role not found or does not belong to workspace' },
        { status: 404 }
      ),
    };
  }

  const admin = await createAdminClient({ noCookie: true });
  const { data: wallet, error: walletError } = await admin
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('id', walletId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (walletError || !wallet) {
    return {
      response: NextResponse.json(
        { message: 'Wallet not found or does not belong to workspace' },
        { status: 404 }
      ),
    };
  }

  return { admin };
}
