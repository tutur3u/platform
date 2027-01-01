import { createPolarClient } from '@tuturuuu/payment/polar/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  getPermissions,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { deleteWorkspaceErasingMira } from '../meet/mira-evidence-erasure';
import {
  GUARD_WORKSPACE_SELF_REMOVAL,
  lastManagerResponse,
  WORKSPACE_CREATOR_PROTECTED,
} from './guarded-removal';
import {
  lastMemberBillingRefusal,
  releaseOrphanedWorkspaceBilling,
} from './last-member-billing';
import { revokeSeatFromMember } from './member-seat';
import { endWorkspaceShares, withEndedShares } from './workspace-shares';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

export interface MembersRouteAuthContext {
  supabase: TypedSupabaseClient;
  user: {
    email?: string | null;
    id: string;
  };
}

export type WorkspaceRowDelete = (
  plan?: unknown
) => Promise<{ error: unknown }>;

export interface OrphanedWorkspaceCleanup {
  /** Called when the workspace row is already gone. */
  resume(wsId: string): Promise<void>;
  /** Deletes the workspace row. */
  deleteWorkspace(wsId: string, remove: WorkspaceRowDelete): Promise<void>;
}

async function deleteWorkspaceRow(
  _wsId: string,
  remove: WorkspaceRowDelete
): Promise<void> {
  const removed = await remove();
  if (removed.error) throw removed.error;
}

const directOrphanedWorkspaceCleanup: OrphanedWorkspaceCleanup = {
  resume: async () => {},
  deleteWorkspace: deleteWorkspaceRow,
};

let orphanedWorkspaceCleanup = directOrphanedWorkspaceCleanup;

/** Member-removal apps register attendance erasure around orphaned deletes. */
export function registerOrphanedWorkspaceCleanup(
  cleanup: OrphanedWorkspaceCleanup
) {
  orphanedWorkspaceCleanup = cleanup;
}

interface WorkspaceMemberRow {
  user_id: string;
  users: {
    avatar_url: string | null;
    display_name: string | null;
    email: string | null;
    id: string;
  };
}

export async function GET(
  req: NextRequest,
  { params }: Params,
  authContext?: MembersRouteAuthContext
) {
  const { wsId: id } = await params;
  const supabase = authContext?.supabase ?? (await createClient(req));

  const wsId = await normalizeWorkspaceId(id, supabase);

  if (!wsId) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const user = authContext?.user ?? (await supabase.auth.getUser()).data.user;
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }
  const { data: membership, error: membershipError } = await supabase
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (membershipError) {
    console.error('Error checking workspace membership:', membershipError);
    return NextResponse.json(
      { message: 'Error checking workspace membership' },
      { status: 500 }
    );
  }
  if (!membership) {
    return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
  }

  // Fetch workspace creator_id
  const { data: workspace } = await supabase
    .from('workspaces')
    .select('creator_id')
    .eq('id', wsId)
    .single();

  const creatorId = (workspace as { creator_id: string | null } | null)
    ?.creator_id;

  const { data, error } = await supabase
    .from('workspace_members')
    .select(
      `
      user_id,
      users!inner(
        id,
        display_name,
        avatar_url,
        ...user_private_details(email)
      )
    `
    )
    .eq('ws_id', wsId);

  if (error) {
    console.error('Error fetching workspace members:', error);
    return NextResponse.json(
      { message: 'Error fetching workspace members' },
      { status: 500 }
    );
  }

  // Transform the data to flatten the user information and add is_creator field
  // Include both id and user_id for compatibility with task assignment flows
  const members =
    (data as WorkspaceMemberRow[] | null)?.map((member) => ({
      id: member.users.id,
      user_id: member.user_id, // Include user_id for task creation consistency
      display_name: member.users.display_name,
      email: member.users.email,
      avatar_url: member.users.avatar_url,
      is_creator: member.users.id === creatorId,
    })) || [];

  return NextResponse.json({ members });
}

