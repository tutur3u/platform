import { verifyTurnstileToken } from '@tuturuuu/cloudflare/turnstile/server';
import {
  getMeetRealtimeTokenSecret,
  meetDeviceIdentity,
} from '@tuturuuu/meet-core/features/call/lib/call-session';
import { resolveMeetGuestJoin } from '@tuturuuu/meet-core/features/call/lib/guest-access';
import {
  checkMeetGuestJoinLimit,
  meetEventGuestJoinLimit,
} from '@tuturuuu/meet-core/features/call/lib/guest-rate-limit';
import { checkMeetGuestUnverifiedLimit } from '@tuturuuu/meet-core/features/call/lib/guest-unverified-limit';
import {
  meetHumanCheckGuard,
  meetHumanCheckScope,
  meetHumanCheckSecret,
  meetHumanCheckStore,
} from '@tuturuuu/meet-core/features/call/server/guest-human-check';
import {
  excessMeetGuestCookies,
  meetGuestCookieName,
  readMeetGuestCookie,
} from '@tuturuuu/meet-core/features/call/lib/guest-cookie';
import {
  MEET_GUEST_COOKIE,
  MEET_GUEST_TTL_SECONDS,
  meetGuestCookieHeader,
  normalizeMeetGuestName,
  signMeetGuestSession,
  verifyMeetGuestSession,
} from '@tuturuuu/meet-core/features/call/lib/guest-session';
import {
  assessMeetGuestUnverifiedJoin,
  type MeetGuestUnverifiedRisk,
} from '@tuturuuu/meet-core/features/call/server/guest-unverified-risk';
import { meetAiUsageGuard } from '@tuturuuu/meet-core/features/meeting-ai/server/usage-limit';
import { redeemPassToken } from '@tuturuuu/human-check';
import {
  issueMeetGuestWork,
  redeemMeetGuestWork,
} from '../../../../../features/call/server/guest-event-challenge';
import { meetEventClientIp } from '../../../../../features/call/server/guest-event-network';
import {
  meetGuestNetworkUntrusted,
  meetGuestRequestHost,
  meetGuestRiskRefusal,
} from '../../../../../features/call/server/guest-risk-refusal';
import { MEET_STAFF_ROOM_DURATION_SECONDS } from '@tuturuuu/realtime/meet';
import { isVerifiedMeetCreator } from '@tuturuuu/utils/meet-duration';
import { networkSubject } from '@tuturuuu/utils/network-subject';
import { cookies } from 'next/headers';
import { z } from 'zod';

const headers = { 'Cache-Control': 'private, no-store' };

const bodySchema = z.object({
  displayName: z.string().max(400),
  turnstileToken: z.string().max(4096).optional(),
  /** Single-use pass from the Tuturuuu jigsaw check when Turnstile cannot load. */
  humanPassToken: z.string().max(2048).optional(),
  /**
   * The Turnstile check could not load in this browser. The guest asks the
   * host directly: the session stays unverified, so it can only wait in the
   * lobby for a person to admit it.
   */
  hostApproval: z.literal(true).optional(),
  beginEventWork: z.literal(true).optional(),
  eventWork: z
    .object({
      ticket: z.string().min(1).max(2048),
      nonce: z.number().int().min(0).max(0xffffffff),
    })
    .optional(),
});

async function guestJoinLimiter() {
  try {
    const { selection } = await meetAiUsageGuard();
    return selection.kind === 'durable-object' ? selection.client : null;
  } catch {
    return null;
  }
}

