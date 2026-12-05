import {
  type ResourceGrantResponse,
  updateResourceGrantInputSchema,
} from '@tuturuuu/internal-api/resource-grants';
import {
  type ResourceGrantRow,
  readOwnedResourceGrant,
  revokeResourceGrantRow,
  updateResourceGrantRow,
} from '@tuturuuu/internal-api/resource-grants-server';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { z } from 'zod';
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
  type GrantRouteContext,
  unavailable,
  withGrantAccess,
  writeFailureResponse,
} from '@/lib/resource-grants/route-support';

type Context = GrantRouteContext<{ wsId: string; grantId: string }>;

const GrantIdSchema = z.guid();

type Loaded =
  | { ok: false; response: NextResponse }
  | {
      ok: true;
      actorId: string;
      admin: TypedSupabaseClient;
      grant: ResourceGrantRow;
      ownerWsId: string;
    };

/**
 * Resolves a live grant owned by this workspace for a manager. The grant id
 * is always read together with the owner workspace, so an id from another
 * workspace answers 404.
 */
async function loadManagedGrant({
  params: { grantId },
  permissions,
  user,
}: Context): Promise<Loaded> {
  if (!GrantIdSchema.safeParse(grantId).success)
    return { ok: false, response: notFound() };
  if (permissions.withoutPermission(RESOURCE_GRANT_MANAGE_PERMISSION))
    return { ok: false, response: forbidden() };

  const ownerWsId = permissions.wsId;
  const admin = await createAdminClient({ noCookie: true });
  const read = await readOwnedResourceGrant(admin, { ownerWsId, grantId });
  if (!read.available) return { ok: false, response: unavailable() };
  if (read.error) {
    console.error('Failed to load resource grant', {
      error: read.error,
      wsId: ownerWsId,
    });
    return { ok: false, response: grantJson(500, 'Failed to load the grant') };
  }
  const grant = read.data;
  if (!grant)
    return {
      ok: false,
      response: grantJson(404, 'Grant not found', 'RESOURCE_GRANT_NOT_FOUND'),
    };
  if (!(await isResourceGrantTypeEnabled(ownerWsId, grant.resource_type)))
    return { ok: false, response: notFound() };
  if (grant.revoked_at)
    return {
      ok: false,
      response: grantJson(
        409,
        'This grant was revoked',
        'RESOURCE_GRANT_REVOKED'
      ),
    };

  return { ok: true, actorId: user.id, admin, grant, ownerWsId };
}

async function respond(admin: TypedSupabaseClient, row: ResourceGrantRow) {
  const [grant] = await presentGrants(admin, [row]);
  if (!grant) return grantJson(500, 'Failed to load the grant');
  const body: ResourceGrantResponse = { data: grant };
  return NextResponse.json(body, { headers: NO_STORE });
}

/** Change the role or expiry of a live grant. */
export const PATCH = withGrantAccess<Context['params']>(async (context) => {
  const loaded = await loadManagedGrant(context);
  if (!loaded.ok) return loaded.response;
  const { actorId, admin, grant, ownerWsId } = loaded;

  const json = await readJsonBody(context.request);
  if (!json.ok) return grantJson(400, 'Invalid JSON', 'RESOURCE_GRANT_INVALID');
  const parsed = updateResourceGrantInputSchema.safeParse(json.body);
  if (!parsed.success)
    return grantJson(400, 'Invalid grant', 'RESOURCE_GRANT_INVALID');

  if (parsed.data.expiresAt !== undefined) {
    const expiryError = expiryErrorResponse(
      grant.grantee_ws_id,
      parsed.data.expiresAt
    );
    if (expiryError) return expiryError;
  }

  const write = await updateResourceGrantRow(admin, {
    actorId,
    ownerWsId,
    grantId: grant.id,
    role: parsed.data.role,
    expiresAt: parsed.data.expiresAt,
  });
  if (!write.ok)
    return writeFailureResponse(write.reason, write.error, {
      wsId: ownerWsId,
    });
  return respond(admin, write.row);
});

/** Revoke a grant. Revocation is terminal; share again to restore access. */
export const DELETE = withGrantAccess<Context['params']>(async (context) => {
  const loaded = await loadManagedGrant(context);
  if (!loaded.ok) return loaded.response;
  const { actorId, admin, grant, ownerWsId } = loaded;

  const write = await revokeResourceGrantRow(admin, {
    actorId,
    ownerWsId,
    grantId: grant.id,
  });
  if (!write.ok)
    return writeFailureResponse(write.reason, write.error, {
      wsId: ownerWsId,
    });
  return respond(admin, write.row);
});
