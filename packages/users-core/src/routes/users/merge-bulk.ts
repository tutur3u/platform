import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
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
import { mergeBlockedMessage, mergeBlockers } from './merge-blocked';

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

interface RpcCollisionDetail {
  table: string;
  deleted_count: number;
  pk_column: string;
  deleted_pk_values: string[];
}

interface RpcMergeResult {
  success: boolean;
  error?: string;
  source_user_id: string;
  target_user_id: string;
  migrated_tables: string[];
  collision_tables: string[];
  collision_details?: RpcCollisionDetail[];
  custom_fields_merged: number;
  source_platform_user_id?: string;
  target_platform_user_id?: string;
}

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

    const { merges } = parsed.data;

    // Validate no self-merges
    for (const merge of merges) {
      if (merge.sourceId === merge.targetId) {
        return NextResponse.json(
          { message: 'Cannot merge user with itself' },
          { status: 400 }
        );
      }
    }

    // Validate all source/target users belong to this workspace. The merge
    // permissions are checked above.
    const sbAdmin = await createAdminClient();
    const allUserIds = [
      ...new Set(merges.flatMap((m) => [m.sourceId, m.targetId])),
    ];
    const { data: wsUsers, error: wsUsersError } = await sbAdmin
      .from('workspace_users')
      .select('id')
      .eq('ws_id', wsId)
      .in('id', allUserIds);

    if (wsUsersError) {
      return NextResponse.json(
        {
          message: 'Error validating workspace membership',
          error: wsUsersError.message,
        },
        { status: 500 }
      );
    }

    const validIds = new Set((wsUsers ?? []).map((u: { id: string }) => u.id));
    const invalidIds = allUserIds.filter((id) => !validIds.has(id));
    if (invalidIds.length > 0) {
      return NextResponse.json(
        {
          message: 'Some users not found in workspace',
          invalidUserIds: invalidIds,
        },
        { status: 404 }
      );
    }

    const results: MergeResult[] = [];
    let successCount = 0;
    let failCount = 0;

    // Process merges sequentially to avoid race conditions.
    // Uses user-context client because the merge_workspace_users RPC is
    // SECURITY DEFINER (bypasses RLS internally) but validates auth.uid()
    // at the top — the admin client would have auth.uid()=NULL and fail.
    for (const merge of merges) {
      try {
        // Note: The RPC function is defined in migration but types are generated after migration is applied
        const { data, error } = await (supabase.rpc as CallableFunction)(
          'merge_workspace_users',
          {
            _source_id: merge.sourceId,
            _target_id: merge.targetId,
            _ws_id: wsId,
          }
        );

        if (error) {
          const blockedBy = mergeBlockers(error);
          console.error(
            `Error merging users ${merge.sourceId} -> ${merge.targetId}:`,
            error
          );
          results.push({
            success: false,
            error: blockedBy ? mergeBlockedMessage(blockedBy) : error.message,
            ...(blockedBy && { blockedBy }),
            sourceUserId: merge.sourceId,
            targetUserId: merge.targetId,
            migratedTables: [],
            collisionTables: [],
            customFieldsMerged: 0,
          });
          failCount++;
          continue;
        }

        const rpcResult = data as RpcMergeResult;

        if (!rpcResult.success) {
          results.push({
            success: false,
            error: rpcResult.error,
            sourceUserId: merge.sourceId,
            targetUserId: merge.targetId,
            migratedTables: [],
            collisionTables: [],
            customFieldsMerged: 0,
          });
          failCount++;
          continue;
        }

        results.push({
          success: rpcResult.success,
          sourceUserId: rpcResult.source_user_id,
          targetUserId: rpcResult.target_user_id,
          migratedTables: rpcResult.migrated_tables,
          collisionTables: rpcResult.collision_tables,
          collisionDetails: rpcResult.collision_details,
          customFieldsMerged: rpcResult.custom_fields_merged,
          sourcePlatformUserId: rpcResult.source_platform_user_id,
          targetPlatformUserId: rpcResult.target_platform_user_id,
        });
        successCount++;
      } catch (mergeError) {
        console.error(
          `Error processing merge ${merge.sourceId} -> ${merge.targetId}:`,
          mergeError
        );
        results.push({
          success: false,
          error:
            mergeError instanceof Error ? mergeError.message : 'Unknown error',
          sourceUserId: merge.sourceId,
          targetUserId: merge.targetId,
          migratedTables: [],
          collisionTables: [],
          customFieldsMerged: 0,
        });
        failCount++;
      }
    }

    const response: BulkMergeUsersResponse = {
      results,
      successCount,
      failCount,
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
