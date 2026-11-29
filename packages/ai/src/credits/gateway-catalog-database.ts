import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';

type PrivateRpcs = Database['private']['Functions'];
type CatalogRpc =
  | 'ai_model_catalog_read'
  | 'ai_model_catalog_mutate'
  | 'ai_model_catalog_sync';

export type GatewayCatalogSyncArgs =
  PrivateRpcs['ai_model_catalog_sync']['Args'];

export async function callGatewayCatalogRpc<T extends CatalogRpc>(
  client: SupabaseClient,
  rpc: T,
  args: PrivateRpcs[T]['Args']
): Promise<unknown> {
  const { data, error } = await client
    .schema('private')
    .rpc(rpc, args)
    .abortSignal(AbortSignal.timeout(7_000));
  if (error) {
    console.error('Gateway catalog RPC failed', { rpc, code: error.code });
    throw new Error('Gateway catalog database unavailable');
  }
  return data;
}
