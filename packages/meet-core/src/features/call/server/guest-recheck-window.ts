import type { ServerTrustDecision } from '@tuturuuu/utils/abuse-protection/reputation';

/** How long one network's backend facts are reused. */
export const MEET_GUEST_RECHECK_WINDOW_MS = 60_000;
/** Guest sessions remembered per server instance, least recently used out. */
export const MEET_GUEST_SESSION_CACHE_LIMIT = 5_000;
/** Networks with a live budget per server instance; beyond it, refuse. */
export const MEET_GUEST_NETWORK_BUDGET_LIMIT = 20_000;

/** Backend facts about one client network, independent of the browser. */
export type MeetGuestNetworkFacts = {
  /** The authoritative reputation row, or null when it was unavailable. */
  trust: ServerTrustDecision | null;
  /** False when the IP or its network has an active IP or proxy block. */
  networkAllowed: boolean;
};

type Window = { expiresAt: number; facts: Promise<MeetGuestNetworkFacts> };

/** No backend read was allowed or it failed: fail closed. */
const REFUSED: MeetGuestNetworkFacts = { trust: null, networkAllowed: false };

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
 * reputation row. Entries expire in insertion order, so expired ones are
 * swept from the front; when every slot holds a live window, a new network
 * is refused without a lookup.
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
  if (current) return current;
  if (networks.size >= MEET_GUEST_NETWORK_BUDGET_LIMIT) return null;
  const entry = {
    expiresAt: now + MEET_GUEST_RECHECK_WINDOW_MS,
    facts: load().catch(() => REFUSED),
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
