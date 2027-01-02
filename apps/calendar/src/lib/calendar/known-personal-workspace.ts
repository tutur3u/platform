import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { CalendarOAuthProvider } from './calendar-oauth-state';
import { logOAuthFailure } from './oauth-callback-logger';

/**
 * Whether the workspace is known to be personal. A team says no, and so does a
 * workspace whose kind can't be read. Never throws: the account is already
 * saved when a sign-in asks, so the answer must not be able to fail it.
 */
export async function isKnownPersonalWorkspace(
  supabase: Pick<TypedSupabaseClient, 'from'>,
  wsId: string,
  provider: CalendarOAuthProvider | 'unknown' = 'unknown'
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('workspaces')
      .select('personal')
      .eq('id', wsId)
      .maybeSingle();

    if (error) {
      logOAuthFailure(provider, 'workspace', { databaseCode: error.code });
      return false;
    }
    return data?.personal === true;
  } catch {
    logOAuthFailure(provider, 'workspace', 'database_error');
    return false;
  }
}
