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
// write and the end of a recovery. A is one synchronous admission or
// recovery fence (at most 30 s for the deploy-coordinator lease check); it
// can run past a window by its own length, because the window is checked
// when it returns.
// - A provider read outside a window: 3 attempts of 30 s plus 2 s and 4 s
//   pauses = 96 s. A public read: 3 attempts of 15 s plus 6 s = 51 s.
// - Before the stage, both paths: 6 provider reads and 1 public read = 627 s,
//   plus 2 fences = 60 s.
// - Stage window 150 s + A = 180 s; unstage window 120 s + A = 150 s;
//   rollback window 120 s + A = 150 s.
// - Post-assignment asset verification takes at most 120 s on success of
//   the public build check. It is mutually exclusive with the final 150 s
//   rollback allowance and cannot initiate another write.
// Unguarded path (the packet executor):
// - upload subprocess, PUBLISHER_CALL_MS = 600 s; assign: A + 600 s = 630 s.
// - Total 627 + 60 + 600 + 180 + 150 + 630 + 150 = 2,397 s.
// Guarded path (satellite and independent release, guardPublisherWrites):
// - gated upload: 600 s subprocess + one 90 s gate read + 2A + a 3 s fresh
//   read = 753 s;
// - assign outside any window: 2A + a 3 s fresh read + a 30 s single POST +
//   6 read-backs of 96 s with 62 s of pauses = 731 s, then the public build
//   check, 12 reads of 51 s with 11 pauses of 5 s = 667 s, so 1,398 s.
// - Total 627 + 60 + 753 + 180 + 150 + 1,398 + 150 = 3,318 s.
// With 300 s for process start, receipts and git, wrap a publish in at least
// PUBLISH_FLOOR_MS = 3,620 s (3,618 s rounded up; 2,700 s suffices for the
// unguarded path alone). Every workflow job that runs a publish gets that
// plus its coordinator wait (serving-workers-workflow.test.mjs).

/** Longest stage admission, stage write, read-backs and smoke may run. */
export const STAGE_WINDOW_MS = 150_000;

/** Longest one recovery (unstage, restore or rollback) may run. */
export const RECOVERY_WINDOW_MS = 120_000;

/** Longest one cf publisher subprocess (upload or assign) may run. */
export const PUBLISHER_CALL_MS = 600_000;

/** Longest one cf CLI call inside a publisher subprocess may run. */
export const CF_CALL_MS = 300_000;

// The coordinator lease check only. A fence's GitHub reads (at most 10 s per
// fence, satellite-github-read.mjs) are not counted here: a known,
// pre-existing gap.
const FENCE_MS = 30_000;
const PROVIDER_READ_MS = 3 * 30_000 + 2_000 + 4_000;
const PUBLIC_READ_MS = 3 * 15_000 + 6_000;

/** Worst-case wall time of one guarded publish, phase by phase (above). */
export const GUARDED_PUBLISH_WORST_MS =
  6 * PROVIDER_READ_MS +
  PUBLIC_READ_MS +
  2 * FENCE_MS +
  (PUBLISHER_CALL_MS + 90_000 + 2 * FENCE_MS + 3_000) +
  (STAGE_WINDOW_MS + FENCE_MS) +
  (RECOVERY_WINDOW_MS + FENCE_MS) +
  (2 * FENCE_MS +
    3_000 +
    30_000 +
    6 * PROVIDER_READ_MS +
    62_000 +
    12 * PUBLIC_READ_MS +
    11 * 5_000) +
  (RECOVERY_WINDOW_MS + FENCE_MS);

/** Process start, receipt writes and git around one publish. */
export const PUBLISH_MARGIN_MS = 300_000;

/** Shortest wall time any job or executor wrapping one publish may allow. */
export const PUBLISH_FLOOR_MS = 3_620_000;

/**
 * The per-call cf cap for a publisher subprocess capped at `outerMs`:
 * strictly below it, so a cf call always ends before its subprocess is
 * killed, and never above CF_CALL_MS.
 */
export function cfCallCap(outerMs) {
  return Math.max(
    1,
    Math.min(CF_CALL_MS, outerMs - Math.min(1_000, Math.ceil(outerMs / 2)))
  );
}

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
