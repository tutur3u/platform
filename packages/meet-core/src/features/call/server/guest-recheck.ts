import {
  type AbuseRiskDecision,
  loadAuthoritativeTrustDecision,
  resolveAbuseRiskDecision,
} from '@tuturuuu/utils/abuse-protection/reputation';
import { networkSubject } from '@tuturuuu/utils/network-subject';
import {
  meetEventClientIp,
  meetEventNetworkState,
} from './guest-event-network';
import {
  type MeetGuestNetworkFacts,
  meetGuestSessionKey,
  readMeetGuestNetworkFacts,
} from './guest-recheck-window';
import { meetGuestNetworkUntrusted } from './guest-risk-refusal';
import {
  MEET_GUEST_UNTRUSTED_NETWORK_RISK,
  MEET_GUEST_UNVERIFIED_ROUTE,
  type MeetGuestUnverifiedRisk,
  meetGuestRiskVerdict,
  meetGuestUserAgentBlocked,
} from './guest-unverified-risk';

/** An ordinary room under the local flag has no network to look up. */
const LOCAL_FACTS: MeetGuestNetworkFacts = {
  trust: null,
  networkAllowed: true,
};

type RecheckSources = {
  loadTrust?: typeof loadAuthoritativeTrustDecision;
  networkState?: typeof meetEventNetworkState;
  resolve?: typeof resolveAbuseRiskDecision;
  allowUntrustedLocalIp?: (host: string | null | undefined) => boolean;
  now?: () => number;
};

/**
 * Rechecks a signed guest session on a page load, token or guest API call in
 * two layers.
 *
 * Local, on every request and with no backend read: a missing trusted client
 * IP is refused (an event room always, an ordinary room unless the local
 * flag and a local host are set), and the full `User-Agent` header is
 * classified for a hard block.
 *
 * Backend facts that do not depend on the browser (the authoritative
 * reputation row and the IP and proxy blocks) come from the per-network
 * window, at most one lookup set per network each window across every
 * guest; a failed block lookup refuses only for the short retry window. The request's own user agent is then scored over the cached row
 * locally, so one guest's browser never sets the tier for another.
 *
 * An unavailable reputation row is a fact for the window: an event room
 * refuses, an ordinary room keeps the base fallback.
 */
export async function recheckMeetGuestSession(
  input: {
    meetingId: string;
    guestId: string;
    headers: Headers;
    eventExpiresAt?: number;
  },
  sources: RecheckSources = {}
): Promise<MeetGuestUnverifiedRisk> {
  const { headers } = input;
  const network = meetEventClientIp(headers);
  const event = input.eventExpiresAt ? (true as const) : undefined;
  if (
    meetGuestNetworkUntrusted(
      network,
      event,
      headers.get('host'),
      sources.allowUntrustedLocalIp
    )
  )
    return MEET_GUEST_UNTRUSTED_NETWORK_RISK;
  if (meetGuestUserAgentBlocked(headers))
    return meetGuestRiskVerdict({ decision: null, hardBlocked: true });
  const loadTrust = sources.loadTrust ?? loadAuthoritativeTrustDecision;
  const networkState = sources.networkState ?? meetEventNetworkState;
  const facts = network
    ? await readMeetGuestNetworkFacts({
        sessionKey: meetGuestSessionKey({
          meetingId: input.meetingId,
          guestId: input.guestId,
          networkSubject: networkSubject(network),
          eventExpiresAt: input.eventExpiresAt,
        }),
        networkSubject: networkSubject(network),
        load: async () => {
          const [trust, state] = await Promise.all([
            loadTrust(network).catch(() => null),
            networkState(network),
          ]);
          return {
            trust,
            networkAllowed: state === 'allowed',
            ...(state === 'unavailable' ? { lookupFailed: true as const } : {}),
          };
        },
        now: sources.now,
      })
    : LOCAL_FACTS;
  let decision: AbuseRiskDecision | null = null;
  if (facts.trust) {
    try {
      decision = await (sources.resolve ?? resolveAbuseRiskDecision)({
        authKind: 'temp',
        headers,
        ipAddress: network ?? null,
        isRead: false,
        method: 'POST',
        route: MEET_GUEST_UNVERIFIED_ROUTE,
        serverDecision: facts.trust,
      });
    } catch {
      decision = null;
    }
  }
  return meetGuestRiskVerdict({
    decision,
    hardBlocked: !facts.networkAllowed || facts.trust?.limitMode === 'blocked',
    ...(event ? { event } : {}),
  });
}
