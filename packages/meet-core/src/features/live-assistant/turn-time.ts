/**
 * Times that order private Mira turns on this device. Replayed turns carry
 * server times and new turns carry device times, so the two clocks may
 * disagree; these helpers keep the timeline in insertion order regardless.
 */

/** A time for a new turn that never precedes the latest turn already shown. */
export function nextTurnAt(latest = 0, now = Date.now()) {
  return Math.max(now, latest + 1);
}

/**
 * Times for replayed turns, shifted together so the newest is no later than
 * now. A server clock ahead of this device would otherwise place every
 * replayed turn after the turns this device adds next.
 */
export function replayedTurnTimes(
  times: readonly (string | undefined)[],
  now = Date.now()
) {
  const parsed = times.map((time) => {
    const value = time ? Date.parse(time) : Number.NaN;
    return Number.isFinite(value) ? value : now;
  });
  const newest = parsed.length ? Math.max(...parsed) : now;
  const shift = Math.max(0, newest - now);
  return parsed.map((value) => value - shift);
}
