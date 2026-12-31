import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

/**
 * Whether both contacts are linked to a platform account. An account has one
 * contact in a workspace, so two linked contacts belong to different accounts.
 */
export async function compareContactAccounts(
  supabase: TypedSupabaseClient,
  wsId: string,
  contactIds: [string, string]
) {
  const { data, error } = await supabase
    .from('workspace_user_linked_users')
    .select('platform_user_id, virtual_user_id')
    .eq('ws_id', wsId)
    .in('virtual_user_id', contactIds);

  if (error) return { different: false, error };
  const linked = (data ?? []).filter((link) => link.platform_user_id);
  return {
    different: new Set(linked.map((link) => link.virtual_user_id)).size > 1,
    error: null,
  };
}
