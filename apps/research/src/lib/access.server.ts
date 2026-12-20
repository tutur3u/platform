import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { readWorkspaceSecretValues } from '@tuturuuu/utils/workspace-secrets/read';
import { type ResearchAccess, resolveResearchAccess } from './access';
import { canManageResearchSettings, LANDING_CANDIDATE_LIMIT } from './landing';

type SessionUser = Awaited<ReturnType<typeof getSatelliteAppSessionUser>>;

const RESEARCH_FLAG_SECRET = 'research_app';
/** The verified Research actor: app session first, shared-origin session after. */
export function readResearchUser(): Promise<SessionUser> {
  return getSatelliteAppSessionUser('research').catch(() => null);
}

/**
 * Server adapter for the Research access policy: membership is read for the
 * verified actor only, and the flag is the single `research_app` secret row
 * of the workspace (its value column alone, never the workspace's other
 * secrets).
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
    // App-session projections have no linked identities and fail this check.
    isStaff: () => isVerifiedTuturuuuStaffSession(user),
    getMemberWorkspaceId: (requestedWsId, userId) =>
      readMemberWorkspaceId(requestedWsId, userId, user),
    isResearchEnabled: async (workspaceId) => {
      const admin = await createAdminClient({ noCookie: true });
      const rows = await readWorkspaceSecretValues(admin, workspaceId, [
        RESEARCH_FLAG_SECRET,
      ]).catch((error: { code?: string }) => {
        console.error('Research access: flag lookup failed', error?.code);
        return null;
      });
      return rows?.[0]?.value === 'true';
    },
  });
  return { access, user };
}

/**
 * The workspace id when `userId` is a member of `wsId`, else null. One admin
 * query selects only the workspace id, inner-joined to the actor's own
 * membership row, so a workspace the actor does not belong to returns no row
 * and no other member is read.
 */
export async function readMemberWorkspaceId(
  wsId: string,
  userId: string,
  actor: SessionUser
): Promise<string | null> {
  if (
    !actor ||
    actor.id !== userId ||
    !isVerifiedTuturuuuStaffSession(actor) ||
    resolveWorkspaceId(wsId.trim()) !== ROOT_WORKSPACE_ID
  )
    return null;
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin
    .from('workspaces')
    .select('id, workspace_members!inner()')
    .eq('workspace_members.user_id', actor.id)
    .eq('workspace_members.type', 'MEMBER')
    .eq('id', ROOT_WORKSPACE_ID)
    .limit(1);
  if (error) {
    console.error('Research access: membership lookup failed', error.code);
    return null;
  }
  return data?.[0]?.id === ROOT_WORKSPACE_ID ? ROOT_WORKSPACE_ID : null;
}

/** Never enumerate other workspaces, even for staff. */
export async function listMemberWorkspaceIds(user: NonNullable<SessionUser>) {
  if (!isVerifiedTuturuuuStaffSession(user)) return [];
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin
    .from('workspace_members')
    .select('ws_id')
    .eq('user_id', user.id)
    .eq('type', 'MEMBER')
    .eq('ws_id', ROOT_WORKSPACE_ID)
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
  if (
    workspaceId !== ROOT_WORKSPACE_ID ||
    !isVerifiedTuturuuuStaffSession(user)
  )
    return false;
  const permissions = await getPermissions({ user, wsId: workspaceId }).catch(
    () => null
  );
  if (!permissions || permissions.membershipType !== 'MEMBER') return false;
  return canManageResearchSettings((permission) =>
    permissions.containsPermission(permission)
  );
}
