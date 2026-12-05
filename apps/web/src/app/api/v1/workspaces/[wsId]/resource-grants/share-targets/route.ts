import {
  type ResourceGrantShareTargetsResponse,
  type ResourceGrantWorkspace,
  resourceGrantTypeSchema,
} from '@tuturuuu/internal-api/resource-grants';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, NextResponse } from 'next/server';
import {
  forbidden,
  grantJson,
  isResourceGrantTypeEnabled,
  NO_STORE,
  notFound,
  RESOURCE_GRANT_MANAGE_PERMISSION,
  withGrantAccess,
} from '@/lib/resource-grants/route-support';

/**
 * Workspaces the dialog offers as grantees: the other team workspaces the
 * manager is a member of. The platform workspace directory is never listed;
 * any other workspace is shared with by its id.
 */
export const GET = withGrantAccess(async ({ request, user, permissions }) => {
  await connection();

  const resourceType = resourceGrantTypeSchema.safeParse(
    new URL(request.url).searchParams.get('resourceType')
  );
  if (!resourceType.success)
    return grantJson(400, 'Invalid resource', 'RESOURCE_GRANT_INVALID');

  const ownerWsId = permissions.wsId;
  if (!(await isResourceGrantTypeEnabled(ownerWsId, resourceType.data)))
    return notFound();
  if (permissions.withoutPermission(RESOURCE_GRANT_MANAGE_PERMISSION))
    return forbidden();

  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin
    .from('workspace_members')
    .select('workspaces!inner(id,name,avatar_url,personal)')
    .eq('user_id', user.id)
    .eq('type', 'MEMBER')
    .neq('ws_id', ownerWsId)
    .limit(200);
  if (error) {
    console.error('Failed to load share targets', { error, wsId: ownerWsId });
    return grantJson(500, 'Failed to load workspaces');
  }

  const targets: ResourceGrantWorkspace[] = [];
  for (const row of data ?? []) {
    const workspace = row.workspaces;
    if (!workspace || workspace.personal) continue;
    targets.push({
      id: workspace.id,
      name: workspace.name ?? null,
      avatarUrl: workspace.avatar_url ?? null,
    });
  }
  targets.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));

  const body: ResourceGrantShareTargetsResponse = { data: targets };
  return NextResponse.json(body, { headers: NO_STORE });
});
