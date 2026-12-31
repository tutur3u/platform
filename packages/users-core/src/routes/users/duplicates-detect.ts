import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type {
  DuplicateCluster,
  DuplicateDetectionResponse,
  DuplicateUser,
} from '@tuturuuu/types/primitives';
import {
  getPermissions,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';

const REFERRAL_CHUNK_SIZE = 50;

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

interface RawDuplicateRow {
  cluster_id: number;
  match_reason: 'email' | 'phone' | 'both';
  user_id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  is_linked: boolean;
  linked_platform_user_id: string | null;
  created_at: string;
}

export async function POST(req: Request, { params }: Params) {
  try {
    const { wsId: rawWsId } = await params;
    const wsId = await normalizeWorkspaceId(rawWsId);

    // Check permissions - require view_users_private_info to access email/phone
    const permissions = await getPermissions({ wsId, request: req });
    if (!permissions) {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }
    const { withoutPermission } = permissions;
    if (withoutPermission('view_users_private_info')) {
      return NextResponse.json(
        { message: 'Insufficient permissions to detect duplicate users' },
        { status: 403 }
      );
    }

    const supabase = await createClient(req);

    // Call the RPC function to detect duplicates
    // Note: The RPC function is defined in migration but types are generated after migration is applied
    const { data: rawData, error } = await (supabase.rpc as CallableFunction)(
      'detect_duplicate_workspace_users',
      {
        _ws_id: wsId,
      }
    );

    if (error) {
      console.error('Error detecting duplicate users:', error);
      return NextResponse.json(
        { message: 'Error detecting duplicate users', error: error.message },
        { status: 500 }
      );
    }

    const rows = (rawData ?? []) as RawDuplicateRow[];
    const referralCounts = await countReferrals(
      wsId,
      rows.map((row) => row.user_id)
    );

    // Transform raw data into clustered format
    const clusters = transformToClusters(rows, referralCounts);

    const response: DuplicateDetectionResponse = {
      clusters,
      totalDuplicates: rows.length,
    };

    return NextResponse.json(response);
  } catch (error) {
    console.error('Error detecting duplicate users:', error);
    return NextResponse.json(
      {
        message:
          error instanceof Error ? error.message : 'Internal server error',
      },
      { status: 500 }
    );
  }
}

/**
 * Counts the people that each user has referred. Archived people count too:
 * they also lose the link when their referrer is merged away.
 */
async function countReferrals(wsId: string, userIds: string[]) {
  const counts = new Map<string, number>();
  if (userIds.length === 0) return counts;

  const sbAdmin = await createAdminClient({ noCookie: true });
  const ids = [...new Set(userIds)];
  const chunks = Array.from(
    { length: Math.ceil(ids.length / REFERRAL_CHUNK_SIZE) },
    (_, index) =>
      ids.slice(index * REFERRAL_CHUNK_SIZE, (index + 1) * REFERRAL_CHUNK_SIZE)
  );
  const results = await Promise.all(
    chunks.map((chunk) =>
      sbAdmin
        .from('workspace_users')
        .select('referred_by')
        .eq('ws_id', wsId)
        .in('referred_by', chunk)
    )
  );
  for (const { data, error } of results) {
    if (error) throw error;
    for (const { referred_by: id } of data ?? []) {
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Transforms raw duplicate rows from the RPC into clustered format
 */
function transformToClusters(
  rows: RawDuplicateRow[],
  referralCounts: Map<string, number>
): DuplicateCluster[] {
  if (rows.length === 0) {
    return [];
  }

  const clusterMap = new Map<number, DuplicateCluster>();

  for (const row of rows) {
    const user: DuplicateUser = {
      id: row.user_id,
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
      isLinked: row.is_linked,
      linkedPlatformUserId: row.linked_platform_user_id,
      createdAt: row.created_at,
      referralCount: referralCounts.get(row.user_id) ?? 0,
    };

    const existing = clusterMap.get(row.cluster_id);
    if (existing) {
      existing.users.push(user);
    } else {
      clusterMap.set(row.cluster_id, {
        clusterId: row.cluster_id,
        matchReason: row.match_reason,
        users: [user],
        suggestedTargetId: '', // Will be set after all users are added
      });
    }
  }

  // Set suggested target for each cluster (first user - linked or oldest)
  const clusters = Array.from(clusterMap.values());
  for (const cluster of clusters) {
    // Users are already ordered by the RPC: linked first, then by created_at
    if (cluster.users.length > 0) {
      cluster.suggestedTargetId = cluster.users[0]!.id;
    }
  }

  return clusters;
}
