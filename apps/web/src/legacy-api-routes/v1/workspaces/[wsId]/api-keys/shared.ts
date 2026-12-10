import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';

export function workspaceApiKeysAccessDenied() {
  return NextResponse.json(
    { message: "You don't have access to this workspace" },
    { status: 403 }
  );
}

/**
 * Verifies the user is a workspace member and has `manage_api_keys` on the workspace.
 * Returns a NextResponse when the caller should return early, or null when access is allowed.
 */
export async function assertWorkspaceApiKeysAccess(
  supabase: TypedSupabaseClient,
  userId: string,
  wsId: string
): Promise<NextResponse | null> {
  const workspaceMember = await verifyWorkspaceMembershipType({
    wsId: wsId,
    userId: userId,
    supabase: supabase,
  });

  if (workspaceMember.error === 'membership_lookup_failed') {
    return NextResponse.json(
      { error: 'Failed to verify workspace membership' },
      { status: 500 }
    );
  }

  if (!workspaceMember.ok) return workspaceApiKeysAccessDenied();

  const { data: hasPermission, error: permissionError } = await supabase.rpc(
    'has_workspace_permission',
    {
      p_user_id: userId,
      p_ws_id: wsId,
      p_permission: 'manage_api_keys',
    }
  );

  if (permissionError) {
    console.error(
      'Error checking manage_api_keys permission:',
      summarizeDatabaseError(permissionError)
    );
    return NextResponse.json(
      { message: 'Error checking permission' },
      { status: 500 }
    );
  }

  if (!hasPermission) {
    return NextResponse.json(
      { message: 'You do not have permission to manage API keys' },
      { status: 403 }
    );
  }

  return null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isApiKeyId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

type DatabaseErrorLike = { code?: string | null } | null | undefined;

// Postgres conditions that mean "the database could not finish in time or hit a
// transient conflict": statement timeout / cancel, lock timeout, serialization
// failure and deadlock. A retry can succeed, so these map to 503, not 500.
const TRANSIENT_DATABASE_ERROR_CODES = new Set([
  '57014',
  '55P03',
  '40001',
  '40P01',
]);

export function isTransientDatabaseError(error: DatabaseErrorLike): boolean {
  return (
    typeof error?.code === 'string' &&
    TRANSIENT_DATABASE_ERROR_CODES.has(error.code)
  );
}

/**
 * What may be logged about a database error: the SQLSTATE and a coarse kind.
 * Never the message (it can embed submitted values), details, hints or SQL.
 */
export function summarizeDatabaseError(error: unknown) {
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
      ? error.code
      : null;

  return {
    code,
    kind: isTransientDatabaseError({ code }) ? 'transient' : 'other',
  };
}

/**
 * The answer to an edit or rotation whose write matched no row. Those writes
 * require a key hash, and revoking a key clears it for good, so an existing row
 * without one is refused as revoked.
 */
export async function rejectUnwritableApiKey(
  sbAdmin: TypedSupabaseClient,
  { keyId, wsId }: { keyId: string; wsId: string }
): Promise<NextResponse> {
  const { data, error } = await sbAdmin
    .from('workspace_api_keys')
    .select('id, key_hash')
    .eq('id', keyId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (!error && !data) {
    return NextResponse.json({ message: 'API key not found' }, { status: 404 });
  }

  if (!error && data?.key_hash === null) {
    return NextResponse.json(
      {
        message:
          'This API key no longer works and cannot be changed. Create a new key to replace it.',
        code: 'WORKSPACE_API_KEY_REVOKED',
      },
      { status: 409 }
    );
  }

  console.error(
    'Error checking workspace API key state:',
    summarizeDatabaseError(error)
  );
  return NextResponse.json(
    { message: 'Error writing workspace API key' },
    { status: 500 }
  );
}
