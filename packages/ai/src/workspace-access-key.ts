import type { SupabaseClient } from '@tuturuuu/supabase';
import { ACTIVE_WORKSPACE_API_KEY_FILTER } from '@tuturuuu/utils/api-key-expiry';
import { validateApiKeyHash } from './api-key-hash';

export type WorkspaceAccessKey = {
  id: string;
  created_by: string | null;
  scopes: string[];
};

export type WorkspaceAccessKeyResult =
  | { ok: true; key: WorkspaceAccessKey }
  | { ok: false; error: { code?: unknown } | null };

/**
 * Validates a workspace API key presented as `{ id, value }` for a workspace.
 *
 * The lookup applies the shared active-key filter, so expiry is decided on the
 * database clock with the same expression as `validateApiKey`. An unknown id,
 * an expired key and a wrong secret all return the same failure.
 */
export async function validateWorkspaceAccessKey(
  sbAdmin: SupabaseClient,
  { wsId, keyId, secret }: { wsId: string; keyId: string; secret: string }
): Promise<WorkspaceAccessKeyResult> {
  const { data, error } = await sbAdmin
    .from('workspace_api_keys')
    .select('id, created_by, scopes, key_hash')
    .eq('ws_id', wsId)
    .eq('id', keyId)
    .or(ACTIVE_WORKSPACE_API_KEY_FILTER)
    .single();

  if (error || !data?.key_hash) {
    return { ok: false, error: error ?? null };
  }

  if (!(await validateApiKeyHash(secret, data.key_hash))) {
    return { ok: false, error: null };
  }

  return {
    ok: true,
    key: { id: data.id, created_by: data.created_by, scopes: data.scopes },
  };
}
