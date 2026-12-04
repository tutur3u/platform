import type { MeetRealtimeTokenPayload } from './primitives';
import { isMeetRoomAdmin, MEET_CLASS_COHOST_SCOPE } from './room-admins';

export { MEET_CLASS_COHOST_SCOPE };

export const CLASS_TIMER_MIN_MS = 60_000;
export const CLASS_TIMER_MAX_MS = 180 * 60_000;
export const CLASS_TIMER_PRESETS_MS = [
  60_000, 180_000, 300_000, 600_000,
] as const;

export type ClassTimerStatus = 'running' | 'paused' | 'ended';

export type ClassTimer = {
  id: string;
  status: ClassTimerStatus;
  durationMs: number;
  remainingMs: number;
  endsAt?: string;
  updatedAt: string;
  /** Whether clients play the timer's sound cues; absent means on. */
  sounds?: boolean;
};

export type ClassTimerAction =
  | 'start'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'sounds'
  | 'adjust';

/** The one step hosts add or take away while a timer runs or is paused. */
export const CLASS_TIMER_ADJUST_MS = 60_000;

export type ClassTimerCommand = {
  action: ClassTimerAction;
  durationMs?: number;
  /** On `adjust`: plus or minus {@link CLASS_TIMER_ADJUST_MS}. */
  deltaMs?: number;
  /** On `start` and `sounds`: whether the timer's sound cues play. */
  sounds?: boolean;
};

/** Whether a timer's sound cues play for the room. */
export function classTimerSoundsOn(timer: Pick<ClassTimer, 'sounds'>) {
  return timer.sounds !== false;
}

type TimerActor = Pick<MeetRealtimeTokenPayload, 'userId' | 'role' | 'scopes'>;

export function canStartClassTimer(actor: Pick<TimerActor, 'role' | 'scopes'>) {
  return isMeetRoomAdmin(actor);
}

/** Pause, resume, and stop stay with the meeting host. */
export function canControlClassTimer(actor: Pick<TimerActor, 'role'>) {
  return actor.role === 'host';
}

export function meetClassRole(
  actor: Parameters<typeof isMeetRoomAdmin>[0]
): 'host' | 'cohost' | 'participant' {
  if (actor.role === 'host') return 'host';
  if (isMeetRoomAdmin(actor)) return 'cohost';
  return 'participant';
}

export function canViewClassAttendance(
  actor: Pick<TimerActor, 'role' | 'scopes'>
) {
  return canStartClassTimer(actor);
}

export function presentClassTimer(
  timer: ClassTimer | null | undefined,
  now: string
): ClassTimer | null {
  if (!timer) return null;
  if (timer.status !== 'running' || !timer.endsAt) return timer;
  const remaining = Date.parse(timer.endsAt) - Date.parse(now);
  if (!Number.isFinite(remaining)) return timer;
  if (remaining > 0) {
    return remaining === timer.remainingMs
      ? timer
      : { ...timer, remainingMs: remaining };
  }
  return {
    ...timer,
    status: 'ended',
    remainingMs: 0,
    endsAt: undefined,
    updatedAt: now,
  };
}

export function classTimerServerMessage(
  timer: ClassTimer | null,
  serverNow: string
) {
  return { type: 'classTimer' as const, timer, serverNow };
}

export function applyClassTimerCommand(
  timer: ClassTimer | null | undefined,
  command: ClassTimerCommand,
  actor: TimerActor,
  now: string
): { ok: true; timer: ClassTimer | null } | { ok: false; error: string } {
  const current = presentClassTimer(timer, now);
  if (command.action === 'start') {
    if (!canStartClassTimer(actor))
      return { ok: false, error: 'permission_denied' };
    const durationMs = command.durationMs;
    if (
      !Number.isInteger(durationMs) ||
      durationMs === undefined ||
      durationMs < CLASS_TIMER_MIN_MS ||
      durationMs > CLASS_TIMER_MAX_MS
    )
      return { ok: false, error: 'invalid_duration' };
    return {
      ok: true,
      timer: {
        id: `${actor.userId}:${now}:${durationMs}`,
        status: 'running',
        durationMs,
        remainingMs: durationMs,
        endsAt: new Date(Date.parse(now) + durationMs).toISOString(),
        updatedAt: now,
        sounds: command.sounds !== false,
      },
    };
  }
  if (!canControlClassTimer(actor))
    return { ok: false, error: 'permission_denied' };
  if (command.action === 'stop') return { ok: true, timer: null };
  if (command.action === 'adjust') {
    const delta = command.deltaMs;
    if (delta !== CLASS_TIMER_ADJUST_MS && delta !== -CLASS_TIMER_ADJUST_MS)
      return { ok: false, error: 'invalid_duration' };
    if (!current || current.status === 'ended')
      return { ok: true, timer: current };
    const remainingMs = Math.min(
      CLASS_TIMER_MAX_MS,
      Math.max(0, current.remainingMs + delta)
    );
    if (remainingMs === current.remainingMs)
      return { ok: true, timer: current };
    if (remainingMs === 0)
      return {
        ok: true,
        timer: {
          ...current,
          status: 'ended',
          remainingMs: 0,
          endsAt: undefined,
          updatedAt: now,
        },
      };
    // The bar measures against the longer of the old length and what is left.
    const durationMs = Math.min(
      CLASS_TIMER_MAX_MS,
      Math.max(remainingMs, current.durationMs + Math.max(0, delta))
    );
    return {
      ok: true,
      timer: {
        ...current,
        durationMs,
        remainingMs,
        ...(current.status === 'running'
          ? { endsAt: new Date(Date.parse(now) + remainingMs).toISOString() }
          : {}),
        updatedAt: now,
      },
    };
  }
  if (command.action === 'sounds') {
    if (!current || typeof command.sounds !== 'boolean')
      return { ok: true, timer: current };
    // The run keeps its `updatedAt`: sound cues key pause and resume on it.
    return classTimerSoundsOn(current) === command.sounds
      ? { ok: true, timer: current }
      : { ok: true, timer: { ...current, sounds: command.sounds } };
  }
  if (command.action === 'pause') {
    if (!current || current.status !== 'running')
      return { ok: true, timer: current };
    if (current.remainingMs <= 0) {
      return {
        ok: true,
        timer: {
          ...current,
          status: 'ended',
          remainingMs: 0,
          endsAt: undefined,
          updatedAt: now,
        },
      };
    }
    return {
      ok: true,
      timer: {
        ...current,
        status: 'paused',
        remainingMs: current.remainingMs,
        endsAt: undefined,
        updatedAt: now,
      },
    };
  }
  if (!current || current.status !== 'paused' || current.remainingMs <= 0)
    return { ok: true, timer: current };
  return {
    ok: true,
    timer: {
      ...current,
      status: 'running',
      endsAt: new Date(Date.parse(now) + current.remainingMs).toISOString(),
      updatedAt: now,
    },
  };
}

/** Ceil to the next second. Hours use h:mm:ss; shorter timers use mm:ss. */
export function formatClassTimer(remainingMs: number) {
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const clock = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return hours > 0 ? `${hours}:${clock}` : clock;
}
