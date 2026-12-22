import { randomBytes } from 'node:crypto';
import { issuePassToken } from '@tuturuuu/human-check';
import { getMeetRealtimeTokenSecret } from '@tuturuuu/meet-core/features/call/lib/call-session';
import { resolveMeetGuestJoin } from '@tuturuuu/meet-core/features/call/lib/guest-access';
import { meetGuestCookieName } from '@tuturuuu/meet-core/features/call/lib/guest-cookie';
import {
  MEET_QA_GUEST_MAX_TTL_SECONDS,
  normalizeMeetGuestName,
  signMeetGuestSession,
  verifyMeetGuestSession,
} from '@tuturuuu/meet-core/features/call/lib/guest-session';
import { meetEventClientIp } from '@tuturuuu/meet-core/features/call/server/guest-event-network';
import {
  meetHumanCheckScope,
  meetHumanCheckSecret,
} from '@tuturuuu/meet-core/features/call/server/guest-human-check';
import { requireMeetQaOperator } from '@tuturuuu/meet-core/features/call/server/qa-guest-operator';
import { networkSubject } from '@tuturuuu/utils/network-subject';
import { z } from 'zod';
import { handleMeetGuestJoinPost } from '../route';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };
const QA_RUN_ID = /^[a-z0-9]{8}$/u;
const QA_GUEST_MIN_TTL_SECONDS = 60;
const QA_GUEST_DEFAULT_TTL_SECONDS = MEET_QA_GUEST_MAX_TTL_SECONDS;

const postSchema = z
  .object({
    displayName: z.string().max(120).optional(),
    ttlSeconds: z
      .number()
      .int()
      .min(QA_GUEST_MIN_TTL_SECONDS)
      .max(MEET_QA_GUEST_MAX_TTL_SECONDS)
      .default(QA_GUEST_DEFAULT_TTL_SECONDS),
    runId: z.string().regex(QA_RUN_ID).optional(),
  })
  .strict();

const deleteSchema = z
  .object({
    sessionId: z.uuid().optional(),
    runId: z.string().regex(QA_RUN_ID).optional(),
    expiredOnly: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.sessionId || value.runId || value.expiredOnly),
    'Specify sessionId, runId, or expiredOnly'
  );

function generateRunId() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function extractGuestCookieValue(
  setCookieHeader: string | null,
  meetingId: string
): string | null {
  if (!setCookieHeader) return null;
  const prefix = `${meetGuestCookieName(meetingId)}=`;
  const idx = setCookieHeader.indexOf(prefix);
  if (idx === -1) return null;
  const rest = setCookieHeader.slice(idx + prefix.length);
  const end = rest.indexOf(';');
  return (end === -1 ? rest : rest.slice(0, end)).trim() || null;
}

type PrivateRpcClient = {
  schema: (name: 'private') => {
    rpc: (
      fn: string,
      args?: Record<string, unknown>
    ) => Promise<{
      data: unknown;
      error: { code?: string; message?: string } | null;
    }>;
  };
};

