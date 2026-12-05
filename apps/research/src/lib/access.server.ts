import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { getPermissions, getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { type ResearchAccess, resolveResearchAccess } from './access';
import { canManageResearchSettings, LANDING_CANDIDATE_LIMIT } from './landing';

type SessionUser = Awaited<ReturnType<typeof getSatelliteAppSessionUser>>;

/** The verified Research actor: app session first, shared-origin session after. */
export function readResearchUser(): Promise<SessionUser> {
  return getSatelliteAppSessionUser('research');
}

/**
 * Server adapter for the Research access policy: the workspace lookup is
 * threaded through the verified actor, and the flag is the workspace's
 * `research_app` secret.
 */
export async function readResearchAccess(
  wsId: string,
  knownUser?: SessionUser
): Promise<{ access: ResearchAccess; user: SessionUser }> {
  let user: SessionUser = knownUser ?? null;
  const access = await resolveResearchAccess(wsId, {
    getUserId: async () => {
      if (knownUser === undefined) user = await readResearchUser();
      return user?.id ?? null;
    },
    getMemberWorkspaceId: (requestedWsId, userId) =>
      readMemberWorkspaceId(requestedWsId, userId, user),
    isResearchEnabled: (workspaceId) =>
      getFeatureFlag(workspaceId, 'research_app'),
  });
  return { access, user };
}

/**
 * The workspace id when `userId` is a member of `wsId`, else null. The
 * lookup runs on the admin client, so membership comes only from `joined`,
 * computed for the verified actor, and an actor that is not `userId` never
 * answers for it.
 */
export async function readMemberWorkspaceId(
  wsId: string,
  userId: string,
  actor: SessionUser
): Promise<string | null> {
  if (!actor || actor.id !== userId) return null;
  const workspace = await getWorkspace(wsId, { useAdmin: true, user: actor });
  return workspace?.joined ? workspace.id : null;
}

/** The actor's workspaces, oldest membership first, bounded. */
export async function listMemberWorkspaceIds(userId: string) {
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin
    .from('workspace_members')
    .select('ws_id')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(LANDING_CANDIDATE_LIMIT);
  if (error) {
    console.error('Research landing: membership lookup failed', error.code);
    return [];
  }
  return (data ?? []).map((row) => row.ws_id);
}

/** Whether the actor may change project rules in the workspace. */
export async function readCanManageSettings(
  workspaceId: string,
  user: NonNullable<SessionUser>
): Promise<boolean> {
  const permissions = await getPermissions({ user, wsId: workspaceId }).catch(
    () => null
  );
  if (!permissions) return false;
  return canManageResearchSettings((permission) =>
    permissions.containsPermission(permission)
  );
}
