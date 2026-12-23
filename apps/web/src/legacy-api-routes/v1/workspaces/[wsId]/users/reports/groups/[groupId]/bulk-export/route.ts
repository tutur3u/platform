import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  mapReportExportItem,
  REPORT_EXPORT_FIELDS,
} from '@tuturuuu/users-core/reports/screen-fields';
import { getReportReadGroupIds } from '@tuturuuu/users-core/routes/users/reports/group-read-access';
import { nameWithoutEmail } from '@tuturuuu/utils/person-names';
import {
  getPermissions,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const SearchParamsSchema = z.object({
  title: z.string(),
  status: z.enum(['ALL', 'APPROVED']).default('ALL'),
});

interface Params {
  params: Promise<{
    groupId: string;
    wsId: string;
  }>;
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { groupId, wsId: rawWsId } = await params;
    const wsId = await normalizeWorkspaceId(rawWsId);
    const { searchParams } = new URL(request.url);
    const parsed = SearchParamsSchema.safeParse(
      Object.fromEntries(searchParams.entries())
    );

    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid query parameters', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { title, status } = parsed.data;
    const permissions = await getPermissions({ wsId, request });

    if (!permissions) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const { containsPermission } = permissions;
    if (!containsPermission('view_user_groups_reports')) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 403 });
    }

    const accessibleGroupIds = await getReportReadGroupIds({
      request: request,
      wsId: permissions.wsId,
      canManageUsers: permissions.containsPermission('manage_users'),
    });
    const sbAdmin = await createAdminClient();
    const privateDb = sbAdmin.schema('private');

    let query = privateDb
      .from('external_user_monthly_reports_workspace_view')
      .select(
        `${REPORT_EXPORT_FIELDS}, creator_full_name, user_full_name` as const
      )
      .eq('group_id', groupId)
      .eq('user_ws_id', permissions.wsId)
      .eq('group_ws_id', permissions.wsId)
      .eq('title', title);

    if (accessibleGroupIds !== null) {
      query = query.in('group_id', accessibleGroupIds);
    }
    if (status === 'APPROVED') {
      query = query.eq('report_approval_status', 'APPROVED');
    }

    const { data, error } = await query;

    if (error) {
      console.error('Error in bulk export fetch:', error);
      return NextResponse.json(
        { message: 'Error fetching reports' },
        { status: 500 }
      );
    }

    const canViewPrivateInfo = containsPermission('view_users_private_info');
    const getName = (name: string | null) =>
      canViewPrivateInfo ? name : nameWithoutEmail(name);
    const mappedReports = (data ?? []).map((report) => ({
      ...mapReportExportItem(report),
      user_name: getName(report.user_full_name),
      creator_name: getName(report.creator_full_name),
    }));

    return NextResponse.json(mappedReports);
  } catch (error) {
    console.error('Error in bulk export API:', error);
    return NextResponse.json(
      { message: 'Internal server error' },
      { status: 500 }
    );
  }
}