/**
 * Issues a disposable, server-tagged, verified Meet guest session for an
 * authorized QA operator.
 *
 * Satisfies guest verification through the EXACT same server path real guests
 * use: mints a single-use `@tuturuuu/human-check` pass token and passes it
 * through `POST /api/meet-call/[meetingId]/guest` (no bypass flag in production
 * guest join code). Then records the session in the QA ledger (≤60 min TTL,
 * QA tag, analytics/billing exclusion) and returns the re-signed cookie.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const access = await requireMeetQaOperator(request);
  if (!access.ok) return access.response;

  const { meetingId } = await params;
  if (!z.uuid().safeParse(meetingId).success) {
    return Response.json(
      { error: 'Meeting not found' },
      { status: 404, headers: NO_STORE }
    );
  }

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  const rawBody = contentType.startsWith('application/json')
    ? await request.json().catch(() => null)
    : {};
  const parsed = postSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: 'Invalid Meet QA guest session request' },
      { status: 400, headers: NO_STORE }
    );
  }

  const humanCheckSecret = meetHumanCheckSecret();
  if (!humanCheckSecret) {
    return Response.json(
      {
        error: 'Meet human-check secret is not configured',
        code: 'MEET_HUMAN_CHECK_UNAVAILABLE',
      },
      { status: 503, headers: NO_STORE }
    );
  }

  const state = await resolveMeetGuestJoin(meetingId);
  if (state.kind !== 'available') {
    return Response.json(
      { error: 'Guest join is unavailable', code: 'MEET_GUEST_UNAVAILABLE' },
      { status: 403, headers: NO_STORE }
    );
  }

  const runId = parsed.data.runId ?? generateRunId();
  const displayName =
    normalizeMeetGuestName(parsed.data.displayName) || `[QA] Guest ${runId}`;
  const requestOrigin = new URL(request.url).origin;

  // Forward the caller's network headers into the real guest-join request so
  // scope, subject binding, and rate limits match real guest traffic.
  const forwardedHeaders = new Headers({
    'content-type': 'application/json',
    origin: requestOrigin,
  });
  for (const headerName of [
    'cf-connecting-ip',
    'x-forwarded-for',
    'x-real-ip',
    'user-agent',
  ]) {
    const value = request.headers.get(headerName);
    if (value) forwardedHeaders.set(headerName, value);
  }

  // The same trusted-proxy IP the guest join route binds the pass to.
  const network = meetEventClientIp(forwardedHeaders);
  const subject =
    state.eventExpiresAt && network
      ? networkSubject(network)
      : (network ?? 'unknown');

  const pass = await issuePassToken({
    secret: humanCheckSecret,
    scope: meetHumanCheckScope(meetingId, state.eventExpiresAt),
    subject,
  });

  const guestRequest = new Request(
    `${requestOrigin}/api/meet-call/${meetingId}/guest`,
    {
      method: 'POST',
      headers: forwardedHeaders,
      body: JSON.stringify({
        displayName,
        humanPassToken: pass.passToken,
      }),
    }
  );

  // Execute the exact production guest join path (no bypass flag), ignoring any
  // outer request cookie so a fresh verified guest cookie is always minted.
  const guestResponse = await handleMeetGuestJoinPost(
    guestRequest,
    { params: Promise.resolve({ meetingId }) },
    { existingCookie: null, serverIssuedPass: true }
  );
  if (!guestResponse.ok) {
    const body = await guestResponse.json().catch(() => ({
      error: 'Guest verification failed',
    }));
    return Response.json(body, {
      status: guestResponse.status,
      headers: NO_STORE,
    });
  }

  const tokenSecret = getMeetRealtimeTokenSecret();
  const rawCookie = extractGuestCookieValue(
    guestResponse.headers.get('set-cookie'),
    meetingId
  );
  const verifiedSession = await verifyMeetGuestSession(
    rawCookie,
    meetingId,
    tokenSecret
  );
  if (
    !verifiedSession ||
    (!verifiedSession.turnstileVerified &&
      !(
        state.eventExpiresAt &&
        verifiedSession.eventProof === state.eventExpiresAt
      ))
  ) {
    return Response.json(
      { error: 'Guest verification did not produce a verified session' },
      { status: 503, headers: NO_STORE }
    );
  }

  const sessionId = crypto.randomUUID();
  const rpc = (access.admin as unknown as PrivateRpcClient).schema('private');
  const { data: ledgerRow, error: ledgerError } = await rpc.rpc(
    'qa_meet_guest_create',
    {
      p_session_id: sessionId,
      p_run_id: runId,
      p_meeting_id: meetingId,
      p_guest_id: verifiedSession.guestId,
      p_display_name: verifiedSession.displayName,
      p_operator_user_id: access.operator.id,
      p_ttl_seconds: parsed.data.ttlSeconds,
    }
  );
  if (ledgerError || !ledgerRow || typeof ledgerRow !== 'object') {
    const status =
      ledgerError?.code === '55000'
        ? 503
        : ledgerError?.code === '22023'
          ? 400
          : 503;
    return Response.json(
      {
        error:
          status === 400
            ? 'Invalid QA guest session request'
            : 'QA Meet guest session ledger unavailable',
      },
      { status, headers: NO_STORE }
    );
  }

  const record = ledgerRow as {
    sessionId: string;
    runId: string;
    meetingId: string;
    guestId: string;
    displayName: string;
    qaTag: string;
    expiresAt: string;
    excludeAnalytics: boolean;
    excludeBilling: boolean;
  };
  const nowSeconds = Math.floor(Date.now() / 1000);
  const ledgerExpSeconds = Math.floor(Date.parse(record.expiresAt) / 1000);
  const clampedExp = Math.min(
    verifiedSession.exp,
    ledgerExpSeconds,
    nowSeconds + parsed.data.ttlSeconds,
    nowSeconds + MEET_QA_GUEST_MAX_TTL_SECONDS
  );
  const maxAge = Math.max(1, clampedExp - nowSeconds);

  const taggedCookie = await signMeetGuestSession(
    {
      guestId: verifiedSession.guestId,
      meetingId,
      displayName: verifiedSession.displayName,
      exp: clampedExp,
      ...(verifiedSession.turnstileVerified ? { turnstileVerified: true } : {}),
      ...(verifiedSession.eventProof
        ? { eventProof: verifiedSession.eventProof }
        : {}),
      qa: {
        sessionId: record.sessionId,
        runId: record.runId,
        tag: record.qaTag,
        excludeAnalytics: true,
        excludeBilling: true,
      },
    },
    tokenSecret
  );

  return Response.json(
    {
      sessionId: record.sessionId,
      runId: record.runId,
      meetingId,
      guestId: verifiedSession.guestId,
      displayName: verifiedSession.displayName,
      qaTag: record.qaTag,
      expiresAt: new Date(clampedExp * 1000).toISOString(),
      origin: requestOrigin,
      turnstileVerified: Boolean(verifiedSession.turnstileVerified),
      excludeAnalytics: true,
      excludeBilling: true,
      cookies: [
        {
          name: meetGuestCookieName(meetingId),
          value: taggedCookie,
          path: '/',
          sameSite: 'Lax' as const,
          secure: true,
          httpOnly: true,
          maxAge,
        },
      ],
    },
    { status: 201, headers: NO_STORE }
  );
}

/** Immediately revokes QA Meet guest sessions by sessionId, runId, or expiry. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const access = await requireMeetQaOperator(request);
  if (!access.ok) return access.response;

  const { meetingId } = await params;
  if (!z.uuid().safeParse(meetingId).success) {
    return Response.json(
      { error: 'Meeting not found' },
      { status: 404, headers: NO_STORE }
    );
  }

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    return Response.json(
      { error: 'JSON body required' },
      { status: 400, headers: NO_STORE }
    );
  }
  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: 'Invalid cleanup request' },
      { status: 400, headers: NO_STORE }
    );
  }

  const rpc = (access.admin as unknown as PrivateRpcClient).schema('private');
  const { data, error } = await rpc.rpc('qa_meet_guest_revoke', {
    p_session_id: parsed.data.sessionId ?? null,
    p_run_id: parsed.data.runId ?? null,
    p_operator_user_id: access.operator.id,
    p_expired_only: parsed.data.expiredOnly ?? false,
    p_meeting_id: meetingId,
  });
  if (error || !data || typeof data !== 'object') {
    return Response.json(
      { error: 'QA Meet guest session cleanup unavailable' },
      { status: 503, headers: NO_STORE }
    );
  }

  return Response.json(
    { ok: true, ...(data as Record<string, unknown>) },
    {
      status: 200,
      headers: NO_STORE,
    }
  );
}
