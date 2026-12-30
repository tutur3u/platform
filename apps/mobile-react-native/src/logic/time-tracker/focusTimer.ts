// Matches apps/mobile/lib/features/time_tracker/pomodoro/pomodoro_state.dart, pomodoro_controller.dart, and data/models/time_tracking/pomodoro_settings.dart

import type {
  PomodoroPhase,
  PomodoroRun,
  PomodoroSettings,
  PomodoroState,
} from './types';

export const POMODORO_SESSION_TAG = 'pomodoro';

/** Phase completion delay threshold (1 minute) beyond which completion is considered unattended. */
export const POMODORO_ON_TIME_MS = 60_000;

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  sessionsUntilLongBreak: 4,
  autoStartBreaks: false,
  autoStartFocus: false,
};

export const IDLE_POMODORO_STATE: PomodoroState = {
  phase: 'idle',
  deadlineMs: null,
  remainingMs: 0,
  completedFocus: 0,
  userId: null,
  wsId: null,
  sessionId: null,
  taskId: null,
  taskName: null,
  title: null,
  runs: [],
};

export function isPomodoroIdle(state: PomodoroState): boolean {
  return state.phase === 'idle';
}

export function isPomodoroRunning(state: PomodoroState): boolean {
  return state.phase !== 'idle' && state.deadlineMs !== null;
}

export function isPomodoroPaused(state: PomodoroState): boolean {
  return state.phase !== 'idle' && state.deadlineMs === null;
}

export function pomodoroRemainingMs(state: PomodoroState, now: Date): number {
  if (state.deadlineMs === null) {
    return Math.max(0, state.remainingMs);
  }
  const left = state.deadlineMs - now.getTime();
  return left > 0 ? left : 0;
}

/** Whether a timestamp occurred during an active run of the current focus phase. */
export function pomodoroRanAt(
  state: PomodoroState,
  timestampMs: number
): boolean {
  return state.runs.some((run) => {
    const end = run.endMs ?? state.deadlineMs;
    return end !== null && timestampMs >= run.startMs && timestampMs < end;
  });
}

function openRunAt(runs: readonly PomodoroRun[], atMs: number): PomodoroRun[] {
  return [
    ...runs.filter((run) => run.endMs !== null),
    { startMs: atMs, endMs: null },
  ];
}

function closeRunAt(runs: readonly PomodoroRun[], atMs: number): PomodoroRun[] {
  return runs.map((run) =>
    run.endMs === null ? { startMs: run.startMs, endMs: atMs } : run
  );
}

/** Starts or adopts a focus phase counting down `settings.focusMinutes` from `now`. */
export function startFocusPhase(
  settings: PomodoroSettings,
  now: Date,
  context: {
    readonly userId: string;
    readonly wsId: string;
    readonly sessionId: string;
    readonly title: string | null;
    readonly taskId?: string | null;
    readonly taskName?: string | null;
    readonly completedFocus?: number;
  }
): PomodoroState {
  const lengthMs = settings.focusMinutes * 60_000;
  const nowMs = now.getTime();
  return {
    phase: 'focus',
    deadlineMs: nowMs + lengthMs,
    remainingMs: lengthMs,
    completedFocus: context.completedFocus ?? 0,
    userId: context.userId,
    wsId: context.wsId,
    sessionId: context.sessionId,
    taskId: context.taskId ?? null,
    taskName: context.taskName ?? null,
    title: context.title,
    runs: [{ startMs: nowMs, endMs: null }],
  };
}

/** Pauses a running phase, preserving remaining milliseconds and closing the active run. */
export function pausePomodoroPhase(
  state: PomodoroState,
  now: Date
): PomodoroState {
  if (!isPomodoroRunning(state)) return state;
  const nowMs = now.getTime();
  return {
    ...state,
    deadlineMs: null,
    remainingMs: pomodoroRemainingMs(state, now),
    runs: closeRunAt(state.runs, nowMs),
  };
}

/** Resumes a paused or waiting phase with a new deadline `now + remainingMs`. */
export function resumePomodoroPhase(
  state: PomodoroState,
  now: Date,
  options: {
    readonly sessionId?: string | null;
    readonly resetRuns?: boolean;
  } = {}
): PomodoroState {
  if (!isPomodoroPaused(state)) return state;
  const nowMs = now.getTime();
  const nextSessionId =
    options.sessionId !== undefined ? options.sessionId : state.sessionId;
  const nextRuns = options.resetRuns
    ? [{ startMs: nowMs, endMs: null }]
    : openRunAt(state.runs, nowMs);
  return {
    ...state,
    deadlineMs: nowMs + Math.max(0, state.remainingMs),
    sessionId: nextSessionId,
    runs: nextRuns,
  };
}

