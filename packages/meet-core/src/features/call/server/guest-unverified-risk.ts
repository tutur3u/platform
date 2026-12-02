import {
  classifyPotentialSpamUserAgent,
  extractUserAgentFromHeaders,
} from '@tuturuuu/utils/abuse-protection/user-agent';
import {
  type AbuseRiskDecision,
  applyRateLimitDecision,
  recordAbuseActivitySignal,
  resolveAbuseRiskDecision,
} from '@tuturuuu/utils/abuse-protection/reputation';
import { MEET_GUEST_UNVERIFIED_NETWORK_LIMIT } from '../lib/guest-unverified-limit';

import { meetEventNetworkAllowed } from './guest-event-network';
import { meetGuestLocalDevelopment } from './guest-risk-refusal';

export const MEET_GUEST_UNVERIFIED_ROUTE = '/api/meet-call/guest/unverified';
export const MEET_GUEST_HUMAN_CHECK_ROUTE = '/api/meet-call/guest/human-check';

/** Which tokenless step is being scored: a host-approval join or a puzzle. */
export type MeetGuestRiskKind = 'unverified' | 'human-check';

export type MeetGuestUnverifiedRisk =
  | {
      allowed: true;
      networkLimit: number;
      decision: AbuseRiskDecision | null;
    }
  | {
      allowed: false;
      decision: AbuseRiskDecision | null;
      /**
       * The budget for a session that only waits in the lobby for a host's
       * individual decision. Null when the network or browser is blocked
       * outright, which no host decision can lift.
       */
      hostAdmission: { networkLimit: number } | null;
      /** No trusted client IP outside local development. */
      untrustedNetwork?: true;
    };

type RiskSources = {
  resolve?: typeof resolveAbuseRiskDecision;
  record?: typeof recordAbuseActivitySignal;
  /** The IP and proxy block check, for every room despite its name. */
  eventNetworkAllowed?: typeof meetEventNetworkAllowed;
  localDevelopment?: () => boolean;
};

/**
 * Scores a join request that arrives without a Turnstile token with the
 * shared adaptive abuse policy. Restricted or challenge-required subjects are
 * refused any proof-free automatic step; the rest get a per-network budget
 * scaled by their trust multiplier, never above the base unverified limit
 * (restricted subjects get one). A bot or missing user agent, an active IP or
 * proxy block, or a `blocked` reputation row is a hard block in every room.
 * Every request is recorded so repeated unverified joins feed the subject's
 * reputation.
 *
 * A refused subject that is not blocked outright keeps a lobby-only budget
 * (`hostAdmission`), scaled the same way, so a venue whose network blocks
 * Turnstile can still ask a host. `hostAdmissionFallback` tells the recorder
 * the caller takes that path, so the signal names a held request, not a
 * refusal.
 *
 * When the reputation store is unreachable the request keeps the base
 * budget: the rate limits and the host's lobby approval still apply.
 *
 * A request without a trusted client IP is a hard block outside local
 * development, refused before any reputation or block lookup.
 */
export async function assessMeetGuestUnverifiedJoin(
  request: Pick<Request, 'headers'>,
  input: {
    meetingId: string;
    network: string | undefined;
    kind?: MeetGuestRiskKind;
    event?: true;
    recheck?: true;
    hostAdmissionFallback?: true;
  },
  sources: RiskSources = {}
): Promise<MeetGuestUnverifiedRisk> {
  const humanCheck = input.kind === 'human-check';
  const route = humanCheck
    ? MEET_GUEST_HUMAN_CHECK_ROUTE
    : MEET_GUEST_UNVERIFIED_ROUTE;
  const prefix = humanCheck
    ? 'meet_guest_human_check'
    : 'meet_guest_unverified';
  if (
    !input.network &&
    !(sources.localDevelopment ?? meetGuestLocalDevelopment)()
  )
    return {
      allowed: false,
      decision: null,
      hostAdmission: null,
      untrustedNetwork: true,
    };
  const resolve = sources.resolve ?? resolveAbuseRiskDecision;
  const record = sources.record ?? recordAbuseActivitySignal;
  let decision: AbuseRiskDecision | null = null;
  try {
    decision = await resolve({
      authKind: 'temp',
      headers: request.headers,
      ipAddress: input.network ?? null,
      isRead: false,
      method: 'POST',
      route,
      ...(input.event ? { requireServerDecision: true } : {}),
    });
  } catch (error) {
    console.warn('Meet unverified guest risk check unavailable', {
      kind: error instanceof Error ? error.name : 'unknown',
    });
  }
  // A blocked browser, network or reputation row is refused in every room,
  // because no host decision can lift it. Only a local development ordinary
  // room reaches this without a client IP; an event room requires one.
  const networkAllowed = sources.eventNetworkAllowed ?? meetEventNetworkAllowed;
  const hardBlocked =
    classifyPotentialSpamUserAgent(extractUserAgentFromHeaders(request.headers))
      .riskLevel === 'block' ||
    decision?.limitMode === 'blocked' ||
    ((!!input.event || !!input.network) &&
      !(await networkAllowed(input.network)));
  const refused =
    !!hardBlocked ||
    (!decision && !!input.event) ||
    decision?.tier === 'restricted' ||
    (decision?.tier === 'challenge_required' && !input.event);
  // A restricted subject gets the smallest budget whatever its multiplier.
  const networkLimit = !decision
    ? MEET_GUEST_UNVERIFIED_NETWORK_LIMIT
    : decision.tier === 'restricted'
      ? 1
      : Math.min(
          MEET_GUEST_UNVERIFIED_NETWORK_LIMIT,
          applyRateLimitDecision(MEET_GUEST_UNVERIFIED_NETWORK_LIMIT, decision)
        );
  const heldForHost = refused && !hardBlocked && !!input.hostAdmissionFallback;
  if (decision?.subjects.length && !input.recheck) {
    await record({
      ipAddress: input.network ?? null,
      method: 'POST',
      metadata: {
        meetingId: input.meetingId,
        refused,
        ...(heldForHost ? { hostAdmissionOnly: true } : {}),
      },
      reasonCode: heldForHost
        ? `${prefix}_host_admission_only`
        : refused
          ? `${prefix}_refused`
          : `${prefix}_${humanCheck ? 'issued' : 'join'}`,
      riskTier: decision.tier,
      route,
      // A refusal counts against the subject; a request that only reaches
      // the lobby is recorded without a penalty, so a venue network that
      // blocks the check never builds one on its own.
      signalType:
        refused && !heldForHost ? 'challenge_failed' : 'challenge_issued',
      subjects: decision.subjects,
    }).catch(() => undefined);
  }
  if (refused)
    return {
      allowed: false,
      decision,
      hostAdmission: hardBlocked ? null : { networkLimit },
    };
  return { allowed: true, decision, networkLimit };
}
