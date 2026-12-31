import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import type {
  BulkMergeUsersRequest,
  BulkMergeUsersResponse,
  MergeResult,
} from '@tuturuuu/types/primitives';
import { MAX_SHORT_TEXT_LENGTH } from '@tuturuuu/utils/constants';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

const MergeItemSchema = z.object({
  sourceId: z.guid(),
  targetId: z.guid(),
});

const BulkMergeRequestSchema = z.object({
  merges: z.array(MergeItemSchema).min(1).max(MAX_SHORT_TEXT_LENGTH), // Limit to 100 merges at a time
});

const MERGE_ONE_AT_A_TIME =
  'Nothing was changed. Please reload the page and merge contacts one at a time. / Chưa có gì thay đổi. Vui lòng tải lại trang và hợp nhất từng liên hệ một.';

export async function POST(req: Request, { params }: Params) {
  try {
    const { wsId: rawWsId } = await params;
    const wsId = await normalizeWorkspaceId(rawWsId);

    // Verify the caller is a workspace member
    const supabase = await createClient();
    const { user } = await resolveAuthenticatedSessionUser(supabase);
    if (!user) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const membership = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json(
        { message: 'Not a member of this workspace' },
        { status: 403 }
      );
    }

    // Check permissions - require both delete_users and update_users
    const permissions = await getPermissions({ wsId });
    if (!permissions) {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }
    const { withoutPermission } = permissions;
    if (
      withoutPermission('delete_users') ||
      withoutPermission('update_users')
    ) {
      return NextResponse.json(
        { message: 'Insufficient permissions to merge users' },
        { status: 403 }
      );
    }

    // Validate request body
    const body = (await req.json()) as BulkMergeUsersRequest;
    const parsed = BulkMergeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid request body', errors: parsed.error.issues },
        { status: 400 }
      );
    }

    // Nothing is read or written: contacts are merged one at a time for now. A
    // page opened earlier shows the reason only from an answer per pair.
    const results = parsed.data.merges.map(
      ({ sourceId, targetId }): MergeResult => ({
        success: false,
        error: MERGE_ONE_AT_A_TIME,
        blockedBy: ['one_at_a_time'],
        sourceUserId: sourceId,
        targetUserId: targetId,
        migratedTables: [],
        collisionTables: [],
        customFieldsMerged: 0,
      })
    );
    const response: BulkMergeUsersResponse = {
      results,
      successCount: 0,
      failCount: results.length,
    };

    return NextResponse.json(response);
  } catch (error) {
    console.error('Error in bulk merge:', error);
    return NextResponse.json(
      {
        message:
          error instanceof Error ? error.message : 'Internal server error',
      },
      { status: 500 }
    );
  }
}
