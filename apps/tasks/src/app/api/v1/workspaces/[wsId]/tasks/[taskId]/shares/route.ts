import type { SupabaseClient } from '@tuturuuu/supabase';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { validate } from 'uuid';
import { z } from 'zod';
import {
  type TaskShareAccessResult,
  verifyTaskShareAccess,
  verifyTaskSharingEnabled,
} from '@/lib/task-perm-helper';
import {
  resolveMemberTaskPermission,
  type TaskSharePermission,
} from '@/lib/task-share-permission';

interface ShareParams {
  wsId: string;
  taskId: string;
}

const createShareSchema = z.object({
  email: z.string().email().optional(),
  userId: z.guid().optional(),
  permission: z.enum(['view', 'edit']).default('view'),
});

/** Matches `value` literally in an ilike filter: %, _ and backslash are escaped. */
function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, '\\$&');
}

/**
 * Recipients are addressable by account only when they share the workspace.
 * Anyone else is handled as an email invite, so the response never reveals
 * whether an address or id belongs to an account.
 */
async function isWorkspaceCoMember(
  supabase: SupabaseClient,
  wsId: string,
  userId: string
) {
  const membership = await verifyWorkspaceMembershipType({
    wsId,
    userId,
    supabase,
  });
  return membership.ok;
}

/** Only an addressable co-member's account id is ever echoed back. */
function presentShare<T extends { shared_with_user_id?: string | null }>(
  share: T | null,
  addressableUserId: string | null
) {
  if (!share) return share;
  return share.shared_with_user_id === addressableUserId
    ? share
    : { ...share, shared_with_user_id: null };
}

/** Nobody gives more access than they have, to others or to themselves. */
async function refuseBeyondOwnPermission(
  {
    boardId,
    normalizedWsId,
    sbAdmin,
    taskId,
    user,
  }: Extract<TaskShareAccessResult, { success: true }>['data'],
  permission: TaskSharePermission
) {
  if (permission !== 'edit') return null;
  const own = await resolveMemberTaskPermission({
    adminClient: sbAdmin,
    boardId,
    taskId,
    user,
    wsId: normalizedWsId,
  });
  return own === 'edit'
    ? null
    : NextResponse.json(
        {
          code: 'TASK_SHARE_EDIT_NOT_ALLOWED',
          error: 'You can share this task for viewing only',
        },
        { status: 403 }
      );
}

/** A share names a new giver only when it gives more than before. */
function permissionChange(
  current: TaskSharePermission,
  next: TaskSharePermission,
  userId: string
) {
  return current === 'view' && next === 'edit'
    ? { permission: next, shared_by_user_id: userId }
    : { permission: next };
}

const updateShareSchema = z.object({
  id: z.guid(),
  permission: z.enum(['view', 'edit']),
});

