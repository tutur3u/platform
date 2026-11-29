import {
  APP_SESSION_SCOPE,
  attachSupabaseAuthUser,
  createAppSessionUser,
  hasAppLogoutFence,
} from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import { readDriveStorageNamespace } from '@tuturuuu/storage-core/drive-path-policy';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isUserCurrentlySuspended } from '@tuturuuu/utils/abuse-protection/user-suspension';
import { getBearerAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { NextResponse } from 'next/server';
import {
  authorizeWorkspaceStorageActor,
  FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS,
  resolveWorkspaceStorageRouteAuth,
} from '@/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth';
import {
  isCliAppSessionClaims,
  verifyConfiguredAppSessionRequest,
} from '@/lib/api-auth-app-session';
import { checkRateLimitRedis } from '@/lib/rate-limit';

const CLI_UPLOAD_RATE_LIMIT = { windowMs: 60_000, maxRequests: 120 };

export async function resolveWorkspaceDriveUploadAuth(
  request: Request,
  wsId: string
) {
  const bearer = getBearerAppCoordinationToken(request);
  const authRequest = bearer
    ? {
        headers: new Headers({ authorization: `Bearer ${bearer}` }),
        url: request.url,
      }
    : request;

  // An explicit app bearer must authenticate on its own.
  if (bearer && hasAppLogoutFence(request)) {
    return {
      ok: false as const,
      response: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }),
    };
  }
  if (bearer) {
    const verification = await verifyConfiguredAppSessionRequest(
      authRequest,
      { targetApp: CLI_APP_TARGET_APP, requiredScope: CLI_APP_ACCESS_SCOPE },
      { wsId }
    );
    if (
      verification.ok &&
      isCliAppSessionClaims(verification.claims) &&
      verification.claims.scopes.includes(APP_SESSION_SCOPE)
    ) {
      const user = createAppSessionUser(verification.claims);
      if (await isUserCurrentlySuspended(user.id)) {
        return {
          ok: false as const,
          response: NextResponse.json(
            { message: 'Account suspended' },
            { status: 403 }
          ),
        };
      }
      const limit = await checkRateLimitRedis(
        `drive:cli:upload:${user.id}`,
        CLI_UPLOAD_RATE_LIMIT,
        { failClosed: true }
      );
      if (!limit.allowed) {
        return {
          ok: false as const,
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
      const admin = (await createAdminClient({
        noCookie: true,
      })) as TypedSupabaseClient;
      const auth = await authorizeWorkspaceStorageActor(
        { ok: true, user, supabase: attachSupabaseAuthUser(admin, user) },
        wsId
      );
      if (!auth.ok) return auth;
      if (auth.context.permissions.withoutPermission('manage_drive')) {
        return {
          ok: false as const,
          response: NextResponse.json(
            { message: 'Insufficient permissions' },
            { status: 403 }
          ),
        };
      }
      return { ...auth, isCli: true };
    }
  }

  const auth = await resolveWorkspaceStorageRouteAuth(authRequest, wsId, {
    appSessionTargets: FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS,
  });
  return { ...auth, isCli: false };
}

export function isFinanceTransactionStorageNamespace(path: string) {
  const namespace = readDriveStorageNamespace(path);
  return (
    namespace?.root.toLowerCase() === 'finance' &&
    namespace.child?.toLowerCase() === 'transactions'
  );
}
