import type { Polar } from '@tuturuuu/payment/polar';
import { createPolarClient } from '@tuturuuu/payment/polar/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { getConfirmedAuthEmail } from '@tuturuuu/supabase/next/user';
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

function privateSchema(supabase: TypedSupabaseClient) {
  return supabase.schema('private');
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

  let authEmail: string | null = null;
  if (userId) {
    try {
      // Read before the removal, so a failed lookup leaves the membership in
      // place and the request can be repeated.
      authEmail = await loadConfirmedAuthEmail(sbAdmin, userId);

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
          return NextResponse.json(
            {
              code: WORKSPACE_CREATOR_PROTECTED,
              message: 'Workspace creator cannot be removed',
            },
            { status: 409 }
          );
        case 'forbidden':
          return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
        case 'last_manager':
          return lastManagerResponse();
        default:
          throw new Error('Unexpected guarded member removal response');
      }
    } catch (error) {
      console.error('Error deleting workspace member:', error);
      return memberRemovalFailure();
    }

    try {
      await revokeSeatFromMember(
        createPolarClient(),
        sbAdmin,
        resolvedWsId,
        userId
      );
    } catch (error) {
      console.error('Error preparing workspace member seat revocation:', error);
    }
  }

  const access = {
    sbAdmin,
    userEmail: normalizedUserEmail,
    userId,
    wsId: resolvedWsId,
  };
  const [invitations, boardShares] = await Promise.allSettled([
    revokeWorkspaceMemberAccessRecords(access),
    revokeDirectBoardGuestAccess({ ...access, authEmail }),
  ]);
  if (invitations.status === 'rejected') {
    console.error('Error deleting workspace invitations:', invitations.reason);
  }
  if (boardShares.status === 'rejected') {
    console.error(
      'Error revoking direct board guest access:',
      boardShares.reason
    );
  }
  if (invitations.status === 'rejected' || boardShares.status === 'rejected') {
    return memberRemovalFailure();
  }

  // After successful removal, check if workspace is now orphaned
  const workspaceDeleted = userId
    ? await cleanupOrphanedWorkspace(resolvedWsId)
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

/** The email that selects a person's email shares, or null without one. */
async function loadConfirmedAuthEmail(
  sbAdmin: TypedSupabaseClient,
  userId: string
): Promise<string | null> {
  const { data, error } = await sbAdmin.auth.admin.getUserById(userId);
  // An id without an account holds no email shares.
  if (error?.code === 'user_not_found') return null;
  if (error) throw error;
  return data.user ? getConfirmedAuthEmail(data.user) : null;
}

/**
 * Ends the board shares a person holds in a workspace: those for `userId`, for
 * the `userEmail` named in the request, and for `authEmail`, the confirmed Auth
 * email that board access matches. Shares for anyone else stay, and a share
 * created afterwards works as usual.
 */
export async function revokeDirectBoardGuestAccess({
  authEmail = null,
  sbAdmin,
  userEmail,
  userId,
  wsId,
}: {
  authEmail?: string | null;
  sbAdmin: TypedSupabaseClient;
  userEmail: string | null;
  userId: string | null;
  wsId: string;
}) {
  const emails = new Set(
    [userEmail, authEmail].filter((email): email is string => Boolean(email))
  );
  if (!userId && emails.size === 0) return;

  const { data: boards, error: boardsError } = await sbAdmin
    .from('workspace_boards')
    .select('id')
    .eq('ws_id', wsId);

  if (boardsError) throw boardsError;
  const boardIds = (boards ?? []).map((board: { id: string }) => board.id);
  if (boardIds.length === 0) return;

  const deletes = [];
  if (userId) {
    deletes.push(
      sbAdmin
        .from('task_board_shares')
        .delete()
        .in('board_id', boardIds)
        .eq('shared_with_user_id', userId)
    );
  }
  for (const email of emails) {
    deletes.push(
      sbAdmin
        .from('task_board_shares')
        .delete()
        .in('board_id', boardIds)
        .eq('shared_with_email', email)
    );
  }

  const results = await Promise.all(deletes);
  const deleteError = results.find(
    (result: { error: unknown | null }) => result.error
  )?.error;
  if (deleteError) throw deleteError;
}

/**
 * Checks if a workspace has zero remaining members after a removal.
 * If orphaned (and not personal/system), cancels any active Polar subscription
 * and deletes the workspace. Returns true if the workspace was deleted.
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

async function cleanupOrphanedWorkspace(wsId: string): Promise<boolean> {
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

    // Count remaining members (admin client needed since user just left)
    const { count, error: countError } = await sbAdmin
      .from('workspace_members')
      .select('*', { count: 'exact', head: true })
      .eq('ws_id', wsId);

    if (countError) {
      console.error('Error counting workspace members:', countError);
      return false;
    }

    if ((count ?? 0) > 0) return false;

    // Workspace is orphaned — cancel active subscription (best-effort)
    try {
      const { data: subscription } = await sbAdmin
        .from('workspace_subscriptions')
        .select('polar_subscription_id')
        .eq('ws_id', wsId)
        .neq('status', 'canceled')
        .maybeSingle();

      if (subscription?.polar_subscription_id) {
        const polar = createPolarClient();
        await polar.subscriptions.revoke({
          id: subscription.polar_subscription_id,
        });
        console.log(
          `Revoked Polar subscription ${subscription.polar_subscription_id} for orphaned workspace ${wsId}`
        );
      }
    } catch (subError) {
      console.error(
        `Failed to revoke subscription for orphaned workspace ${wsId}:`,
        subError
      );
      // Continue — Polar webhook reconciliation will catch this
    }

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

/**
 * Revokes a Polar seat from a workspace member
 * Best-effort: logs warning if seat not found but doesn't throw
 */
async function revokeSeatFromMember(
  polar: Polar,
  supabase: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<void> {
  // Fetch active subscription
  const { data: subscription } = await supabase
    .from('workspace_subscriptions')
    .select('polar_subscription_id, product_id')
    .eq('ws_id', wsId)
    .eq('status', 'active')
    .single();

  const { data: product } = subscription?.product_id
    ? await privateSchema(supabase)
        .from('workspace_subscription_products')
        .select('pricing_model')
        .eq('id', subscription.product_id)
        .maybeSingle()
    : { data: null };

  // No active subscription or not seat-based
  if (!subscription || product?.pricing_model !== 'seat_based') {
    return; // Skip for non-seat-based subscriptions
  }

  try {
    const customer = await polar.customers.getExternal({
      externalId: userId,
    });

    if (!customer) {
      console.warn(
        `No Polar customer found for user ${userId} - cannot revoke seat`
      );
      return;
    }

    // List all seats for this subscription
    const seatsList = await polar.customerSeats.listSeats({
      subscriptionId: subscription.polar_subscription_id!,
    });

    // Match seats using Polar's internal customer id, not the app user id.
    const userSeat = seatsList.seats.find((seat) => {
      return seat.customerId === customer.id;
    });

    if (!userSeat) {
      console.warn(
        `No Polar seat found for user ${userId} in workspace ${wsId} - may have already been revoked`
      );
      return;
    }

    // Revoke the seat
    await polar.customerSeats.revokeSeat({
      seatId: userSeat.id,
    });

    console.log(
      `Revoked Polar seat ${userSeat.id} from user ${userId} in workspace ${wsId}`
    );
  } catch (error) {
    // Best-effort: log error but don't throw
    console.error(`Failed to revoke Polar seat for user ${userId}:`, error);
  }
}