/**
 * Anonymous guest join. Order matters: same-origin check, input validation,
 * the per-network attempt limit (failed checks count), the guest-join gates,
 * then Turnstile for a new guest session. Guests wait in the lobby for
 * approval even when the room skips the lobby for signed-in participants.
 *
 * A guest without a passed check never meets a dead end: a tokenless
 * `hostApproval` request, a missing or failed Turnstile, puzzle or event
 * proof, and a network the adaptive abuse policy refuses for proof-free
 * steps all fall back to a session that is never marked verified. The
 * realtime room holds it in the lobby, flagged unverified, until a host
 * admits it individually. Its own tighter network and room limits apply on
 * top of the join limit; only a blocked network or browser is refused.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ meetingId: string }> }
) {
  return handleMeetGuestJoinPost(request, context);
}

export async function handleMeetGuestJoinPost(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> },
  options: {
    existingCookie?: string | null;
    /**
     * The pass was minted by the server for an entitled staff QA session,
     * not earned on a puzzle, so the redemption hard-block recheck is moot.
     */
    serverIssuedPass?: true;
  } = {}
) {
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return Response.json({ error: 'Invalid origin' }, { status: 403, headers });
  const { meetingId } = await params;
  if (!z.uuid().safeParse(meetingId).success)
    return Response.json(
      { error: 'Meeting not found' },
      { status: 404, headers }
    );
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  const displayName = normalizeMeetGuestName(parsed.data?.displayName);
  if (!parsed.success || !displayName)
    return Response.json(
      { error: 'Enter a display name', code: 'MEET_GUEST_NAME_REQUIRED' },
      { status: 400, headers }
    );
  const { beginEventWork, eventWork, hostApproval } = parsed.data;
  if (
    (eventWork || beginEventWork) &&
    ((eventWork && beginEventWork) ||
      hostApproval ||
      parsed.data.turnstileToken ||
      parsed.data.humanPassToken)
  )
    return Response.json(
      { error: 'Invalid verification' },
      { status: 400, headers }
    );
  const state = await resolveMeetGuestJoin(meetingId);
  if (state.kind !== 'available')
    return Response.json(
      { error: 'Guest join is unavailable', code: 'MEET_GUEST_UNAVAILABLE' },
      { status: 403, headers }
    );
  const verificationDisabled = Boolean(state.guestVerificationOverride);
  const event = state.eventExpiresAt;
  // The trusted-proxy client IP in every room: on Cloudflare Workers only
  // `cf-connecting-ip`, never a caller-supplied forwarding header.
  const network = meetEventClientIp(request.headers);
  if (event && !network && !verificationDisabled)
    return meetGuestRiskRefusal({ untrustedNetwork: true }, headers);
  const limiter = await guestJoinLimiter();
  const limit = await checkMeetGuestJoinLimit(
    { meetingId, network, ...(event ? { requireSharedStore: true } : {}) },
    limiter
  );
  if (!limit.ok)
    return Response.json(
      { error: 'Too many join attempts', code: 'MEET_GUEST_RATE_LIMITED' },
      {
        status: 429,
        headers: {
          ...headers,
          'Retry-After': String(limit.retryAfterSeconds),
        },
      }
    );
  const tokenSecret = getMeetRealtimeTokenSecret();
  const rawExistingCookie =
    options.existingCookie !== undefined
      ? options.existingCookie
      : readMeetGuestCookie(await cookies(), meetingId);
  const existing = await verifyMeetGuestSession(
    rawExistingCookie,
    meetingId,
    tokenSecret
  );
  const sessionResponse = async (
    session: Omit<
      Parameters<typeof guestSessionResponse>[0],
      'cookieHeader' | 'staffMeeting'
    >
  ) =>
    guestSessionResponse({
      ...session,
      cookieHeader: request.headers.get('cookie'),
      staffMeeting:
        !event &&
        !state.eventRoom &&
        !existing?.qa &&
        !!state.meeting.creator_id &&
        (await isVerifiedMeetCreator(state.meeting.creator_id)),
    });
  // Staff-only temporary override: while unexpired, guests may join without
  // Turnstile/puzzle verification. Rate limits and host admission still apply.
  // Reverts automatically the instant the override expires or is revoked.
  if (
    verificationDisabled &&
    !parsed.data.turnstileToken &&
    !parsed.data.humanPassToken &&
    !eventWork &&
    !beginEventWork
  ) {
    return sessionResponse({
      guestId: existing?.guestId ?? crypto.randomUUID(),
      meetingId,
      displayName,
      secret: tokenSecret,
      verified: false,
    });
  }
  const requestWork =
    beginEventWork ||
    (hostApproval &&
      !parsed.data.turnstileToken &&
      !parsed.data.humanPassToken);
  const respondWithSession = async (
    session: Parameters<typeof sessionResponse>[0]
  ) => {
    if (event && Date.now() >= event)
      return Response.json(
        { error: 'Event expired', code: 'MEET_GUEST_VERIFICATION_REQUIRED' },
        { status: 403, headers }
      );
    if (event) {
      const budget = await checkMeetGuestJoinLimit(
        {
          meetingId,
          network,
          eventLimit: meetEventGuestJoinLimit(),
          requireSharedStore: true,
        },
        limiter
      );
      if (!budget.ok)
        return Response.json(
          { error: 'Too many join attempts', code: 'MEET_GUEST_RATE_LIMITED' },
          {
            status: 429,
            headers: {
              ...headers,
              'Retry-After': String(budget.retryAfterSeconds),
            },
          }
        );
    }
    if (event && Date.now() >= event)
      return Response.json(
        { error: 'Event expired', code: 'MEET_GUEST_VERIFICATION_REQUIRED' },
        { status: 403, headers }
      );
    return sessionResponse(session);
  };
  /** The unverified, host-admission-only fallback described above. */
  const holdForHost = async (assessed?: MeetGuestUnverifiedRisk) => {
    // Without a trusted client IP the fallback has no network to budget or
    // look up, so it is refused outside local development.
    if (
      meetGuestNetworkUntrusted(network, event, meetGuestRequestHost(request))
    )
      return meetGuestRiskRefusal({ untrustedNetwork: true }, headers);
    const risk =
      assessed ??
      (await assessMeetGuestUnverifiedJoin(request, {
        meetingId,
        network,
        ...(event ? { event: true as const } : {}),
        hostAdmissionFallback: true,
      }));
    const networkLimit = risk.allowed
      ? risk.networkLimit
      : risk.hostAdmission?.networkLimit;
    if (networkLimit === undefined)
      return meetGuestRiskRefusal(risk.allowed ? undefined : risk, headers);
    const unverifiedLimit = await checkMeetGuestUnverifiedLimit(
      { meetingId, network, networkLimit },
      limiter
    );
    if (!unverifiedLimit.ok)
      return Response.json(
        { error: 'Too many join attempts', code: 'MEET_GUEST_RATE_LIMITED' },
        {
          status: 429,
          headers: {
            ...headers,
            'Retry-After': String(unverifiedLimit.retryAfterSeconds),
          },
        }
      );
    return respondWithSession({
      guestId: existing?.guestId ?? crypto.randomUUID(),
      meetingId,
      displayName,
      secret: tokenSecret,
      verified: false,
    });
  };
  let manualProof: number | undefined;
  let difficulty: 19 | 20 | 22 = 19;
  let eventRisk: MeetGuestUnverifiedRisk | undefined;
  if (event) {
    const eventLimit = await checkMeetGuestJoinLimit(
      {
        meetingId,
        network,
        eventLimit: meetEventGuestJoinLimit(),
        phase: requestWork ? 'challenge' : eventWork ? 'work' : 'verify',
        requireSharedStore: true,
      },
      limiter
    );
    if (!eventLimit.ok)
      return Response.json(
        { error: 'Too many join attempts', code: 'MEET_GUEST_RATE_LIMITED' },
        {
          status: 429,
          headers: {
            ...headers,
            'Retry-After': String(eventLimit.retryAfterSeconds),
          },
        }
      );
    eventRisk = await assessMeetGuestUnverifiedJoin(request, {
      meetingId,
      network,
      event: true,
      hostAdmissionFallback: true,
    });
    if (!eventRisk.allowed) return holdForHost(eventRisk);
    if (eventRisk.decision?.tier === 'challenge_required') {
      manualProof = event;
      difficulty = 22;
    } else if (eventRisk.decision?.tier === 'watch') {
      difficulty = 20;
    }
  }
  if (
    !eventWork &&
    ((!manualProof && existing?.turnstileVerified) ||
      (event && existing?.eventProof === event))
  )
    return Response.json(
      {
        ok: true,
        verified: !manualProof && !!existing?.turnstileVerified,
        ...(event && existing?.eventProof === event
          ? { proofAccepted: true }
          : {}),
      },
      { headers }
    );
  if (eventWork || beginEventWork || (event && requestWork)) {
    if (event) {
      const context = {
        meetingId,
        eventExpiresAt: event,
        network,
        displayName,
      };
      if (!eventWork)
        return Response.json(
          { challenge: issueMeetGuestWork(context, difficulty, tokenSecret) },
          { headers }
        );
      const guard = await meetHumanCheckGuard();
      if (guard) {
        const redeemed = await redeemMeetGuestWork(
          context,
          eventWork,
          tokenSecret,
          async (id, ttlMs) =>
            (
              await guard.incr(
                `meet-event-work:${id}`,
                1,
                Math.max(1_000, ttlMs)
              )
            ).n === 1,
          Date.now,
          difficulty
        ).catch(() => null);
        if (redeemed)
          return respondWithSession({
            guestId:
              existing?.guestId ??
              (await meetDeviceIdentity(
                meetingId,
                `guest-event-work:${redeemed}`
              )),
            meetingId,
            displayName,
            secret: tokenSecret,
            verified: false,
            eventProof: event,
          });
      }
    }
    return holdForHost(eventRisk);
  }
  const turnstileToken = parsed.data.turnstileToken?.trim();
  const devMode = process.env.NODE_ENV === 'development';
  const humanPassToken = parsed.data.humanPassToken?.trim();
  if (!turnstileToken && humanPassToken) {
    // A block that appeared after the puzzle was issued still stops the pass
    // (an event room's assessment above already refused it).
    if (!event && !options.serverIssuedPass) {
      const risk = await assessMeetGuestUnverifiedJoin(request, {
        meetingId,
        network,
        kind: 'human-check',
        recheck: true,
      });
      if (!risk.allowed && !risk.hostAdmission)
        return meetGuestRiskRefusal(risk, headers);
    }
    const secret = meetHumanCheckSecret();
    const pass = secret
      ? await redeemPassToken({
          secret,
          store: meetHumanCheckStore(
            await meetHumanCheckGuard(),
            Boolean(event)
          ),
          token: humanPassToken,
          scope: meetHumanCheckScope(meetingId, event),
          subject:
            event && network ? networkSubject(network) : (network ?? 'unknown'),
        }).catch(() => ({ ok: false }) as const)
      : ({ ok: false } as const);
    if (!pass.ok) return holdForHost(eventRisk);
    return respondWithSession({
      guestId:
        existing?.guestId ??
        (await meetDeviceIdentity(meetingId, `guest-human:${pass.jti}`)),
      meetingId,
      displayName,
      secret: tokenSecret,
      verified: !manualProof,
      eventProof: manualProof,
    });
  }
  if (
    (event && (!turnstileToken || devMode)) ||
    (!turnstileToken && hostApproval === true)
  )
    return holdForHost(eventRisk);
  try {
    await verifyTurnstileToken(request, turnstileToken, {
      devMode,
      // The Turnstile hint uses the same trusted IP, or none at all.
      ...(network ? { remoteIp: network } : { includeRemoteIp: false }),
      expectedHostname: new URL(request.url).hostname,
    });
  } catch {
    return holdForHost(eventRisk);
  }
  const verified = !devMode && !!turnstileToken;
  const guestId =
    existing?.guestId ??
    (verified
      ? await meetDeviceIdentity(meetingId, `guest-turnstile:${turnstileToken}`)
      : crypto.randomUUID());
  return respondWithSession({
    guestId,
    meetingId,
    displayName,
    secret: tokenSecret,
    verified: verified && !manualProof,
    eventProof: verified ? manualProof : undefined,
  });
}

