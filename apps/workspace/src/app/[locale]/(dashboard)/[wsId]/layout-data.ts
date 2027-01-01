import { SEAT_ACTIVE_STATUSES } from '@tuturuuu/payment-core/subscription-constants';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type {
  User,
  UserPrivateDetails,
  Workspace,
  WorkspaceProductTier,
} from '@tuturuuu/types';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import {
  PERSONAL_WORKSPACE_SLUG,
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
} from '@tuturuuu/utils/constants';
import { isPolarWorkspaceSetupEnabled } from '@/lib/polar-config';

type DashboardPrincipal = {
  email: string | null;
  id: string;
};

type WorkspaceWithMembers = Workspace & {
  workspace_members?: { user_id: string }[] | null;
};

export type DashboardLayoutUser = (User & UserPrivateDetails) | WorkspaceUser;

export type DashboardLayoutWorkspace = Workspace & {
  joined: boolean;
  needsSubscriptionSetup: boolean;
  tier: WorkspaceProductTier | null;
};

async function createDashboardAdminClient(options?: { noCookie?: boolean }) {
  const { createAdminClient } = await import('@tuturuuu/supabase/next/server');

  return createAdminClient(options);
}

function isWorkspaceUuidLiteral(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
    value.trim()
  );
}

function isDirectWorkspaceLookupIdentifier(id: string): boolean {
  const normalized = id.trim().toLowerCase();
  const workspaceHandlePattern = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/u;

  return (
    normalized === PERSONAL_WORKSPACE_SLUG.toLowerCase() ||
    normalized === ROOT_WORKSPACE_ID.toLowerCase() ||
    normalized === 'internal' ||
    isWorkspaceUuidLiteral(normalized) ||
    workspaceHandlePattern.test(normalized)
  );
}

async function resolveDashboardPrincipal(): Promise<DashboardPrincipal | null> {
  const { getSatelliteAppSessionUser } =
    await import('@tuturuuu/satellite/auth');
  const user = await getSatelliteAppSessionUser('workspace');

  if (!user?.id) return null;

  return {
    email: user.email ?? null,
    id: user.id,
  };
}

async function getDashboardLayoutUser(
  supabase: TypedSupabaseClient,
  userId: string
): Promise<DashboardLayoutUser | null> {
  const { data, error } = await supabase
    .from('users')
    .select(
      'id, display_name, avatar_url, bio, handle, created_at, user_private_details(email, new_email, birthday, full_name, default_workspace_id)'
    )
    .eq('id', userId)
    .single();

  if (error || !data) return null;

  const { user_private_details, ...rest } = data;

  return { ...rest, ...user_private_details } as DashboardLayoutUser;
}

async function getDashboardLayoutWorkspace(
  id: string,
  principal: DashboardPrincipal
): Promise<DashboardLayoutWorkspace | null> {
  if (!isDirectWorkspaceLookupIdentifier(id)) return null;

  const workspaceClient = await createDashboardAdminClient({ noCookie: true });
  const resolvedWorkspaceId = resolveWorkspaceId(id);

  let workspace: Workspace | null = null;
  let joined = false;

  if (id.toUpperCase() === PERSONAL_WORKSPACE_SLUG.toUpperCase()) {
    const { data, error } = await workspaceClient
      .from('workspaces')
      .select('*, workspace_members!inner(user_id)')
      .eq('personal', true)
      .eq('workspace_members.user_id', principal.id)
      .single();

    if (error || !data) return null;

    const { workspace_members: workspaceMembers, ...rest } =
      data as WorkspaceWithMembers;
    workspace = rest;
    joined = Boolean(
      workspaceMembers?.some((member) => member.user_id === principal.id)
    );
  } else {
    const workspaceQuery = workspaceClient.from('workspaces').select('*');
    if (isWorkspaceUuidLiteral(resolvedWorkspaceId)) {
      workspaceQuery.eq('id', resolvedWorkspaceId);
    } else {
      workspaceQuery.eq('handle', id.trim().toLowerCase());
    }

    const { data, error } = await workspaceQuery.maybeSingle();
    if (error || !data) return null;

    workspace = data as Workspace;
    const { data: membership } = await workspaceClient
      .from('workspace_members')
      .select('user_id')
      .eq('ws_id', workspace.id)
      .eq('user_id', principal.id)
      .maybeSingle();

    joined = Boolean(membership?.user_id === principal.id);
  }

  if (!joined) {
    return { ...workspace, joined, needsSubscriptionSetup: false, tier: null };
  }

  const { readWorkspaceTier } = await import('@tuturuuu/utils/workspace-tier');
  const [tier, activeSubscription] = await Promise.all([
    readWorkspaceTier(workspaceClient, workspace.id),
    isPolarWorkspaceSetupEnabled()
      ? workspaceClient
          .from('workspace_subscriptions')
          .select('product_id')
          .eq('ws_id', workspace.id)
          .in('status', SEAT_ACTIVE_STATUSES)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : null,
  ]);

  return {
    ...workspace,
    joined,
    needsSubscriptionSetup: Boolean(
      activeSubscription &&
      !activeSubscription.error &&
      !activeSubscription.data?.product_id
    ),
    tier,
  };
}

export async function getDashboardLayoutData(id: string): Promise<{
  user: DashboardLayoutUser | null;
  workspace: DashboardLayoutWorkspace | null;
}> {
  const principal = await resolveDashboardPrincipal();

  if (!principal) {
    return {
      user: null,
      workspace: null,
    };
  }

  const adminClient = await createDashboardAdminClient({ noCookie: true });
  const [user, workspace] = await Promise.all([
    getDashboardLayoutUser(adminClient as TypedSupabaseClient, principal.id),
    getDashboardLayoutWorkspace(id, principal),
  ]);

  return {
    user,
    workspace,
  };
}