export interface PhaseCompletionResult {
  readonly state: PomodoroState;
  readonly endedPhase: PomodoroPhase;
  readonly wasUnattended: boolean;
  /** True when transitioning out of a break on time with `autoStartFocus` enabled. */
  readonly shouldAutoStartFocusSession: boolean;
  /** Non-null when an unattended focus phase should trim its server session back to its deadline. */
  readonly trimFocusSessionToMs: number | null;
}

/**
 * Transitions the Pomodoro to the next phase upon completion or skip.
 * Unattended completions (more than 1 minute past deadline) never auto-start focus.
 */
export function completePomodoroPhase(
  state: PomodoroState,
  settings: PomodoroSettings,
  now: Date,
  options: { readonly autoStartedSessionId?: string | null } = {}
): PhaseCompletionResult {
  if (state.phase === 'idle') {
    return {
      state,
      endedPhase: 'idle',
      wasUnattended: false,
      shouldAutoStartFocusSession: false,
      trimFocusSessionToMs: null,
    };
  }

  const nowMs = now.getTime();
  const deadlineMs = state.deadlineMs;
  const wasUnattended =
    deadlineMs !== null && nowMs - deadlineMs > POMODORO_ON_TIME_MS;

  switch (state.phase) {
    case 'focus': {
      const completedFocus = state.completedFocus + 1;
      const isLongBreak =
        settings.sessionsUntilLongBreak > 0 &&
        completedFocus % settings.sessionsUntilLongBreak === 0;
      const nextPhase: PomodoroPhase = isLongBreak ? 'longBreak' : 'shortBreak';
      const lengthMs =
        (isLongBreak ? settings.longBreakMinutes : settings.shortBreakMinutes) *
        60_000;
      const anchorMs =
        wasUnattended && deadlineMs !== null ? deadlineMs : nowMs;
      const nextDeadlineMs = settings.autoStartBreaks
        ? anchorMs + lengthMs
        : null;

      return {
        state: {
          ...state,
          phase: nextPhase,
          completedFocus,
          remainingMs: lengthMs,
          deadlineMs: nextDeadlineMs,
          sessionId: null,
          runs: closeRunAt(state.runs, anchorMs),
        },
        endedPhase: 'focus',
        wasUnattended,
        shouldAutoStartFocusSession: false,
        trimFocusSessionToMs: wasUnattended ? deadlineMs : null,
      };
    }
    case 'shortBreak':
    case 'longBreak': {
      const lengthMs = settings.focusMinutes * 60_000;
      const shouldAutoStart = settings.autoStartFocus && !wasUnattended;
      const sessionId =
        shouldAutoStart &&
        options.autoStartedSessionId !== undefined &&
        options.autoStartedSessionId !== null
          ? options.autoStartedSessionId
          : null;

      return {
        state: {
          ...state,
          phase: 'focus',
          remainingMs: lengthMs,
          deadlineMs: sessionId === null ? null : nowMs + lengthMs,
          sessionId,
          runs: sessionId === null ? [] : [{ startMs: nowMs, endMs: null }],
        },
        endedPhase: state.phase,
        wasUnattended,
        shouldAutoStartFocusSession: shouldAutoStart,
        trimFocusSessionToMs: null,
      };
    }
    default: {
      const exhaustive: never = state.phase;
      return exhaustive;
    }
  }
}

/**
 * Reconciles every phase whose deadline has elapsed at `now` (e.g., after app
 * resume). Stops as soon as a phase waits for user action (such as unattended focus).
 */
export function reconcilePomodoroState(
  initial: PomodoroState,
  settings: PomodoroSettings,
  now: Date
): {
  readonly state: PomodoroState;
  readonly completions: readonly PhaseCompletionResult[];
} {
  let current = initial;
  const completions: PhaseCompletionResult[] = [];
  const nowMs = now.getTime();
  let guard = 0;

  while (
    isPomodoroRunning(current) &&
    current.deadlineMs !== null &&
    current.deadlineMs <= nowMs &&
    guard < 16
  ) {
    const result = completePomodoroPhase(current, settings, now);
    completions.push(result);
    current = result.state;
    guard++;
  }

  return { state: current, completions };
}
