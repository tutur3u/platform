import {
  expiryIssueErrorCode,
  RESOURCE_GRANT_TYPE_FLAGS,
  type ResourceGrant,
  type ResourceGrantErrorCode,
  type ResourceGrantWorkspace,
  resourceGrantExpiryIssue,
} from '@tuturuuu/internal-api/resource-grants';
import {
  isResourceGrantOwnerEnabled,
  type ResourceGrantRow,
  type ResourceGrantWriteFailure,
  toResourceGrant,
} from '@tuturuuu/internal-api/resource-grants-server';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { CURRENT_USER_APP_SESSION_AUTH } from '@/legacy-api-routes/v1/users/me/session-auth';
import { withSessionAuth } from '@/lib/api-auth';
import type { RateLimitConfig } from '@/lib/rate-limit';

/** Grants are managed by holders of this permission in the owner workspace. */
export const RESOURCE_GRANT_MANAGE_PERMISSION = 'manage_workspace_members';

/**
 * Feature flag per resource type (`RESOURCE_GRANT_TYPE_FLAGS`). A type whose
 * flag is off in the path workspace answers like an unknown route.
 */
export { RESOURCE_GRANT_TYPE_FLAGS };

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
 * the handler runs. `rateLimit` also limits reads when set.
 */
export function withGrantAccess<P extends { wsId: string }>(
  handler: (context: GrantRouteContext<P>) => Promise<NextResponse>,
  options: { rateLimit?: RateLimitConfig } = {}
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
    { allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH, ...options }
  );
}

/**
 * Whether a resource type's flag is on in a workspace. Uses the same reader as
 * the received list and access checks: every stored row of the flag must be
 * `true`, and a missing or unreadable flag is off.
 */
export async function isResourceGrantTypeEnabled(
  wsId: string,
  resourceType: string
) {
  if (!Object.hasOwn(RESOURCE_GRANT_TYPE_FLAGS, resourceType)) return false;
  try {
    return await isResourceGrantOwnerEnabled(
      await createAdminClient({ noCookie: true }),
      wsId,
      resourceType
    );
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

const GRANTEE_UNAVAILABLE = () =>
  grantJson(
    404,
    'This workspace cannot receive access',
    'RESOURCE_GRANT_GRANTEE_UNAVAILABLE'
  );

/**
 * A grantee must be an existing team workspace other than the owner.
 * Unknown, personal and owner ids answer the same error, so the response
 * never tells whether a workspace exists.
 */
export async function readAvailableGrantee(
  admin: TypedSupabaseClient,
  ownerWsId: string,
  granteeWsId: string
): Promise<
  | { ok: true; workspace: ResourceGrantWorkspace }
  | { ok: false; response: NextResponse }
> {
  if (granteeWsId === ownerWsId)
    return { ok: false, response: GRANTEE_UNAVAILABLE() };
  const { data, error } = await admin
    .from('workspaces')
    .select('id,name,avatar_url,personal')
    .eq('id', granteeWsId)
    .maybeSingle();
  if (error) {
    console.error('Failed to load grantee workspace', {
      error,
      wsId: ownerWsId,
    });
    return {
      ok: false,
      response: grantJson(500, 'Failed to load the workspace'),
    };
  }
  if (!data || data.personal)
    return { ok: false, response: GRANTEE_UNAVAILABLE() };
  return {
    ok: true,
    workspace: {
      id: data.id,
      name: data.name ?? null,
      avatarUrl: data.avatar_url ?? null,
    },
  };
}
