import { MIRA_GOOGLE_SEARCH_CONFIG_ID } from '@tuturuuu/internal-api/workspace-configs';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

/** An absent setting enables Search. An unreadable or invalid setting withholds it. */
export async function readWorkspaceGoogleSearch(
  supabase: TypedSupabaseClient,
  workspaceId: string
): Promise<boolean | null> {
  try {
    const { data, error } = await supabase
      .from('workspace_configs')
      .select('value')
      .eq('ws_id', workspaceId)
      .eq('id', MIRA_GOOGLE_SEARCH_CONFIG_ID)
      .maybeSingle();

    return error ? null : data === null || data.value === 'true';
  } catch {
    return null;
  }
}

export async function workspaceAllowsGoogleSearch(
  supabase: TypedSupabaseClient,
  workspaceId: string
): Promise<boolean> {
  return (await readWorkspaceGoogleSearch(supabase, workspaceId)) === true;
}
