import {
  APP_SESSION_SCOPE,
  appSessionClaimsRequireAiConsent,
  attachSupabaseAuthUser,
  createAppSessionUser,
  hasAppLogoutFence,
} from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
  CLI_DRIVE_OPERATIONS,
  CLI_DRIVE_SESSION_MAX_TTL_SECONDS,
  createCliDriveSessionToken,
} from '@tuturuuu/auth/cli-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isUserCurrentlySuspended } from '@tuturuuu/utils/abuse-protection/user-suspension';
import { getBearerAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import {
  getPermissions,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { validate as validateUUID } from 'uuid';
import { z } from 'zod';
import {
  isCliAppSessionClaims,
  verifyConfiguredAppSessionRequest,
} from '@/lib/api-auth-app-session';
import { isCliSessionId } from '@/lib/cli-sessions/remote-token';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';
import { checkRateLimitRedis } from '@/lib/rate-limit';
import { storageAccessAuditScope } from '@/lib/storage/storage-access-audit';
import { logCliDriveAuditEvent } from '../cli-drive-audit';

const AUDIT_ROUTE = '/api/v1/workspaces/[wsId]/storage/cli-session';
const CLI_DRIVE_SESSION_RATE_LIMIT = { windowMs: 60_000, maxRequests: 60 };

const issueCliDriveSessionSchema = z
  .object({
    operations: z
      .array(z.enum(CLI_DRIVE_OPERATIONS))
      .min(1)
      .max(CLI_DRIVE_OPERATIONS.length),
    ttlSeconds: z
      .number()
      .int()
      .min(1)
      .max(CLI_DRIVE_SESSION_MAX_TTL_SECONDS)
      .optional(),
    workspaceId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ wsId: string }> }
) {
  // `private.storage_access_events.action` enforces a SQL CHECK over
  // ('sign','list','download','upload','delete','share'); credential signing
  // uses 'sign' alongside this route template, while `[audit] drive.cli`
  // records `op: 'session_issue'`.
  const audit = storageAccessAuditScope({ action: 'sign', route: AUDIT_ROUTE });
  return audit.finish(await issueCliDriveSession(audit, request, params));
}

async function issueCliDriveSession(
  audit: ReturnType<typeof storageAccessAuditScope>,
  request: Request,
  params: Promise<{ wsId: string }>
) {
  try {
    if (hasAppLogoutFence(request)) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const bearer = getBearerAppCoordinationToken(request);
    if (!bearer) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const { wsId } = await params;
    const verification = await verifyConfiguredAppSessionRequest(
      {
        headers: new Headers({ authorization: `Bearer ${bearer}` }),
        url: request.url,
      },
      { targetApp: CLI_APP_TARGET_APP, requiredScope: CLI_APP_ACCESS_SCOPE },
      { wsId }
    );

    if (
      !verification.ok ||
      !isCliAppSessionClaims(verification.claims) ||
      !verification.claims.scopes.includes(APP_SESSION_SCOPE)
    ) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const user = createAppSessionUser(verification.claims);
    const cliSessionId = verification.claims.cli_session_id;
    audit.set({ actorId: user.id });

    if (!isCliSessionId(cliSessionId)) {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId: null,
        op: 'session_issue',
        outcome: 'denied',
        wsId: null,
      });
      return NextResponse.json(
        {
          code: 'CLI_SESSION_INACTIVE',
          message: 'CLI session is unregistered or inactive',
        },
        { status: 401 }
      );
    }

    if (await isUserCurrentlySuspended(user.id)) {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        wsId: null,
      });
      return NextResponse.json(
        { message: 'Account suspended' },
        { status: 403 }
      );
    }

    const limit = await checkRateLimitRedis(
      `drive:cli:session:${user.id}`,
      CLI_DRIVE_SESSION_RATE_LIMIT,
      { failClosed: true }
    );
    if (!limit.allowed) {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        wsId: null,
      });
      return limit.unavailable
        ? NextResponse.json(
            { message: 'Session rate limit unavailable' },
            { status: 503 }
          )
        : NextResponse.json(
            { message: 'Too many Drive session requests' },
            {
              status: 429,
              headers: {
                'Retry-After': String(
                  Math.max(1, limit.reset - Math.floor(Date.now() / 1000))
                ),
              },
            }
          );
    }

    if (verification.claims.exp <= Math.floor(Date.now() / 1000)) {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        wsId: null,
      });
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    let sessionLookup: Awaited<ReturnType<typeof supabaseCliSessionStore.list>>;
    try {
      sessionLookup = await supabaseCliSessionStore.list({
        actorSessionId: cliSessionId,
        userId: user.id,
      });
    } catch {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        wsId: null,
      });
      return NextResponse.json(
        { message: 'CLI sessions temporarily unavailable' },
        { headers: { 'Retry-After': '30' }, status: 503 }
      );
    }

    if (sessionLookup.status !== 'ok') {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        wsId: null,
      });
      return NextResponse.json(
        {
          code: 'CLI_SESSION_INACTIVE',
          message: 'This CLI session is no longer active. Run ttr login again.',
        },
        { status: 401 }
      );
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json(
        { message: 'Invalid request body' },
        { status: 400 }
      );
    }

    const parsed = issueCliDriveSessionSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid request body', errors: parsed.error.issues },
        { status: 400 }
      );
    }

    const admin = (await createAdminClient({
      noCookie: true,
    })) as TypedSupabaseClient;
    const supabase = attachSupabaseAuthUser(admin, user);

    let normalizedWsId: string;
    try {
      normalizedWsId = await normalizeWorkspaceId(wsId, supabase);
    } catch {
      return NextResponse.json(
        { message: 'Invalid workspace ID' },
        { status: 400 }
      );
    }

    if (!validateUUID(normalizedWsId)) {
      return NextResponse.json(
        { message: 'Invalid workspace ID' },
        { status: 400 }
      );
    }

    audit.set({ wsId: normalizedWsId });

    if (parsed.data.workspaceId) {
      let bodyWsId: string;
      try {
        bodyWsId = await normalizeWorkspaceId(
          parsed.data.workspaceId,
          supabase
        );
      } catch {
        logCliDriveAuditEvent({
          actorId: user.id,
          cliSessionId,
          op: 'session_issue',
          outcome: 'denied',
          wsId: normalizedWsId,
        });
        return NextResponse.json(
          { message: 'Workspace mismatch' },
          { status: 403 }
        );
      }

      if (bodyWsId.toLowerCase() !== normalizedWsId.toLowerCase()) {
        logCliDriveAuditEvent({
          actorId: user.id,
          cliSessionId,
          op: 'session_issue',
          outcome: 'denied',
          wsId: normalizedWsId,
        });
        return NextResponse.json(
          { message: 'Workspace mismatch' },
          { status: 403 }
        );
      }
    }

    const permissions = await getPermissions({
      user,
      wsId: normalizedWsId,
    });
    if (!permissions || permissions.withoutPermission('manage_drive')) {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        wsId: normalizedWsId,
      });
      return NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      );
    }

    const issuedAt = new Date();
    if (
      Math.floor(verification.claims.exp) <=
      Math.floor(issuedAt.getTime() / 1000)
    ) {
      logCliDriveAuditEvent({
        actorId: user.id,
        cliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        wsId: normalizedWsId,
      });
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const issued = createCliDriveSessionToken(
      {
        aiConsentRequired: appSessionClaimsRequireAiConsent(
          verification.claims
        ),
        cliSessionId,
        email: user.email ?? null,
        expiresInSeconds: parsed.data.ttlSeconds,
        mfa: verification.claims.mfa,
        operations: parsed.data.operations,
        parentExpiresAt: verification.claims.exp,
        userId: user.id,
        workspaceId: normalizedWsId,
      },
      { now: issuedAt }
    );

    logCliDriveAuditEvent({
      actorId: user.id,
      cliSessionId,
      op: 'session_issue',
      outcome: 'allowed',
      wsId: normalizedWsId,
    });

    const response = NextResponse.json({
      expiresAt: issued.expiresAt,
      expiresInSeconds: issued.expiresInSeconds,
      operations: issued.operations,
      scopes: issued.scopes,
      targetApp: issued.targetApp,
      token: issued.token,
      tokenType: 'bearer' as const,
      workspaceId: issued.workspaceId,
    });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch {
    console.error('CLI Drive session issuance failed');
    return NextResponse.json(
      { message: 'Internal server error' },
      { status: 500 }
    );
  }
}
