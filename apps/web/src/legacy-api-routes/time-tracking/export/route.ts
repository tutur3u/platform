import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { readTimeTrackingPage } from '@tuturuuu/utils/time-tracking-page';
import type { NextRequest } from 'next/server';
import { connection, NextResponse } from 'next/server';
import {
  getGroupedSessionsPaginated,
  type PaginationParams,
} from '@/lib/time-tracking-helper';

export async function GET(request: NextRequest) {
  await connection();

  try {
    const supabase = await createClient();

    // Check authentication
    const { user } = await resolveAuthenticatedSessionUser(supabase);

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check if user is root user
    const isRootUser = isVerifiedTuturuuuStaffSession(
      user &&
        (await getVerifiedAuthUser(
          await createAdminClient({ noCookie: true }),
          user.id
        ))
    );
    if (!isRootUser) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const permissions = await getPermissions({ user, wsId: ROOT_WORKSPACE_ID });
    if (!permissions?.containsPermission('manage_time_tracking_requests'))
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    // Get query parameters
    const { searchParams } = new URL(request.url);
    const wsId = searchParams.get('wsId') || ROOT_WORKSPACE_ID;

    // Check if workspace is root workspace
    const isRootWorkspace = wsId === ROOT_WORKSPACE_ID;
    if (!isRootWorkspace) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Parse remaining query parameters
    const period =
      (searchParams.get('period') as 'day' | 'week' | 'month') || 'day';
    const { limit, page } = readTimeTrackingPage(
      { limit: searchParams.get('limit'), page: searchParams.get('page') },
      100
    );
    const search = searchParams.get('search') || '';
    const startDate = searchParams.get('startDate') || '';
    const endDate = searchParams.get('endDate') || '';

    // Validate workspace access
    const workspaceMember = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: supabase,
    });

    if (workspaceMember.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      );
    }

    if (!workspaceMember.ok) {
      return NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      );
    }

    // Prepare pagination parameters
    const params: PaginationParams = {
      page,
      limit,
      search: search || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    };

    // Fetch paginated sessions
    const result = await getGroupedSessionsPaginated(wsId, period, params, {
      viewerUserId: user.id,
    });

    return NextResponse.json({
      data: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    console.error('Export API error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