export async function GET(
  _: NextRequest,
  { params }: { params: Promise<ShareParams> }
): Promise<NextResponse> {
  try {
    const { wsId, taskId } = await params;
    const access = await verifyTaskShareAccess(wsId, taskId);

    if (!access.success) {
      return access.response;
    }

    const { sbAdmin, taskId: validatedTaskId } = access.data;

    // Get all shares for this task
    const { data: shares, error: sharesError } = await sbAdmin
      .from('task_shares')
      .select(
        `
        id,
        task_id,
        shared_with_user_id,
        shared_with_email,
        permission,
        shared_by_user_id,
        created_at,
        users:shared_with_user_id (
          id,
          display_name,
          handle,
          avatar_url
        )
      `
      )
      .eq('task_id', validatedTaskId)
      .order('created_at', { ascending: false });

    if (sharesError) {
      console.error('Error fetching shares:', sharesError);
      return NextResponse.json(
        { error: 'Failed to fetch shares' },
        { status: 500 }
      );
    }

    return NextResponse.json({ shares });
  } catch (error) {
    console.error('Error in GET /shares:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<ShareParams> }
): Promise<NextResponse> {
  try {
    const { wsId, taskId } = await params;
    const access = await verifyTaskShareAccess(wsId, taskId);

    if (!access.success) {
      return access.response;
    }

    const {
      sbAdmin,
      supabase,
      user,
      normalizedWsId,
      taskId: validatedTaskId,
    } = access.data;

    let body: unknown;
    try {
      body = await request.json();
    } catch (parseError) {
      return NextResponse.json(
        {
          error: 'Invalid JSON',
          details:
            parseError instanceof Error ? parseError.message : 'Parse error',
        },
        { status: 400 }
      );
    }

    const validationResult = createShareSchema.safeParse(body);

    if (!validationResult.success) {
      return NextResponse.json(
        { error: 'Invalid request body', details: validationResult.error },
        { status: 400 }
      );
    }

    const { email, userId, permission } = validationResult.data;

    if (!email && !userId) {
      return NextResponse.json(
        { error: 'Either email or userId must be provided' },
        { status: 400 }
      );
    }

    const refused = await refuseBeyondOwnPermission(access.data, permission);
    if (refused) return refused;

    const requestedEmail = email?.toLowerCase() || null;
    let normalizedEmail = requestedEmail;
    let normalizedUserId: string | null = null;

    if (userId) {
      // Unknown ids and non-members get the same answer.
      if (!(await isWorkspaceCoMember(supabase, normalizedWsId, userId))) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }
      normalizedUserId = userId;
    } else if (requestedEmail) {
      // Exact, case-insensitive match: wildcards in the address are literal.
      const { data: userPrivateDetails } = await supabase
        .from('user_private_details')
        .select('user_id')
        .ilike('email', escapeLikePattern(requestedEmail))
        .maybeSingle();
      const matchedUserId = userPrivateDetails?.user_id ?? null;

      if (
        matchedUserId &&
        (await isWorkspaceCoMember(supabase, normalizedWsId, matchedUserId))
      ) {
        normalizedUserId = matchedUserId;
        normalizedEmail = null;
      }
    }

    if (!normalizedUserId && !normalizedEmail) {
      return NextResponse.json(
        { error: 'Invalid share recipient' },
        { status: 400 }
      );
    }

    // Look for an existing share by account first, then by address, with
    // separate parameterized filters.
    const findShare = (
      column: 'shared_with_user_id' | 'shared_with_email',
      value: string
    ) => {
      const query = sbAdmin
        .from('task_shares')
        .select('id, permission')
        .eq('task_id', validatedTaskId);
      return (
        column === 'shared_with_email'
          ? query.ilike(column, escapeLikePattern(value))
          : query.eq(column, value)
      )
        .limit(1)
        .maybeSingle();
    };

    let existingShare: { id: string; permission: TaskSharePermission } | null =
      null;
    if (normalizedUserId) {
      existingShare = (await findShare('shared_with_user_id', normalizedUserId))
        .data;
    }
    if (!existingShare && requestedEmail) {
      existingShare = (await findShare('shared_with_email', requestedEmail))
        .data;
    }

    if (existingShare) {
      // Update existing share
      const { data: share, error: updateError } = await sbAdmin
        .from('task_shares')
        .update(permissionChange(existingShare.permission, permission, user.id))
        .eq('id', existingShare.id)
        .eq('task_id', validatedTaskId)
        .select()
        .single();

      if (updateError) {
        console.error('Error updating existing share:', updateError);
        return NextResponse.json(
          { error: 'Failed to update share' },
          { status: 500 }
        );
      }

      return NextResponse.json(
        { share: presentShare(share, normalizedUserId) },
        { status: 200 }
      );
    }

    const sharingDenied = await verifyTaskSharingEnabled(
      supabase,
      validatedTaskId
    );
    if (sharingDenied) return sharingDenied;

    // Create new share
    const { data: share, error: shareError } = await sbAdmin
      .from('task_shares')
      .insert({
        task_id: validatedTaskId,
        shared_with_user_id: normalizedUserId,
        shared_with_email: normalizedEmail,
        permission,
        shared_by_user_id: user.id,
      })
      .select()
      .single();

    if (shareError) {
      if (shareError.code === '23505') {
        // Unique constraint violation
        return NextResponse.json(
          { error: 'This user already has access to this task' },
          { status: 409 }
        );
      }
      console.error('Error creating share:', shareError);
      return NextResponse.json(
        { error: 'Failed to create share' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { share: presentShare(share, normalizedUserId) },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error in POST /shares:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<ShareParams> }
): Promise<NextResponse> {
  try {
    const { wsId, taskId } = await params;
    const access = await verifyTaskShareAccess(wsId, taskId);

    if (!access.success) {
      return access.response;
    }

    const { sbAdmin, taskId: validatedTaskId } = access.data;

    const { searchParams } = new URL(request.url);
    const shareId = searchParams.get('id');

    if (!shareId || !validate(shareId)) {
      return NextResponse.json({ error: 'Invalid share ID' }, { status: 400 });
    }

    // The task was checked above; a share of another task stays untouched.
    const { count, error: deleteError } = await sbAdmin
      .from('task_shares')
      .delete({ count: 'exact' })
      .eq('id', shareId)
      .eq('task_id', validatedTaskId);

    if (deleteError) {
      console.error('Error deleting share:', deleteError);
      return NextResponse.json(
        { error: 'Failed to delete share' },
        { status: 500 }
      );
    }

    if (count === 0) {
      return NextResponse.json({ error: 'Share not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error in DELETE /shares:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<ShareParams> }
): Promise<NextResponse> {
  try {
    const { wsId, taskId } = await params;
    const access = await verifyTaskShareAccess(wsId, taskId);

    if (!access.success) {
      return access.response;
    }

    const { sbAdmin, taskId: validatedTaskId, user } = access.data;

    let body: unknown;
    try {
      body = await request.json();
    } catch (parseError) {
      return NextResponse.json(
        {
          error: 'Invalid JSON',
          details:
            parseError instanceof Error ? parseError.message : 'Parse error',
        },
        { status: 400 }
      );
    }

    const validationResult = updateShareSchema.safeParse(body);

    if (!validationResult.success) {
      return NextResponse.json(
        { error: 'Invalid request body', details: validationResult.error },
        { status: 400 }
      );
    }

    const { id: shareId, permission } = validationResult.data;

    const refused = await refuseBeyondOwnPermission(access.data, permission);
    if (refused) return refused;

    // The task was checked above; a share of another task stays untouched.
    const { data: current, error: currentError } = await sbAdmin
      .from('task_shares')
      .select('permission')
      .eq('id', shareId)
      .eq('task_id', validatedTaskId)
      .maybeSingle();

    if (currentError) {
      console.error('Error loading share:', currentError);
      return NextResponse.json(
        { error: 'Failed to update share' },
        { status: 500 }
      );
    }
    if (!current) {
      return NextResponse.json({ error: 'Share not found' }, { status: 404 });
    }

    const { data: share, error: updateError } = await sbAdmin
      .from('task_shares')
      .update(permissionChange(current.permission, permission, user.id))
      .eq('id', shareId)
      .eq('task_id', validatedTaskId)
      .select()
      .single();

    if (updateError) {
      console.error('Error updating share:', updateError);
      return NextResponse.json(
        { error: 'Failed to update share' },
        { status: 500 }
      );
    }

    return NextResponse.json({ share });
  } catch (error) {
    console.error('Error in PATCH /shares:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
