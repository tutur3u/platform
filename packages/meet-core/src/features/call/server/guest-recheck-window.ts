/** How long one guest session's hard-block recheck result is reused. */
export const MEET_GUEST_RECHECK_WINDOW_MS = 60_000;
/** Upper bound on remembered sessions per server instance. */
const MAX_ENTRIES = 5_000;
/** User agents longer than this are keyed by their prefix. */
const MAX_USER_AGENT_KEY = 512;

type Entry = { expiresAt: number; result: Promise<unknown> };

const entries = new Map<string, Entry>();

/**
 * The window key: one guest session on one meeting, seen from one trusted
 * client network and browser. A new network or user agent is checked again
 * at once, so it never inherits an earlier result.
 */
export function meetGuestRecheckKey(input: {
  meetingId: string;
  guestId: string;
  network: string | undefined;
  eventExpiresAt: number | undefined;
  userAgent: string | null;
}) {
  return JSON.stringify([
    input.meetingId,
    input.guestId,
    input.network ?? '',
    input.eventExpiresAt ?? 0,
    (input.userAgent ?? '').slice(0, MAX_USER_AGENT_KEY),
  ]);
}

/**
 * Runs a guest's backend recheck (reputation and IP block lookups) at most
 * once per key within the window and shares the pending result with
 * concurrent requests, so page loads, token requests and guest API calls in
 * a burst cost one lookup set. A result `reusable` rejects, or a failed
 * check, is dropped so the next request asks again. Entries are per server
 * instance and bounded; the oldest are evicted first.
 */
export async function withinMeetGuestRecheckWindow<T>(
  key: string,
  check: () => Promise<T>,
  options: { now?: () => number; reusable?: (result: T) => boolean } = {}
): Promise<T> {
  const now = (options.now ?? Date.now)();
  for (const [stale, entry] of entries) {
    if (entry.expiresAt > now) break;
    entries.delete(stale);
  }
  const cached = entries.get(key);
  if (cached && cached.expiresAt > now) return cached.result as Promise<T>;
  const result = check();
  const entry = { expiresAt: now + MEET_GUEST_RECHECK_WINDOW_MS, result };
  entries.delete(key);
  entries.set(key, entry);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  const forget = () => {
    if (entries.get(key) === entry) entries.delete(key);
  };
  try {
    const value = await result;
    if (options.reusable && !options.reusable(value)) forget();
    return value;
  } catch (error) {
    forget();
    throw error;
  }
}

/** Forgets every remembered recheck (tests and configuration changes). */
export function clearMeetGuestRecheckWindow() {
  entries.clear();
}
