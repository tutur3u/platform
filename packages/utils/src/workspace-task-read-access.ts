import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether `userId` may read the tasks of workspace `wsId`.
 *
 * A personal workspace admits only its creator; a member row there is not
 * enough. Any other workspace admits a `workspace_members` row of any type,
 * guests included. A missing or malformed workspace id is denied.
 *
 * Routes that call the task read RPCs through a service-role client run this
 * before the RPC, because the RPC's own workspace check does not apply to the
 * service role. Pass a client that can read `workspaces` and
 * `workspace_members` regardless of the caller (the admin client), so the
 * answer does not depend on row-level security.
 *
 * A failed lookup throws, so the route answers 500 rather than guessing.
 */
export async function canReadWorkspaceTasks(
  client: TypedSupabaseClient,
  userId: string,
  wsId: string
): Promise<boolean> {
  if (!UUID_PATTERN.test(wsId)) return false;

  const { data: workspace, error: workspaceError } = await client
    .from('workspaces')
    .select('personal, creator_id')
    .eq('id', wsId)
    .maybeSingle();
  if (workspaceError) throw workspaceError;
  if (!workspace) return false;

  if (workspace.personal) return workspace.creator_id === userId;

  const { data: membership, error: membershipError } = await client
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .eq('user_id', userId)
    .maybeSingle();
  if (membershipError) throw membershipError;
  return membership !== null;
}
