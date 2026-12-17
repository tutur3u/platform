import { getLogAggregator } from './realtime-log-aggregator';

/**
 * Buffers realtime log entries for callers that have already verified the
 * actor and resolved a workspace they belong to. This module is not a server
 * action: page script reaches it only through `addRealtimeLog`, which checks
 * the session and membership first. The rate limit is held in memory, so it
 * counts per server instance.
 */

export const REALTIME_LOG_KIND_MAX_LENGTH = 32;
export const REALTIME_LOG_MESSAGE_MAX_LENGTH = 1000;
export const REALTIME_LOG_RATE_LIMIT = 60;
export const REALTIME_LOG_RATE_WINDOW_MS = 60_000;
const RATE_TRACKED_USERS_MAX = 5000;

const KIND_PATTERN = /^[a-z0-9_-]+$/i;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const recentWrites = new Map<string, number[]>();

function takeRateSlot(userId: string, now: number): boolean {
  const windowStart = now - REALTIME_LOG_RATE_WINDOW_MS;
  const writes = (recentWrites.get(userId) ?? []).filter(
    (time) => time > windowStart
  );
  if (writes.length >= REALTIME_LOG_RATE_LIMIT) {
    recentWrites.set(userId, writes);
    return false;
  }
  writes.push(now);
  recentWrites.delete(userId);
  recentWrites.set(userId, writes);
  if (recentWrites.size > RATE_TRACKED_USERS_MAX) {
    const oldest = recentWrites.keys().next().value;
    if (oldest !== undefined) recentWrites.delete(oldest);
  }
  return true;
}

export function resetRealtimeLogRateLimit(): void {
  recentWrites.clear();
}

/**
 * Adds one entry for a verified user and workspace UUID. Entries with an
 * invalid kind, a non-UUID identity or over the per-user rate are dropped;
 * long messages are truncated. Structured data is not stored.
 */
export function recordRealtimeLog(entry: {
  wsId: string;
  userId: string;
  kind: string;
  message: string;
}): boolean {
  const { wsId, userId, kind, message } = entry;
  if (!UUID_PATTERN.test(wsId) || !UUID_PATTERN.test(userId)) return false;
  if (
    typeof kind !== 'string' ||
    kind.length === 0 ||
    kind.length > REALTIME_LOG_KIND_MAX_LENGTH ||
    !KIND_PATTERN.test(kind)
  ) {
    return false;
  }
  if (typeof message !== 'string') return false;
  if (!takeRateSlot(userId, Date.now())) return false;

  try {
    getLogAggregator().add({
      wsId,
      userId,
      kind,
      message: message.slice(0, REALTIME_LOG_MESSAGE_MAX_LENGTH),
      timestamp: new Date(),
    });
    return true;
  } catch (error) {
    console.error('[RealtimeLogAggregator] Failed to add log:', error);
    return false;
  }
}

/** Flushes buffered entries; for server shutdown and tests only. */
export async function flushRealtimeLogs(): Promise<void> {
  await getLogAggregator().flush();
}
