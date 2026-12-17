'use server';

import type { TypedSupabaseClient } from '../types';
import { resolveAuthenticatedSessionUser } from './auth-session-user';
import { recordRealtimeLog } from './realtime-log-recorder';
import { createClient } from './server';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;
const PERSONAL_WORKSPACE_SLUG = 'personal';
const ROOT_WORKSPACE_ALIAS = 'internal';
const ROOT_WORKSPACE_ID = '00000000-0000-0000-0000-000000000000';

/** Returns the workspace UUID when the user is a member of `wsId`. */
async function resolveMemberWorkspaceId(
  supabase: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<string | null> {
  const trimmed = wsId.trim().toLowerCase();
  const identifier =
    trimmed === ROOT_WORKSPACE_ALIAS ? ROOT_WORKSPACE_ID : trimmed;

  if (UUID_PATTERN.test(identifier)) {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('ws_id')
      .eq('ws_id', identifier)
      .eq('user_id', userId)
      .maybeSingle();
    return !error && data?.ws_id ? data.ws_id : null;
  }

  if (
    identifier !== PERSONAL_WORKSPACE_SLUG &&
    !HANDLE_PATTERN.test(identifier)
  )
    return null;

  const query = supabase
    .from('workspaces')
    .select('id, workspace_members!inner(user_id)')
    .eq('workspace_members.user_id', userId);
  const { data, error } = await (
    identifier === PERSONAL_WORKSPACE_SLUG
      ? query.eq('personal', true)
      : query.eq('handle', identifier)
  ).maybeSingle();
  return !error && data?.id ? data.id : null;
}

/**
 * Buffers a realtime log entry for the signed-in user. The user comes from
 * the session and the workspace must be one they belong to; a mismatched
 * `userId`, a signed-out caller or a non-member workspace records nothing.
 * Logging never throws into the caller.
 *
 * @param wsId - Workspace UUID, handle or `personal`
 * @param userId - Expected signed-in user ID, or null
 * @param kind - Log kind (e.g. 'info', 'warn', 'error')
 * @param message - Log message, truncated to the recorder's limit
 * @param _data - Accepted for caller compatibility; not stored
 */
export async function addRealtimeLog(
  wsId: string,
  userId: string | null,
  kind: string,
  message: string,
  _data?: unknown
): Promise<void> {
  try {
    if (typeof wsId !== 'string' || wsId.length > 128) return;
    if (userId !== null && typeof userId !== 'string') return;

    const supabase = await createClient();
    const { user } = await resolveAuthenticatedSessionUser(supabase);
    if (!user?.id) return;
    if (userId !== null && userId !== user.id) return;

    const workspaceId = await resolveMemberWorkspaceId(supabase, wsId, user.id);
    if (!workspaceId) return;

    recordRealtimeLog({ wsId: workspaceId, userId: user.id, kind, message });
  } catch (error) {
    console.error('[RealtimeLogAggregator] Failed to add log:', error);
  }
}
