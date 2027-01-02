import { createAppSessionUser } from '@tuturuuu/auth/app-session';
import { verifyCliAccessToken } from '@tuturuuu/auth/cli-session';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { PermissionId } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isRequiredMfaAppSessionAllowed } from '@tuturuuu/utils/required-mfa-app-session';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';

type InfrastructureAccessOptions = {
  /**
   * Also accepts the session of `ttr login`. Only for routes with a `ttr`
   * command; every other route keeps refusing it. `signed` trusts the access
   * token until it expires and is for reads. `active` also asks the session
   * registry, so a write stops as soon as the session ends.
   */
  cliSession?: 'active' | 'signed';
};

function refused(error: string, status: number) {
  return {
    ok: false as const,
    response: NextResponse.json({ error }, { status }),
  };
}

/**
 * Whether the registry holds an unended session of this account. The list
 * routine makes that check for its caller and changes nothing.
 */
async function isCliSessionActive(userId: string, sessionId: string) {
  const db = (await createAdminClient({ noCookie: true })).schema(
    'private'
  ) as unknown as {
    rpc: (
      name: string,
      args: Record<string, unknown>
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  const { data, error } = await db.rpc('cli_session_list', {
    p_actor_session_id: sessionId,
    p_user_id: userId,
  });
  const status = (data as { status?: unknown } | null)?.status;
  if (error || (status !== 'ok' && status !== 'actor_inactive'))
    throw new Error('cli_session_list failed');
  return status === 'ok';
}

/** The signed-in `ttr` operator, or undefined when the token is not one. */
async function resolveCliSession(token: string, mode: 'active' | 'signed') {
  const verified = verifyCliAccessToken(token);
  if (!verified.ok || verified.claims.origin_app !== 'cli') return undefined;
  try {
    // Also refuses a deleted or banned account.
    if (!(await isRequiredMfaAppSessionAllowed(verified.claims)))
      return refused('mfa_required', 403);
  } catch {
    return refused('account_unavailable', 503);
  }
  if (mode === 'active') {
    const { cli_session_id: sessionId, sub } = verified.claims;
    try {
      if (!sessionId || !(await isCliSessionActive(sub, sessionId)))
        return refused('session_ended', 401);
    } catch {
      return refused('session_unavailable', 503);
    }
  }
  return { ok: true as const, user: createAppSessionUser(verified.claims) };
}

function getBearerToken(authorization: string) {
  return /^Bearer ([^\s]+)$/i.exec(authorization)?.[1];
}

async function getInfrastructureBearerUser(authorization: string) {
  const token = getBearerToken(authorization);
  if (!token) return null;
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db.auth.getUser(token);
  return error ? null : data.user;
}

async function getInfrastructureSessionUser(
  request?: Request,
  { cliSession }: InfrastructureAccessOptions = {}
) {
  const authorization = request?.headers.get('authorization');
  const token = authorization ? getBearerToken(authorization) : undefined;
  const cli =
    cliSession && token
      ? await resolveCliSession(token, cliSession)
      : undefined;
  if (cli) return cli;

  const user =
    authorization !== undefined && authorization !== null
      ? await getInfrastructureBearerUser(authorization)
      : await getSatelliteAppSessionUser('infra');

  if (!user) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  return { ok: true as const, user };
}

export async function authorizeInfrastructureAdminRequest(
  requiredPermission: PermissionId | PermissionId[] = 'view_infrastructure',
  requireRootMember = true,
  request?: Request,
  options: InfrastructureAccessOptions = {}
) {
  const session = await getInfrastructureSessionUser(request, options);
  if (!session.ok) return session;

  const permissions = await getPermissions({
    wsId: ROOT_WORKSPACE_ID,
    user: session.user,
  });
  const requiredPermissions = Array.isArray(requiredPermission)
    ? requiredPermission
    : [requiredPermission];

  if (
    (requireRootMember && permissions?.membershipType !== 'MEMBER') ||
    !requiredPermissions.some((permission) =>
      permissions?.containsPermission(permission)
    )
  ) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Infrastructure permission required' },
        { status: 403 }
      ),
    };
  }

  const sbAdmin: TypedSupabaseClient = await createAdminClient({
    noCookie: true,
  });

  return {
    ok: true as const,
    sbAdmin,
    user: session.user,
    permissions,
  };
}

export async function authorizeInfrastructureWorkspaceSecretsRequest(
  request?: Request
) {
  return authorizeInfrastructureAdminRequest(
    ['manage_workspace_secrets', 'manage_workspace_roles'],
    true,
    request
  );
}

export async function authorizeInfrastructureWorkspaceRequest(
  wsId: string,
  permission: PermissionId
) {
  const session = await getInfrastructureSessionUser();
  if (!session.ok) return session;

  const permissions = await getPermissions({ user: session.user, wsId });
  if (!permissions?.containsPermission(permission)) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    };
  }

  return {
    ok: true as const,
    sbAdmin: await createAdminClient({ noCookie: true }),
    user: session.user,
    wsId: permissions.wsId,
  };
}

export async function authorizeInfrastructureRootMemberRequest(
  requiredPermission: PermissionId | PermissionId[] = 'view_infrastructure'
) {
  return authorizeInfrastructureAdminRequest(requiredPermission, true);
}
