// Wall-clock windows for serving-worker publication (serving-workers.mjs).
//
// A window bounds every provider call, public read, request timeout and
// retry pause made inside it. The stage window covers stage admission, the
// 0% stage write, its read-backs and the smoke; each recovery opens its own
// window, so a slow stage can never eat the time reserved for restoring
// the serving version. Calls made outside any window keep their own
// per-request limits.
//
// Worst-case wall time of one publish (serving-workers.mjs publish), for any
// job or executor that wraps it and must never kill it between the stage
// write and the end of a recovery:
// - a provider read outside a window: 3 attempts of 30 s plus 2 s and 4 s
//   pauses = 96 s; a public read: 3 attempts of 15 s plus 6 s = 51 s;
// - before the stage: 6 provider reads and 1 public read = 627 s, plus the
//   upload subprocess, PUBLISHER_CALL_MS = 600 s;
// - a synchronous admission or recovery fence (A, at most 30 s for the
//   deploy-coordinator lease check) can run past a window by its own length,
//   because the window is checked when it returns;
// - stage window 150 s + A, unstage window 120 s + A;
// - assign: A + PUBLISHER_CALL_MS = 630 s, then a rollback window 120 s + A;
// - 2 more fences before the stage: 2A.
// Total: 627 + 600 + 60 + 180 + 150 + 630 + 150 = 2,397 s. With 300 s for
// process start, receipts and git, wrap a publish in at least 2,700 s.

/** Longest stage admission, stage write, read-backs and smoke may run. */
export const STAGE_WINDOW_MS = 150_000;

/** Longest one recovery (unstage, restore or rollback) may run. */
export const RECOVERY_WINDOW_MS = 120_000;

/** Longest one cf publisher subprocess (upload or assign) may run. */
export const PUBLISHER_CALL_MS = 600_000;

export class DeadlineError extends Error {
  constructor(phase, what) {
    super(`${phase} deadline exceeded ${what}`);
    this.name = 'DeadlineError';
    this.phase = phase;
  }
}

/** A window of `ms` milliseconds from now, named for its error messages. */
export function openWindow(phase, ms, now = Date.now) {
  return { phase, deadlineAt: now() + ms, now };
}

const remaining = (limits) =>
  limits ? limits.deadlineAt - limits.now() : Infinity;

/** Throw when the window has closed. */
export function checkWindow(limits, what) {
  if (remaining(limits) <= 0) throw new DeadlineError(limits.phase, what);
}

/** A request timeout capped by what is left of the window. */
export function requestTimeout(limits, capMs, what) {
  checkWindow(limits, `before ${what}`);
  return Math.max(1, Math.min(capMs, remaining(limits)));
}

/** A response that arrives after the window closed is not accepted. */
export function afterResponse(limits, what) {
  if (remaining(limits) < 0)
    throw new DeadlineError(limits.phase, `while reading ${what}`);
}

/** A pause that throws instead of crossing the window's deadline. */
export function boundedSleep(sleep, limits, what = '') {
  if (!limits) return sleep;
  return async (ms) => {
    if (remaining(limits) <= ms)
      throw new DeadlineError(
        limits.phase,
        `waiting ${ms} ms${what ? ` to read ${what}` : ''}`
      );
    await sleep(ms);
  };
}
