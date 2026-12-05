import {
  type ResourceGrantShareTargetResponse,
  resourceGrantTypeSchema,
} from '@tuturuuu/internal-api/resource-grants';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  forbidden,
  grantJson,
  isResourceGrantTypeEnabled,
  NO_STORE,
  notFound,
  RESOURCE_GRANT_MANAGE_PERMISSION,
  readAvailableGrantee,
  withGrantAccess,
} from '@/lib/resource-grants/route-support';

const granteeIdSchema = z.guid();

/** Lookups per manager per minute; bounds probing of workspace ids. */
const RESOLVE_RATE_LIMIT = { windowMs: 60_000, maxRequests: 30 };

/**
 * Resolves a pasted workspace id to its display name so the sharer can
 * confirm the partner before granting. Unknown, personal, owner and malformed
 * ids answer the same 404, so the response never tells whether a workspace
 * exists.
 */
export const GET = withGrantAccess<{ wsId: string; granteeWsId: string }>(
  async ({ request, params, permissions }) => {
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
    const granteeWsId = granteeIdSchema.safeParse(params.granteeWsId);
    const grantee = await readAvailableGrantee(
      admin,
      ownerWsId,
      granteeWsId.success ? granteeWsId.data : ownerWsId
    );
    if (!grantee.ok) return grantee.response;

    const body: ResourceGrantShareTargetResponse = { data: grantee.workspace };
    return NextResponse.json(body, { headers: NO_STORE });
  },
  { rateLimit: RESOLVE_RATE_LIMIT }
);