export async function DELETE(
  req: NextRequest,
  { params }: Params,
  authContext?: MembersRouteAuthContext
) {
  const { wsId } = await params;
  const searchParams = req.nextUrl.searchParams;

  const parsedUserId = z
    .string()
    .trim()
    .pipe(z.guid().toLowerCase())
    .nullable()
    .safeParse(searchParams.get('id'));
  if (!parsedUserId.success) {
    return NextResponse.json({ message: 'Invalid member id' }, { status: 400 });
  }
  const userId = parsedUserId.data;
  const userEmail = searchParams.get('email');
  const normalizedUserEmail = userEmail?.trim().toLowerCase() || null;

  if (!userId && !normalizedUserEmail) {
    return NextResponse.json(
      { message: 'Member id or invitation email is required' },
      { status: 400 }
    );
  }

  const supabase = authContext?.supabase ?? (await createClient(req));
  const resolvedWsId = await normalizeWorkspaceId(wsId, supabase);

  if (!resolvedWsId) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const user =
    authContext?.user ?? (await supabase.auth.getUser()).data.user ?? null;
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  // Any member may leave a workspace. The guarded function confirms the
  // membership and keeps the creator and last-manager protections.
  const isSelfLeave =
    userId !== null &&
    userId === user.id.toLowerCase() &&
    normalizedUserEmail === null;

  if (!isSelfLeave) {
    const permissions = await getPermissions({ user, wsId: resolvedWsId });
    if (
      !permissions ||
      permissions.withoutPermission('manage_workspace_members')
    ) {
      return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    }
  }

  // Authorization is complete above. Use the admin client for the scoped
  // mutations so satellite app sessions do not depend on browser RLS cookies.
  const sbAdmin = await createAdminClient({ noCookie: true });

  if (userId) {
    try {
      const refusal = await lastMemberBillingRefusal({
        actorId: user.id,
        sbAdmin,
        userId,
        wsId: resolvedWsId,
      });
      if (refusal) return refusal;
    } catch (error) {
      console.error('Error checking the billing of the last member:', error);
      return memberRemovalFailure();
    }
  }

  // Shares end first. When that fails, the person is still a member and the
  // request can be repeated, also by someone who is leaving.
  let endedShares = 0;
  try {
    // A non-member cannot leave, so their shares stay with them.
    if (!isSelfLeave || (await isMember(sbAdmin, resolvedWsId, user.id))) {
      endedShares = await endWorkspaceShares({
        sbAdmin,
        userEmail: normalizedUserEmail,
        userId,
        wsId: resolvedWsId,
      });
    }
  } catch (error) {
    console.error('Error ending workspace member shares:', error);
    return memberRemovalFailure();
  }

  if (userId) {
    try {
      const { data, error } = await sbAdmin.rpc(
        'remove_workspace_member_guarded_in_mode',
        {
          p_actor_id: user.id,
          p_guard_self: GUARD_WORKSPACE_SELF_REMOVAL,
          p_mode: 'workspace',
          p_user_id: userId,
          p_ws_id: resolvedWsId,
        }
      );
      if (error) throw error;

      switch (data) {
        case 'removed':
        case 'not_found':
          break;
        case 'creator_protected':
          return withEndedShares(
            NextResponse.json(
              {
                code: WORKSPACE_CREATOR_PROTECTED,
                message: 'Workspace creator cannot be removed',
              },
              { status: 409 }
            ),
            endedShares
          );
        case 'forbidden':
          return withEndedShares(
            NextResponse.json({ message: 'Forbidden' }, { status: 403 }),
            endedShares
          );
        case 'last_manager':
          return withEndedShares(lastManagerResponse(), endedShares);
        default:
          throw new Error('Unexpected guarded member removal response');
      }
    } catch (error) {
      console.error('Error deleting workspace member:', error);
      return withEndedShares(memberRemovalFailure(), endedShares);
    }

    await revokeSeatFromMember(
      createPolarClient,
      sbAdmin,
      resolvedWsId,
      userId
    );
  }

  try {
    await revokeWorkspaceMemberAccessRecords({
      sbAdmin,
      userEmail: normalizedUserEmail,
      userId,
      wsId: resolvedWsId,
    });
  } catch (error) {
    console.error('Error deleting workspace invitations:', error);
    return memberRemovalFailure();
  }

  // After successful removal, check if workspace is now orphaned
  const workspaceDeleted = userId
    ? await cleanupOrphanedWorkspace(resolvedWsId, user.id)
    : false;

  return NextResponse.json({
    message: 'success',
    workspace_deleted: workspaceDeleted,
  });
}

function memberRemovalFailure() {
  return NextResponse.json(
    { message: 'Error deleting workspace member' },
    { status: 500 }
  );
}

