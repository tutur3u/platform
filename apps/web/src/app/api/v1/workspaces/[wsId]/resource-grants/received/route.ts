import {
  RESOURCE_GRANT_TYPES,
  type ResourceGrantsResponse,
} from '@tuturuuu/internal-api/resource-grants';
import { readReceivedResourceGrants } from '@tuturuuu/internal-api/resource-grants-server';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, NextResponse } from 'next/server';
import {
  grantJson,
  isResourceGrantTypeEnabled,
  NO_STORE,
  notFound,
  presentGrants,
  withGrantAccess,
} from '@/lib/resource-grants/route-support';

/**
 * Grants other workspaces made to this workspace. Any member may read them,
 * limited to resource types whose feature flag is on here; revoked grants
 * are left out.
 */
export const GET = withGrantAccess(async ({ permissions }) => {
  await connection();
  if (permissions.membershipType !== 'MEMBER') return notFound();

  const granteeWsId = permissions.wsId;
  const enabled = await Promise.all(
    RESOURCE_GRANT_TYPES.map(async (type) =>
      (await isResourceGrantTypeEnabled(granteeWsId, type)) ? type : null
    )
  );
  const resourceTypes = enabled.filter((type) => type !== null);
  if (resourceTypes.length === 0) return notFound();

  const admin = await createAdminClient({ noCookie: true });
  const read = await readReceivedResourceGrants(admin, {
    granteeWsId,
    resourceTypes,
  });
  if (read.error) {
    console.error('Failed to load received resource grants', {
      error: read.error,
      wsId: granteeWsId,
    });
    return grantJson(500, 'Failed to load grants');
  }

  const grants = await presentGrants(admin, read.data);
  const body: ResourceGrantsResponse = {
    available: read.available,
    canManage: false,
    data: grants.filter((grant) => grant.status === 'active'),
  };
  return NextResponse.json(body, { headers: NO_STORE });
});
