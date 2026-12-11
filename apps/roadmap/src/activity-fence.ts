const HOUR = 3_600_000;
const MAX_FAILURES = 3;
/** Hours between probe runs while the fence is closed. */
const PROBE_HOURS = 6;

export type Attempt = { slot: number; failures: number };

/**
 * Admits at most one run per hourly slot. Three failures in a row close the
 * fence, which then admits one probe every six hours, so a fault that clears
 * (a GitHub outage, a fixed deploy) cannot stop the refresh for good. A run
 * that succeeds resets the count and restores the hourly schedule.
 * `ROADMAP_REFRESH_ENABLED` is the stop that never reopens by itself.
 */
export function reserveRefresh(
  enabled: boolean,
  scheduledTime: number,
  now: number,
  previous?: Attempt
): Attempt | null {
  if (
    !enabled ||
    !Number.isFinite(scheduledTime) ||
    scheduledTime > now ||
    now - scheduledTime >= HOUR
  )
    return null;
  const slot = Math.floor(scheduledTime / HOUR);
  if (previous) {
    const wait = previous.failures >= MAX_FAILURES ? PROBE_HOURS : 1;
    if (slot - previous.slot < wait) return null;
  }
  return { slot, failures: (previous?.failures ?? 0) + 1 };
}