async function guestSessionResponse({
  guestId,
  meetingId,
  displayName,
  secret,
  verified,
  eventProof,
  staffMeeting,
  cookieHeader,
}: {
  guestId: string;
  meetingId: string;
  displayName: string;
  secret: string;
  verified: boolean;
  eventProof?: number;
  staffMeeting: boolean;
  cookieHeader: string | null;
}) {
  const maxAge = staffMeeting
    ? MEET_STAFF_ROOM_DURATION_SECONDS
    : MEET_GUEST_TTL_SECONDS;
  const exp = Math.floor(Date.now() / 1000) + maxAge;
  const cookie = await signMeetGuestSession(
    {
      guestId,
      meetingId,
      displayName,
      exp,
      ...(staffMeeting ? { staffMeeting: true } : {}),
      ...(eventProof ? { eventProof } : {}),
      ...(verified ? { turnstileVerified: true } : {}),
    },
    secret
  );
  // `verified` tells a waiting guest whether the session passed a check, so
  // a lobby fallback never reads as an upgrade. `proofAccepted` marks a
  // renewed event proof: still unverified, but no longer limited to an
  // individual host admission.
  const response = Response.json(
    { ok: true, verified, ...(eventProof ? { proofAccepted: true } : {}) },
    { headers }
  );
  response.headers.append(
    'Set-Cookie',
    meetGuestCookieHeader(meetGuestCookieName(meetingId), cookie, maxAge)
  );
  for (const name of excessMeetGuestCookies(cookieHeader, meetingId))
    response.headers.append('Set-Cookie', meetGuestCookieHeader(name, '', 0));
  return response;
}

/**
 * Leaving as a guest forgets this browser's identity in this meeting and
 * keeps it in the others, the shared cookie name included.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return Response.json({ error: 'Invalid origin' }, { status: 403, headers });
  const { meetingId } = await params;
  if (!z.uuid().safeParse(meetingId).success)
    return Response.json(
      { error: 'Meeting not found' },
      { status: 404, headers }
    );
  const response = Response.json({ ok: true }, { headers });
  response.headers.append(
    'Set-Cookie',
    meetGuestCookieHeader(meetGuestCookieName(meetingId), '', 0)
  );
  const shared = await verifyMeetGuestSession(
    (await cookies()).get(MEET_GUEST_COOKIE)?.value,
    meetingId,
    getMeetRealtimeTokenSecret()
  );
  if (shared)
    response.headers.append(
      'Set-Cookie',
      meetGuestCookieHeader(MEET_GUEST_COOKIE, '', 0)
    );
  return response;
}
