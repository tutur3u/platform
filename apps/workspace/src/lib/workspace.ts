import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import {
  createRequestLocal,
  maybeBridgeRequest,
} from '@tuturuuu/start-bridge/request-context/reader';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { User, UserPrivateDetails } from '@tuturuuu/types';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import {
  getPermissions,
  getWorkspace,
  type PermissionsResult,
} from '@tuturuuu/utils/workspace-helper';

export type WorkspaceActor = NonNullable<
  Awaited<ReturnType<typeof getSatelliteAppSessionUser>>
>;

export type AppWorkspace = NonNullable<
  Awaited<ReturnType<typeof getWorkspace>>
>;

export type WorkspaceProfileUser = (User & UserPrivateDetails) | WorkspaceUser;

const workspaceActor =
  createRequestLocal<ReturnType<typeof getSatelliteAppSessionUser>>(
    'Workspace actor'
  );
const workspaceLookups =
  createRequestLocal<Map<string, Promise<AppWorkspace | null>>>(
    'Workspace lookups'
  );

/**
 * Verified Workspace actor: app-session JWT first, shared-origin root session
 * fallback after, honoring the central logout fence.
 */
export function getWorkspaceActor() {
  if (!maybeBridgeRequest()) return getSatelliteAppSessionUser('workspace');

  const existing = workspaceActor.get();
  if (existing) return existing;
  const pending = getSatelliteAppSessionUser('workspace');
  workspaceActor.set(pending);
  return pending;
}

/**
 * Full profile row for the verified Workspace actor, read via no-cookie admin
 * client scoped strictly to the verified `actor.id` so both subdomain app
 * sessions and shared-origin root sessions resolve identically.
 */
export async function getWorkspaceCurrentUser(): Promise<WorkspaceProfileUser | null> {
  const actor = await getWorkspaceActor();
  if (!actor?.id) return null;

  const sbAdmin = await createAdminClient({ noCookie: true });
  const { data, error } = await sbAdmin
    .from('users')
    .select(
      'id, display_name, avatar_url, bio, handle, created_at, user_private_details(email, new_email, birthday, full_name, default_workspace_id)'
    )
    .eq('id', actor.id)
    .single();

  if (error || !data) return null;

  const { user_private_details, ...rest } = data;
  return { ...rest, ...user_private_details } as WorkspaceProfileUser;
}

/**
 * Default (or personal fallback) workspace for an already-verified actor ID,
 * inner-joined to the actor's own membership row.
 */
export async function getWorkspaceDefaultWorkspace(userId: string) {
  if (!userId) return null;

  try {
    const sbAdmin = await createAdminClient({ noCookie: true });
    const { data: userData, error: userError } = await sbAdmin
      .from('user_private_details')
      .select('default_workspace_id')
      .eq('user_id', userId)
      .single();

    if (userError || !userData) return null;

    const defaultWorkspaceId = userData.default_workspace_id;
    if (defaultWorkspaceId) {
      const { data: workspace, error } = await sbAdmin
        .from('workspaces')
        .select('id, name, personal, workspace_members!inner(user_id)')
        .eq('id', defaultWorkspaceId)
        .eq('workspace_members.user_id', userId)
        .single();

      if (!error && workspace) {
        return workspace;
      }
    }

    const { data: personalWorkspace, error } = await sbAdmin
      .from('workspaces')
      .select('id, name, personal, workspace_members!inner(user_id)')
      .eq('workspace_members.user_id', userId)
      .eq('personal', true)
      .limit(1)
      .maybeSingle();

    if (error || !personalWorkspace) return null;
    return personalWorkspace;
  } catch (error) {
    console.error('Error getting workspace default workspace:', error);
    return null;
  }
}

async function loadAppWorkspace(id: string): Promise<AppWorkspace | null> {
  const user = await getWorkspaceActor();
  return user?.id ? getWorkspace(id, { useAdmin: true, user }) : null;
}

export function getAppWorkspace(id: string): Promise<AppWorkspace | null> {
  if (!maybeBridgeRequest()) return loadAppWorkspace(id);

  let lookups = workspaceLookups.get();
  if (!lookups) {
    lookups = new Map();
    workspaceLookups.set(lookups);
  }
  const existing = lookups.get(id);
  if (existing) return existing;
  const pending = loadAppWorkspace(id);
  lookups.set(id, pending);
  return pending;
}

export async function getAppWorkspacePermissions(
  wsId: string,
  actor?: WorkspaceActor | null
): Promise<PermissionsResult | null> {
  const user = actor ?? (await getWorkspaceActor());
  if (!user?.id) return null;

  return getPermissions({ user, wsId });
}