export async function revokeWorkspaceMemberAccessRecords({
  sbAdmin,
  userEmail,
  userId,
  wsId,
}: {
  sbAdmin: TypedSupabaseClient;
  userEmail: string | null;
  userId: string | null;
  wsId: string;
}) {
  let inviteUserIds: string[] = [];
  if (userEmail) {
    const { data: matchingInvites, error: matchingInvitesError } = await sbAdmin
      .from('workspace_members_and_invites')
      .select('id')
      .eq('ws_id', wsId)
      .eq('pending', true)
      .ilike('email', userEmail);

    if (matchingInvitesError) throw matchingInvitesError;

    inviteUserIds = ((matchingInvites ?? []) as Array<{ id: string | null }>)
      .map((row) => row.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
  }

  const inviteQuery = userId
    ? sbAdmin
        .from('workspace_invites')
        .delete()
        .eq('ws_id', wsId)
        .eq('user_id', userId)
    : inviteUserIds.length > 0
      ? sbAdmin
          .from('workspace_invites')
          .delete()
          .eq('ws_id', wsId)
          .in('user_id', inviteUserIds)
      : Promise.resolve({ error: null });

  const emailInviteQuery = userEmail
    ? sbAdmin
        .from('workspace_email_invites')
        .delete()
        .eq('ws_id', wsId)
        .ilike('email', userEmail)
    : Promise.resolve({ error: null });

  const results = await Promise.all([inviteQuery, emailInviteQuery]);
  const mutationError = results.find(
    (result: { error: unknown }) => result.error
  )?.error;
  if (mutationError) throw mutationError;
}

async function isMember(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<boolean> {
  const { data, error } = await sbAdmin
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/**
 * Checks if a workspace has zero remaining members after a removal.
 * If orphaned (and not personal/system), ends its free subscriptions and deletes
 * the workspace. Paid or unverified billing keeps it. Returns true if the
 * workspace was deleted.
 */
async function deleteWorkspaceWithAttendanceIntent(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  plan: unknown
): Promise<{ error: unknown }> {
  const removed = await (
    sbAdmin as unknown as {
      schema(name: 'private'): {
        rpc(
          fn: 'delete_workspace_with_attendance_intent',
          args: { p_ws_id: string; p_plan: unknown }
        ): Promise<{ data: unknown; error: unknown }>;
      };
    }
  )
    .schema('private')
    .rpc('delete_workspace_with_attendance_intent', {
      p_ws_id: wsId,
      p_plan: plan,
    });
  if (removed.error) return { error: removed.error };
  if (removed.data !== 'deleted' && removed.data !== 'not_deleted') {
    return { error: new Error('Meet attendance workspace delete failed') };
  }
  if (removed.data === 'deleted' && plan && typeof plan === 'object') {
    const record = plan as { phase?: string; sqlDone?: boolean };
    record.phase = 'confirmed';
    record.sqlDone = true;
  }
  return { error: null };
}

/** Whether the workspace has no members left. Unknown counts as not empty. */
async function hasNoMembers(sbAdmin: TypedSupabaseClient, wsId: string) {
  const { count, error } = await sbAdmin
    .from('workspace_members')
    .select('*', { count: 'exact', head: true })
    .eq('ws_id', wsId);
  if (error) console.error('Error counting workspace members:', error);
  return !error && count === 0;
}

async function cleanupOrphanedWorkspace(
  wsId: string,
  actorId: string
): Promise<boolean> {
  if (wsId === ROOT_WORKSPACE_ID) return false;

  try {
    const sbAdmin = await createAdminClient();

    // Skip personal workspaces — they should never be auto-deleted
    const { data: workspaceData } = await sbAdmin
      .from('workspaces')
      .select('personal')
      .eq('id', wsId)
      .single();

    if (!workspaceData || workspaceData.personal) {
      if (!workspaceData) {
        try {
          await orphanedWorkspaceCleanup.resume(wsId);
        } catch (resumeError) {
          console.error(
            `Failed to finish attendance erasure for workspace ${wsId}:`,
            resumeError
          );
        }
      }
      return false;
    }

    if (!(await hasNoMembers(sbAdmin, wsId))) return false;

    if (!(await releaseOrphanedWorkspaceBilling({ actorId, sbAdmin, wsId })))
      return false;

    // Ending subscriptions takes time in which somebody can accept an
    // invitation, so the members are counted again right before the deletion.
    if (!(await hasNoMembers(sbAdmin, wsId))) return false;

    // Delete the workspace. Related rows cascade with it.
    // A supplied plan is stored in that same delete.
    try {
      await orphanedWorkspaceCleanup.deleteWorkspace(wsId, async (plan) => {
        if (plan !== undefined) {
          return deleteWorkspaceWithAttendanceIntent(sbAdmin, wsId, plan);
        }
        return deleteWorkspaceErasingMira(sbAdmin, wsId);
      });
    } catch (deleteError) {
      console.error(
        `Failed to delete orphaned workspace ${wsId}:`,
        deleteError
      );
      return false;
    }

    console.log(`Deleted orphaned workspace ${wsId}`);
    return true;
  } catch (error) {
    console.error(
      `Error during orphaned workspace cleanup for ${wsId}:`,
      error
    );
    return false;
  }
}
