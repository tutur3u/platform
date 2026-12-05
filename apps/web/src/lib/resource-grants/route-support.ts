import {
  expiryIssueErrorCode,
  type ResourceGrant,
  type ResourceGrantErrorCode,
  type ResourceGrantType,
  type ResourceGrantWorkspace,
  resourceGrantExpiryIssue,
} from '@tuturuuu/internal-api/resource-grants';
import {
  type ResourceGrantRow,
  type ResourceGrantWriteFailure,
  toResourceGrant,
} from '@tuturuuu/internal-api/resource-grants-server';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { getPermissions, verifySecret } from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { CURRENT_USER_APP_SESSION_AUTH } from '@/legacy-api-routes/v1/users/me/session-auth';
import { withSessionAuth } from '@/lib/api-auth';

/** Grants are managed by holders of this permission in the owner workspace. */
export const RESOURCE_GRANT_MANAGE_PERMISSION = 'manage_workspace_members';

/**
 * Feature flag (workspace secret set to `true`) that turns each resource
 * type's sharing on for a workspace. A type without its flag answers like an
 * unknown route.
 */
export const RESOURCE_GRANT_TYPE_FLAGS: Record<ResourceGrantType, string> = {
  research_project: 'research_app',
};

export const NO_STORE = { 'Cache-Control': 'private, no-store' };

export type GrantPermissions = NonNullable<
  Awaited<ReturnType<typeof getPermissions>>
>;

export interface GrantRouteContext<P> {
  request: NextRequest;
  user: SupabaseUser;
  /** Permissions in the path workspace; `permissions.wsId` is normalized. */
  permissions: GrantPermissions;
  params: P;
}

/**
 * Session auth (IP block, mutation rate limit, suspension check, Tuturuuu
 * app sessions) plus workspace membership. Non-members answer 403 before
 * the handler runs.
 */
export function withGrantAccess<P extends { wsId: string }>(
  handler: (context: GrantRouteContext<P>) => Promise<NextResponse>
) {
  return withSessionAuth<P>(
    async (request, { user }, params) => {
      const permissions = await getPermissions({ user, wsId: params.wsId });
      if (!permissions)
        return NextResponse.json(
          { message: 'Workspace access denied' },
          { status: 403, headers: NO_STORE }
        );
      return handler({ request, user, permissions, params });
    },
    { allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH }
  );
}

export async function isResourceGrantTypeEnabled(
  wsId: string,
  resourceType: string
) {
  const flag = Object.hasOwn(RESOURCE_GRANT_TYPE_FLAGS, resourceType)
    ? RESOURCE_GRANT_TYPE_FLAGS[resourceType as ResourceGrantType]
    : null;
  if (!flag) return false;
  try {
    return await verifySecret({
      forceAdmin: true,
      name: flag,
      value: 'true',
      wsId,
    });
  } catch (error) {
    console.error('Failed to read resource grant feature flag', {
      error,
      resourceType,
      wsId,
    });
    return false;
  }
}

export function grantJson(
  status: number,
  message: string,
  code?: ResourceGrantErrorCode
) {
  return NextResponse.json(code ? { message, code } : { message }, {
    status,
    headers: NO_STORE,
  });
}

export const notFound = () => grantJson(404, 'Not found');
export const forbidden = () =>
  grantJson(403, 'Insufficient permissions', 'RESOURCE_GRANT_FORBIDDEN');
export const unavailable = () =>
  grantJson(503, 'Sharing is not available yet', 'RESOURCE_GRANTS_UNAVAILABLE');

export async function readJsonBody(request: Request) {
  try {
    return { ok: true as const, body: (await request.json()) as unknown };
  } catch {
    return { ok: false as const };
  }
}

export function expiryErrorResponse(
  granteeWsId: string,
  expiresAt: string | null
) {
  const issue = resourceGrantExpiryIssue(granteeWsId, expiresAt);
  return issue
    ? grantJson(400, 'Invalid grant expiry', expiryIssueErrorCode(issue))
    : null;
}

/** Maps a store failure to the route response; logs only unexpected ones. */
export function writeFailureResponse(
  reason: ResourceGrantWriteFailure,
  error: unknown,
  context: Record<string, unknown>
) {
  switch (reason) {
    case 'unavailable':
      return unavailable();
    case 'conflict':
      return grantJson(
        409,
        'This workspace already has access',
        'RESOURCE_GRANT_CONFLICT'
      );
    case 'forbidden':
      return forbidden();
    case 'invalid':
      return grantJson(400, 'Invalid grant', 'RESOURCE_GRANT_INVALID');
    case 'not_found':
      return grantJson(404, 'Grant not found', 'RESOURCE_GRANT_NOT_FOUND');
    case 'revoked':
      return grantJson(409, 'This grant was revoked', 'RESOURCE_GRANT_REVOKED');
    default:
      console.error('Resource grant write failed', { error, ...context });
      return grantJson(500, 'Failed to save the grant');
  }
}

/** Display data for the workspaces named on grants (never the full row). */
export async function readGrantWorkspaces(
  admin: TypedSupabaseClient,
  ids: readonly string[]
): Promise<Map<string, ResourceGrantWorkspace>> {
  const unique = [...new Set(ids)];
  const map = new Map<string, ResourceGrantWorkspace>();
  if (unique.length === 0) return map;
  const { data, error } = await admin
    .from('workspaces')
    .select('id,name,avatar_url')
    .in('id', unique);
  if (error) {
    console.warn('Failed to load grant workspace names', { error });
    return map;
  }
  for (const row of data ?? [])
    map.set(row.id, {
      id: row.id,
      name: row.name ?? null,
      avatarUrl: row.avatar_url ?? null,
    });
  return map;
}

export async function presentGrants(
  admin: TypedSupabaseClient,
  rows: readonly ResourceGrantRow[]
): Promise<ResourceGrant[]> {
  const workspaces = await readGrantWorkspaces(
    admin,
    rows.flatMap((row) => [row.grantee_ws_id, row.owner_ws_id])
  );
  const now = new Date();
  return rows.map((row) => ({
    ...toResourceGrant(row, workspaces, now),
    owner: workspaces.get(row.owner_ws_id) ?? null,
  }));
}
