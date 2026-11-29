import { APP_SESSION_SCOPE } from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import { checkCsrf } from '@tuturuuu/auth/csrf';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isRequiredMfaAppSessionAllowed } from '@tuturuuu/utils/required-mfa-app-session';
import { checkRequiredAccountMfa } from '@tuturuuu/utils/required-mfa-request';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { type NextRequest, NextResponse } from 'next/server';
import { type SessionAuthContext, withSessionAuth } from '@/lib/api-auth';
import {
  isCliAppSessionClaims,
  verifyConfiguredAppSessionRequest,
} from '@/lib/api-auth-app-session';

const sessions = [
  { targetApp: CLI_APP_TARGET_APP, requiredScope: CLI_APP_ACCESS_SCOPE },
  { targetApp: ['platform', 'infra'], requiredScope: APP_SESSION_SCOPE },
] as const;

export function platformAdminResponse(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  });
}

type AdminPermission = 'admin' | 'manage_workspace_roles';

async function refusal(
  request: NextRequest,
  context: SessionAuthContext,
  permission: AdminPermission
) {
  const { user, supabase, appSessionToken } = context;
  if (
    request.method !== 'GET' &&
    !checkCsrf({
      allowedOrigins: [request.nextUrl.origin],
      bearerRequiresNoSessionCookie: true,
      requireOriginWithoutSessionCookie: true,
      headers: request.headers,
      method: request.method,
      pathname: request.nextUrl.pathname,
    }).ok
  ) {
    return platformAdminResponse({ error: 'csrf_rejected' }, 403);
  }

  const permissions = await getPermissions({ user, wsId: ROOT_WORKSPACE_ID });
  if (
    permissions?.membershipType !== 'MEMBER' ||
    !permissions.containsPermission(permission)
  ) {
    return platformAdminResponse({ error: 'forbidden' }, 403);
  }

  if (appSessionToken) {
    const verified = await verifyConfiguredAppSessionRequest(request, sessions);
    const authorization = request.headers.get('authorization');
    const bearer = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    if (
      !verified.ok ||
      verified.token !== appSessionToken ||
      verified.claims.sub !== user.id ||
      (authorization !== null &&
        (bearer !== verified.token || !isCliAppSessionClaims(verified.claims)))
    )
      return platformAdminResponse({ error: 'unauthorized' }, 401);
    if (!(await isRequiredMfaAppSessionAllowed(verified.claims)))
      return platformAdminResponse({ error: 'mfa_required' }, 403);
  } else {
    if (request.headers.has('authorization'))
      return platformAdminResponse({ error: 'unauthorized' }, 401);
    const mfa = await checkRequiredAccountMfa(
      request,
      {
        createUserClient: async () => supabase,
        createAdminClient: async () => createAdminClient({ noCookie: true }),
        nowSeconds: () => Math.floor(Date.now() / 1000),
      },
      { userId: user.id }
    );
    if (mfa.status === 'unavailable')
      return platformAdminResponse({ error: 'unavailable' }, 503);
    if (mfa.status !== 'allowed')
      return platformAdminResponse({ error: 'mfa_required' }, 403);
  }
  return null;
}

export function withPlatformAdmin<T = unknown>(
  handle: (
    request: NextRequest,
    actorId: string,
    params: T
  ) => Promise<NextResponse>,
  {
    maxPayloadSize = 2048,
    operation,
    permission = 'manage_workspace_roles',
  }: {
    maxPayloadSize?: number;
    operation: string;
    permission?: AdminPermission;
  }
) {
  return withSessionAuth<T>(
    async (request, context, params) => {
      try {
        return (
          (await refusal(request, context, permission)) ??
          (await handle(request, context.user.id, params))
        );
      } catch (error) {
        console.error('Platform admin request failed', {
          operation,
          kind: error instanceof Error ? error.name : 'Unknown',
        });
        return platformAdminResponse({ error: 'unavailable' }, 503);
      }
    },
    {
      allowAppSessionAuth: sessions,
      maxPayloadSize,
      rateLimit: { windowMs: 60_000, maxRequests: 30 },
    }
  );
}
