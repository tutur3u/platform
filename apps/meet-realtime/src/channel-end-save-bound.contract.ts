/**
 * The numbers and trace helpers the meeting document save oracle
 * (channel-end-save-bound.oracle.ts) and its calibrations share.
 */
import type { Observation } from '@tanstack/oracles';

/** The contract's numbers, written from the docs rather than imported. */
export const ATTEMPTS = 5;
export const MINUTE = 60_000;
/** Final-save delays after end saves 1 to 4; the fifth waits out the hour. */
export const FINAL_DELAYS = [30_000, 120_000, 600_000, 1_800_000];
export const WINDOW = 3_600_000;
/** A join asks for a save this long after it at the earliest. */
export const JOIN_SAVE_DELAY = 1_000;
/** End saves stay this far apart. */
export const END_SAVE_GAP = 2_000;
/** The most alarms a wait of `ms` may run. */
export const alarmLimit = (ms: number) => 50 + Math.floor(ms / 1_000);
/** The failure backoff after n failed requests: 20 s, 40 s, then a minute. */
export const backoff = (failures: number) =>
  Math.min(MINUTE, 10_000 * 2 ** Math.min(failures, 3));

/** Requests happen only while time passes, in the step that observed them. */
export interface Request {
  step: number;
  at: number;
  status: number;
  /** Answered with a stored revision ahead of its version: nothing written. */
  stale?: boolean;
  /** Which content it carried: equal numbers mean the same content. */
  content: number;
}
export const observed = <T>(
  trace: ReadonlyArray<Observation>,
  checkpoint: string
) =>
  trace
    .filter((entry) => entry.checkpoint === checkpoint)
    .map((entry) => entry.value as T);
/**
 * The requests as the laws judge them: an answer that wrote nothing because
 * the version was stale is a conflict, whatever its status.
 */
export const judged = (trace: ReadonlyArray<Observation>) =>
  observed<Request>(trace, 'request').map((request) =>
    request.stale ? { ...request, status: 409 } : request
  );

/** Corrupt traces: the request list replaced, other observations kept. */
export const withRequests = (
  trace: ReadonlyArray<Observation>,
  requests: Request[]
): Observation[] => [
  ...trace.filter((entry) => entry.checkpoint !== 'request'),
  ...requests.map((value) => ({ checkpoint: 'request', value })),
];
export const appended = (
  trace: ReadonlyArray<Observation>,
  checkpoint: string,
  value: unknown
): Observation[] => [...trace, { checkpoint, value }];
