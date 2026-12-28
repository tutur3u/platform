/**
 * Presenter timer as one explicit machine. Times are epoch milliseconds
 * supplied by the caller, so transitions are pure and testable.
 */
export type SlidesTimerState =
  | { kind: 'idle' }
  | { kind: 'running'; startedAt: number; accumulatedMs: number }
  | { kind: 'paused'; accumulatedMs: number };

export type SlidesTimerEvent =
  | { type: 'start'; at: number }
  | { type: 'pause'; at: number }
  | { type: 'resume'; at: number }
  | { type: 'reset' };

export const initialSlidesTimerState: SlidesTimerState = { kind: 'idle' };

export function slidesTimerElapsedMs(
  state: SlidesTimerState,
  now: number
): number {
  switch (state.kind) {
    case 'idle':
      return 0;
    case 'running':
      return state.accumulatedMs + Math.max(0, now - state.startedAt);
    case 'paused':
      return state.accumulatedMs;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

/** Admits only events that are valid in the current state. */
export function slidesTimerReducer(
  state: SlidesTimerState,
  event: SlidesTimerEvent
): SlidesTimerState {
  if (event.type === 'reset') return initialSlidesTimerState;

  switch (state.kind) {
    case 'idle':
      return event.type === 'start'
        ? { kind: 'running', startedAt: event.at, accumulatedMs: 0 }
        : state;
    case 'running':
      return event.type === 'pause'
        ? {
            kind: 'paused',
            accumulatedMs: slidesTimerElapsedMs(state, event.at),
          }
        : state;
    case 'paused':
      return event.type === 'resume'
        ? {
            kind: 'running',
            startedAt: event.at,
            accumulatedMs: state.accumulatedMs,
          }
        : state;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

/** Formats elapsed time as `m:ss`, or `h:mm:ss` from one hour. */
export function formatSlidesTimer(elapsedMs: number): string {
  const totalSeconds = Math.floor(Math.max(0, elapsedMs) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}
