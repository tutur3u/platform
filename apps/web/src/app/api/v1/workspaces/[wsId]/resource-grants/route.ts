import {
  createResourceGrantInputSchema,
  type ResourceGrantResponse,
  type ResourceGrantsResponse,
  resourceGrantResourceQuerySchema,
} from '@tuturuuu/internal-api/resource-grants';
import {
  insertResourceGrant,
  readOwnedResourceGrants,
} from '@tuturuuu/internal-api/resource-grants-server';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, NextResponse } from 'next/server';
import {
  expiryErrorResponse,
  forbidden,
  grantJson,
  isResourceGrantTypeEnabled,
  NO_STORE,
  notFound,
  presentGrants,
  RESOURCE_GRANT_MANAGE_PERMISSION,
  readJsonBody,
  withGrantAccess,
  writeFailureResponse,
} from '@/lib/resource-grants/route-support';

/**
 * Grants of one resource owned by this workspace. Only holders of the grant
 * management permission see them; the resource type's feature flag must be
 * on for the workspace.
 */
export const GET = withGrantAccess(async ({ request, permissions }) => {
  await connection();

  const url = new URL(request.url);
  const query = resourceGrantResourceQuerySchema.safeParse({
    resourceType: url.searchParams.get('resourceType'),
    resourceId: url.searchParams.get('resourceId'),
  });
  if (!query.success)
    return grantJson(400, 'Invalid resource', 'RESOURCE_GRANT_INVALID');

  const ownerWsId = permissions.wsId;
  if (!(await isResourceGrantTypeEnabled(ownerWsId, query.data.resourceType)))
    return notFound();
  if (permissions.withoutPermission(RESOURCE_GRANT_MANAGE_PERMISSION))
    return forbidden();

  const admin = await createAdminClient({ noCookie: true });
  const read = await readOwnedResourceGrants(admin, {
    ownerWsId,
    ...query.data,
  });
  if (read.error) {
    console.error('Failed to load resource grants', {
      error: read.error,
      wsId: ownerWsId,
    });
    return grantJson(500, 'Failed to load grants');
  }

  const body: ResourceGrantsResponse = {
    available: read.available,
    canManage: read.available,
    data: await presentGrants(admin, read.data),
  };
  return NextResponse.json(body, { headers: NO_STORE });
});

/** Share one resource of this workspace with another team workspace. */
export const POST = withGrantAccess(async ({ request, user, permissions }) => {
  const json = await readJsonBody(request);
  if (!json.ok) return grantJson(400, 'Invalid JSON', 'RESOURCE_GRANT_INVALID');
  const parsed = createResourceGrantInputSchema.safeParse(json.body);
  if (!parsed.success)
    return grantJson(400, 'Invalid grant', 'RESOURCE_GRANT_INVALID');
  const input = parsed.data;

  const ownerWsId = permissions.wsId;
  if (!(await isResourceGrantTypeEnabled(ownerWsId, input.resourceType)))
    return notFound();
  if (permissions.withoutPermission(RESOURCE_GRANT_MANAGE_PERMISSION))
    return forbidden();

  if (input.granteeWsId === ownerWsId)
    return grantJson(
      400,
      'A workspace cannot share with itself',
      'RESOURCE_GRANT_SELF_GRANT'
    );
  const expiryError = expiryErrorResponse(input.granteeWsId, input.expiresAt);
  if (expiryError) return expiryError;

  const admin = await createAdminClient({ noCookie: true });
  const grantee = await admin
    .from('workspaces')
    .select('id,personal')
    .eq('id', input.granteeWsId)
    .maybeSingle();
  if (grantee.error) {
    console.error('Failed to load grantee workspace', {
      error: grantee.error,
      wsId: ownerWsId,
    });
    return grantJson(500, 'Failed to save the grant');
  }
  if (!grantee.data || grantee.data.personal)
    return grantJson(
      404,
      'Workspace not found',
      'RESOURCE_GRANT_GRANTEE_NOT_FOUND'
    );

  const write = await insertResourceGrant(admin, {
    actorId: user.id,
    ownerWsId,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    granteeWsId: input.granteeWsId,
    role: input.role,
    expiresAt: input.expiresAt,
  });
  if (!write.ok)
    return writeFailureResponse(write.reason, write.error, {
      wsId: ownerWsId,
    });

  const [grant] = await presentGrants(admin, [write.row]);
  if (!grant) return grantJson(500, 'Failed to load the grant');
  const body: ResourceGrantResponse = { data: grant };
  return NextResponse.json(body, { status: 201, headers: NO_STORE });
});
