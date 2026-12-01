import {
  attachSupabaseAuthUser,
  createAppSessionUser,
  hasAppLogoutFence,
} from '@tuturuuu/auth/app-session';
import {
  type CliDriveStorageOperation,
  isCliDriveSessionClaims,
  verifyCliDriveSessionToken,
} from '@tuturuuu/auth/cli-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isUserCurrentlySuspended } from '@tuturuuu/utils/abuse-protection/user-suspension';
import {
  getBearerAppCoordinationToken,
  verifyAppCoordinationToken,
} from '@tuturuuu/utils/app-coordination-token';
import { normalizeWorkspaceId } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import {
  authorizeWorkspaceStorageActor,
  resolveWorkspaceStorageRouteAuth,
  type WorkspaceStorageRouteAuthContext,
  type WorkspaceStorageRouteAuthOptions,
} from '@/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth';
import { isCliAppSessionClaims } from '@/lib/api-auth-app-session';
import { checkRateLimitRedis } from '@/lib/rate-limit';

export type CliDriveSessionAuthResult =
  | { matched: false }
  | {
      matched: true;
      ok: true;
      cliSessionId?: string;
      context: WorkspaceStorageRouteAuthContext;
      isCli: true;
    }
  | {
      matched: true;
      ok: false;
      response: NextResponse;
    };

export function stripCookiesIfAuthorizationPresent(request: Request) {
  const authorization = request.headers.get('authorization');
  if (authorization === null) {
    return { authRequest: request, hasAuthorization: false };
  }
  const headers = new Headers(request.headers);
  headers.delete('cookie');
  return {
    authRequest: { headers, url: request.url },
    hasAuthorization: true,
  };
}

export async function resolveCliDriveSessionAuth(
  request: Request,
  wsId: string,
  options: {
    rateLimit?: { keyPrefix: string; maxRequests: number; windowMs: number };
    requiredOperation: CliDriveStorageOperation;
  }
): Promise<CliDriveSessionAuthResult> {
  const authorization = request.headers.get('authorization');
  if (authorization !== null && hasAppLogoutFence(request)) {
    return {
      matched: true,
      ok: false,
      response: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
    };
  }

  const bearer = getBearerAppCoordinationToken(request);
  if (!bearer) {
    return { matched: false };
  }

  const raw = verifyAppCoordinationToken(bearer);
  if (!raw.ok) {
    return {
      matched: true,
      ok: false,
      response: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
    };
  }

  if (isCliAppSessionClaims(raw.claims)) {
    // Raw CLI sessions must exchange for a short-lived workspace-scoped Drive
    // session instead of calling storage routes directly.
    return {
      matched: true,
      ok: false,
      response: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
    };
  }

  if (!isCliDriveSessionClaims(raw.claims)) {
    return { matched: false };
  }

  const verified = verifyCliDriveSessionToken(bearer, {
    requiredOperation: options.requiredOperation,
  });
  if (!verified.ok) {
    return {
      matched: true,
      ok: false,
      response: NextResponse.json(
        { message: verified.error },
        { status: verified.status }
      ),
    };
  }

  const user = createAppSessionUser(verified.claims);
  if (await isUserCurrentlySuspended(user.id)) {
    return {
      matched: true,
      ok: false,
      response: NextResponse.json(
        { message: 'Account suspended' },
        { status: 403 }
      ),
    };
  }

  if (options.rateLimit) {
    const limit = await checkRateLimitRedis(
      `${options.rateLimit.keyPrefix}:${user.id}`,
      {
        maxRequests: options.rateLimit.maxRequests,
        windowMs: options.rateLimit.windowMs,
      },
      { failClosed: true }
    );
    if (!limit.allowed) {
      return {
        matched: true,
        ok: false,
        response: limit.unavailable
          ? NextResponse.json(
              { message: 'Upload rate limit unavailable' },
              { status: 503 }
            )
          : NextResponse.json(
              { message: 'Too many upload requests' },
              {
                status: 429,
                headers: {
                  'Retry-After': String(
                    Math.max(1, limit.reset - Math.floor(Date.now() / 1000))
                  ),
                },
              }
            ),
      };
    }
  }

  const admin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
  const supabase = attachSupabaseAuthUser(admin, user);
  const normalizedWsId = await normalizeWorkspaceId(wsId, supabase);

  if (
    verified.claims.workspace_id.toLowerCase() !==
    normalizedWsId.trim().toLowerCase()
  ) {
    return {
      matched: true,
      ok: false,
      response: NextResponse.json(
        { message: 'Token is not valid for this workspace' },
        { status: 403 }
      ),
    };
  }

  const auth = await authorizeWorkspaceStorageActor(
    { ok: true, user, supabase },
    normalizedWsId
  );
  if (!auth.ok) {
    return { matched: true, ok: false, response: auth.response };
  }

  if (auth.context.permissions.withoutPermission('manage_drive')) {
    return {
      matched: true,
      ok: false,
      response: NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      ),
    };
  }

  return {
    matched: true,
    ok: true,
    cliSessionId: verified.claims.cli_session_id,
    context: auth.context,
    isCli: true,
  };
}

export async function resolveWorkspaceDriveReadAuth(
  request: Request,
  wsId: string,
  options: WorkspaceStorageRouteAuthOptions & {
    requiredOperation: 'list' | 'stat';
  }
) {
  const cliAuth = await resolveCliDriveSessionAuth(request, wsId, {
    requiredOperation: options.requiredOperation,
  });
  if (cliAuth.matched) {
    return cliAuth;
  }

  const { authRequest } = stripCookiesIfAuthorizationPresent(request);
  const auth = await resolveWorkspaceStorageRouteAuth(authRequest, wsId, {
    appSessionTargets: options.appSessionTargets,
  });
  return {
    ...auth,
    cliSessionId: undefined,
    isCli: false as const,
  };
}
