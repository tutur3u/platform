import type { ServerTrustDecision } from '@tuturuuu/utils/abuse-protection/reputation';

/** How long one network's backend facts are reused. */
export const MEET_GUEST_RECHECK_WINDOW_MS = 60_000;
/** How long a failed block lookup refuses its network before a retry. */
export const MEET_GUEST_FAILED_LOOKUP_RETRY_MS = 2_000;
/** Guest sessions remembered per server instance, least recently used out. */
export const MEET_GUEST_SESSION_CACHE_LIMIT = 5_000;
/** Networks with a live budget per server instance; beyond it, refuse. */
export const MEET_GUEST_NETWORK_BUDGET_LIMIT = 20_000;

/** Backend facts about one client network, independent of the browser. */
export type MeetGuestNetworkFacts = {
  /** The authoritative reputation row, or null when it was unavailable. */
  trust: ServerTrustDecision | null;
  /** False when the IP or its network is blocked or its block lookup failed. */
  networkAllowed: boolean;
  /** The block lookup failed: refused, and retried after a short window. */
  lookupFailed?: true;
};

type Window = { expiresAt: number; facts: Promise<MeetGuestNetworkFacts> };

/** No backend read was allowed: fail closed. */
const REFUSED: MeetGuestNetworkFacts = { trust: null, networkAllowed: false };
/** The backend read failed: fail closed until the short retry window ends. */
const FAILED: MeetGuestNetworkFacts = {
  trust: null,
  networkAllowed: false,
  lookupFailed: true,
};

const sessions = new Map<string, Window>();
const networks = new Map<string, Window>();

/** One guest session on one meeting, seen from one client network. */
export function meetGuestSessionKey(input: {
  meetingId: string;
  guestId: string;
  networkSubject: string;
  eventExpiresAt: number | undefined;
}) {
  return JSON.stringify([
    input.meetingId,
    input.guestId,
    input.networkSubject,
    input.eventExpiresAt ?? 0,
  ]);
}

/**
 * The per-network budget: one backend lookup set per network subject (an
 * IPv4 address or an IPv6 /64) per window, across every guest. Within the
 * window the network's last facts are reused, including an unavailable
 * reputation row, and concurrent requests share the one in-flight load.
 *
 * A failed block lookup refuses the network too, but only until a short
 * retry window from the load's start ends, so a passing backend failure
 * cannot lock a venue's shared address out for a full window, while repeated
 * failures still cost at most one lookup set per retry window.
 *
 * Full windows expire in insertion order and are swept from the front; a
 * failed window is replaced once it expires and otherwise frees its slot
 * when the sweep reaches it. When every slot is taken, a new network is
 * refused without a lookup.
 */
function networkWindow(
  subject: string,
  load: () => Promise<MeetGuestNetworkFacts>,
  now: number
): Window | null {
  for (const [stale, entry] of networks) {
    if (entry.expiresAt > now) break;
    networks.delete(stale);
  }
  const current = networks.get(subject);
  if (current && current.expiresAt > now) return current;
  if (current) networks.delete(subject);
  if (networks.size >= MEET_GUEST_NETWORK_BUDGET_LIMIT) return null;
  const retryAt = now + MEET_GUEST_FAILED_LOOKUP_RETRY_MS;
  const entry: Window = {
    expiresAt: now + MEET_GUEST_RECHECK_WINDOW_MS,
    facts: load()
      .catch(() => FAILED)
      .then((facts) => {
        if (facts.lookupFailed)
          entry.expiresAt = Math.min(entry.expiresAt, retryAt);
        return facts;
      }),
  };
  networks.set(subject, entry);
  return entry;
}

/**
 * The backend facts for a guest session's recheck. A session hit refreshes
 * its recency; a miss, including after eviction, goes through the network
 * budget, so neither the session cache size nor its eviction can cause
 * another lookup within a network's window.
 */
export function readMeetGuestNetworkFacts(input: {
  sessionKey: string;
  networkSubject: string;
  load: () => Promise<MeetGuestNetworkFacts>;
  now?: () => number;
}): Promise<MeetGuestNetworkFacts> {
  const now = (input.now ?? Date.now)();
  const cached = sessions.get(input.sessionKey);
  if (cached) {
    sessions.delete(input.sessionKey);
    if (cached.expiresAt > now) {
      sessions.set(input.sessionKey, cached);
      return cached.facts;
    }
  }
  const window = networkWindow(input.networkSubject, input.load, now);
  if (!window) return Promise.resolve(REFUSED);
  sessions.set(input.sessionKey, window);
  while (sessions.size > MEET_GUEST_SESSION_CACHE_LIMIT) {
    const leastRecent = sessions.keys().next().value;
    if (leastRecent === undefined) break;
    sessions.delete(leastRecent);
  }
  return window.facts;
}

/** Forgets every remembered window (tests and configuration changes). */
export function clearMeetGuestRecheckWindow() {
  sessions.clear();
  networks.clear();
}
