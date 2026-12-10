import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { WorkspaceSecret } from '@tuturuuu/types/primitives/WorkspaceSecret';
import { resolveWorkspaceId } from '../constants';
import { logWorkspaceError } from '../workspace-error-log';

export async function getSecrets({
  wsId,
  forceAdmin = false,
}: {
  wsId?: string;
  forceAdmin?: boolean;
}) {
  const supabase = await (forceAdmin ? createAdminClient() : createClient());
  const queryBuilder = supabase.from('workspace_secrets').select('*');

  const resolvedWorkspaceId = wsId ? resolveWorkspaceId(wsId) : undefined;

  if (resolvedWorkspaceId) queryBuilder.eq('ws_id', resolvedWorkspaceId);

  const { data, error } = await queryBuilder.order('created_at', {
    ascending: false,
  });

  if (error) {
    logWorkspaceError('Failed to fetch workspace secrets', error, {
      workspaceId: wsId,
      errorCode: error.code,
      errorDetails: error.details,
    });
    return null;
  }

  return data as WorkspaceSecret[];
}

export async function verifyHasSecrets(
  wsId: string,
  requiredSecrets: string[]
) {
  // Fail closed: an empty wsId would drop the workspace filter in getSecrets.
  if (!wsId?.trim()) return false;
  const secrets = await getSecrets({ wsId, forceAdmin: true });
  if (!secrets) return false;

  const allSecretsVerified = requiredSecrets.every((secret) => {
    const { value } = getSecret(secret, secrets) || {};
    return value === 'true';
  });

  return allSecretsVerified;
}

/**
 * The newest row for a name decides its value. Rows arrive newest first; rows
 * created at the same instant are ordered by id, as the SQL flag checks order
 * them.
 */
export function getSecret(
  secretName: string,
  secrets: WorkspaceSecret[]
): WorkspaceSecret | undefined {
  let newest: WorkspaceSecret | undefined;
  for (const secret of secrets) {
    if (secret.name !== secretName) continue;
    if (
      !newest ||
      (secret.created_at === newest.created_at &&
        (secret.id ?? '') > (newest.id ?? ''))
    )
      newest = secret;
  }
  return newest;
}

export async function verifySecret({
  wsId,
  forceAdmin = false,
  name,
  value,
}: {
  wsId: string;
  forceAdmin?: boolean;
  name: string;
  value: string;
}) {
  if (!wsId?.trim()) return false;
  const secrets = await getSecrets({ wsId, forceAdmin });
  if (!secrets) return false;
  const secret = getSecret(name, secrets);
  return secret?.value === value;
}

export async function readWorkspaceSecretValues(
  client: TypedSupabaseClient,
  wsId: string,
  names: readonly string[]
) {
  if (!wsId.trim()) throw new Error('Workspace ID is required');
  if (names.length === 0) return [];

  const { data, error } = await client
    .from('workspace_secrets')
    .select('name, value')
    .eq('ws_id', wsId)
    .in('name', names)
    .order('created_at', { ascending: false });
  if (error) throw error;

  return data ?? [];
}
