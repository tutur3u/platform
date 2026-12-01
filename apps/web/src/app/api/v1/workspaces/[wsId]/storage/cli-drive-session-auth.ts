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
import { checkRateLimitRedis } from '@/lib/rate-limit';
import {
  type CliDriveAuditOperation,
  logCliDriveAuditEvent,
} from './cli-drive-audit';

const CLI_READ_RATE_LIMIT = {
  keyPrefix: 'drive:cli:read',
  maxRequests: 120,
  windowMs: 60_000,
};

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

function defaultAuditOp(
  requiredOperation: CliDriveStorageOperation
): CliDriveAuditOperation {
  return requiredOperation === 'upload' ? 'upload_intent' : requiredOperation;
}

function denyCliDrive(
  status: number,
  message: string,
  audit: {
    actorId: string | null;
    cliSessionId?: string | null;
    op: CliDriveAuditOperation;
    wsId: string | null;
  },
  headers?: HeadersInit
): CliDriveSessionAuthResult {
  logCliDriveAuditEvent({
    actorId: audit.actorId,
    cliSessionId: audit.cliSessionId ?? null,
    op: audit.op,
    outcome: 'denied',
    wsId: audit.wsId,
  });
  return {
    matched: true,
    ok: false,
    response: NextResponse.json({ message }, { headers, status }),
  };
}

export async function resolveCliDriveSessionAuth(
  request: Request,
  wsId: string,
  options: {
    auditOp?: CliDriveAuditOperation;
    rateLimit?: { keyPrefix: string; maxRequests: number; windowMs: number };
    requiredOperation: CliDriveStorageOperation;
  }
): Promise<CliDriveSessionAuthResult> {
  const auditOp = options.auditOp ?? defaultAuditOp(options.requiredOperation);
  const authorization = request.headers.get('authorization');
  if (authorization !== null && hasAppLogoutFence(request)) {
    return denyCliDrive(401, 'Unauthorized', {
      actorId: null,
      op: auditOp,
      wsId: null,
    });
  }

  const bearer = getBearerAppCoordinationToken(request);
  if (!bearer) {
    return { matched: false };
  }

  const raw = verifyAppCoordinationToken(bearer);
  if (!raw.ok) {
    return denyCliDrive(401, 'Unauthorized', {
      actorId: null,
      op: auditOp,
      wsId: null,
    });
  }

  // Every `origin_app === 'cli'` bearer is handled exclusively on the scoped
  // CLI Drive path and must never fall through to browser Drive/Finance auth.
  if (raw.claims.origin_app !== 'cli') {
    return { matched: false };
  }

  const actorId = raw.claims.sub;
  const cliSessionId = raw.claims.cli_session_id ?? null;

  if (!isCliDriveSessionClaims(raw.claims)) {
    return denyCliDrive(401, 'Unauthorized', {
      actorId,
      cliSessionId,
      op: auditOp,
      wsId: null,
    });
  }

  const verified = verifyCliDriveSessionToken(bearer, {
    requiredOperation: options.requiredOperation,
  });
  if (!verified.ok) {
    return denyCliDrive(verified.status, verified.error, {
      actorId,
      cliSessionId,
      op: auditOp,
      wsId: null,
    });
  }

  const user = createAppSessionUser(verified.claims);
  if (await isUserCurrentlySuspended(user.id)) {
    return denyCliDrive(403, 'Account suspended', {
      actorId: user.id,
      cliSessionId,
      op: auditOp,
      wsId: verified.claims.workspace_id,
    });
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
      if (limit.unavailable) {
        return denyCliDrive(
          503,
          options.requiredOperation === 'upload'
            ? 'Upload rate limit unavailable'
            : 'Rate limit unavailable',
          {
            actorId: user.id,
            cliSessionId,
            op: auditOp,
            wsId: verified.claims.workspace_id,
          }
        );
      }
      return denyCliDrive(
        429,
        options.requiredOperation === 'upload'
          ? 'Too many upload requests'
          : 'Too many requests',
        {
          actorId: user.id,
          cliSessionId,
          op: auditOp,
          wsId: verified.claims.workspace_id,
        },
        {
          'Retry-After': String(
            Math.max(1, limit.reset - Math.floor(Date.now() / 1000))
          ),
        }
      );
    }
  }

  const admin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
  const supabase = attachSupabaseAuthUser(admin, user);

  let normalizedWsId: string;
  try {
    normalizedWsId = await normalizeWorkspaceId(wsId, supabase);
  } catch {
    return denyCliDrive(403, 'Token is not valid for this workspace', {
      actorId: user.id,
      cliSessionId,
      op: auditOp,
      wsId: verified.claims.workspace_id,
    });
  }

  if (
    verified.claims.workspace_id.toLowerCase() !==
    normalizedWsId.trim().toLowerCase()
  ) {
    return denyCliDrive(403, 'Token is not valid for this workspace', {
      actorId: user.id,
      cliSessionId,
      op: auditOp,
      wsId: normalizedWsId,
    });
  }

  const auth = await authorizeWorkspaceStorageActor(
    { ok: true, user, supabase },
    normalizedWsId
  );
  if (!auth.ok) {
    logCliDriveAuditEvent({
      actorId: user.id,
      cliSessionId,
      op: auditOp,
      outcome: 'denied',
      wsId: normalizedWsId,
    });
    return { matched: true, ok: false, response: auth.response };
  }

  if (auth.context.permissions.withoutPermission('manage_drive')) {
    return denyCliDrive(403, 'Insufficient permissions', {
      actorId: user.id,
      cliSessionId,
      op: auditOp,
      wsId: normalizedWsId,
    });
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
    auditOp: options.requiredOperation,
    rateLimit: CLI_READ_RATE_LIMIT,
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
