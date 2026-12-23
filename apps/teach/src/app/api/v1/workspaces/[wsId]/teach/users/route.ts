import { requireTeachWorkspaceAccess } from '@tuturuuu/education-core/teach/api';
import { nameWithoutEmail } from '@tuturuuu/utils/person-names';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

const RouteParamsSchema = z.object({
  wsId: z.string().min(1),
});

export const GET = withSessionAuth(
  async (
    request,
    context,
    params: { wsId: string } | Promise<{ wsId: string }>
  ) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    const access = await requireTeachWorkspaceAccess({
      context,
      permission: 'view_users_public_info',
      wsId: parsedParams.data.wsId,
    });
    if (access instanceof NextResponse) return access;

    const searchParams = request.nextUrl.searchParams;
    const q = searchParams.get('q') ?? '';
    const from = Math.max(
      Number.parseInt(searchParams.get('from') ?? '0', 10) || 0,
      0
    );
    const limit = Math.min(
      Math.max(Number.parseInt(searchParams.get('limit') ?? '30', 10) || 30, 1),
      100
    );

    const query = access.sbAdmin
      .rpc(
        'get_workspace_users',
        {
          _ws_id: access.normalizedWsId,
          excluded_groups: [],
          include_archived: false,
          included_groups: [],
          link_status: 'all',
          search_query: q,
        },
        { count: 'exact' }
      )
      .select('id, full_name, display_name, email, avatar_url')
      .order('full_name', { ascending: true, nullsFirst: false })
      .order('display_name', { ascending: true, nullsFirst: false })
      .range(from, from + limit - 1);

    const { count, data, error } = await query;

    if (error) {
      console.error('Failed to fetch Teach workspace users', { error });
      return NextResponse.json(
        { message: 'Error fetching workspace users' },
        { status: 500 }
      );
    }

    const permissions = await getPermissions({
      wsId: access.normalizedWsId,
      user: context.user,
    });
    if (permissions?.containsPermission('view_users_private_info')) {
      return NextResponse.json({ count: count ?? 0, data: data ?? [] });
    }

    // Without the permission, only the viewer's own row has an email.
    const { data: ownLink } = await access.sbAdmin
      .from('workspace_user_linked_users')
      .select('virtual_user_id')
      .eq('ws_id', access.normalizedWsId)
      .eq('platform_user_id', context.user.id)
      .maybeSingle();

    return NextResponse.json({
      count: count ?? 0,
      data: (data ?? []).map((user) =>
        user.id === ownLink?.virtual_user_id
          ? user
          : {
              id: user.id,
              full_name: nameWithoutEmail(user.full_name),
              display_name: nameWithoutEmail(user.display_name),
              avatar_url: user.avatar_url,
            }
      ),
    });
  },
  {
    allowAppSessionAuth: { targetApp: 'teach' },
    rateLimit: { maxRequests: 120, windowMs: 60000 },
  }
);
