import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

/**
 * The storefront CMS works with: the workspace's oldest one that is neither
 * deleted nor archived, the same one Inventory drafts listings for. Returns
 * null when there is none, and throws when the read fails.
 */
export async function findActiveStorefront(
  admin: TypedSupabaseClient,
  wsId: string
) {
  const { data, error } = await admin
    .schema('private')
    .from('inventory_storefronts')
    .select('id, slug, name, status, currency, visibility')
    .eq('ws_id', wsId)
    .is('deleted_at', null)
    .neq('status', 'archived')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}
