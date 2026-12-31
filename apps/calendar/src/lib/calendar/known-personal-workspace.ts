import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { calendarOAuthError } from './oauth-callback-logger';

/**
 * Whether the workspace is known to be personal. A team says no, and so does a
 * workspace whose kind can't be read. Never throws: the account is already
 * saved when a sign-in asks, so the answer must not be able to fail it.
 */
export async function isKnownPersonalWorkspace(
  supabase: Pick<TypedSupabaseClient, 'from'>,
  wsId: string
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('workspaces')
      .select('personal')
      .eq('id', wsId)
      .maybeSingle();

    if (error) throw error;
    return data?.personal === true;
  } catch (error) {
    calendarOAuthError('Could not read the kind of the workspace', {
      wsId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return false;
  }
}
