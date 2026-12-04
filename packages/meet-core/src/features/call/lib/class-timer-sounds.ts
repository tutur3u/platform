import type { ClassTimer } from '@tuturuuu/realtime/meet';

/** Every cue the room timer can play. */
export const CLASS_TIMER_SOUND_CUES = [
  'start',
  'tick',
  'end',
  'pause',
  'resume',
] as const;
export type ClassTimerSoundCue = (typeof CLASS_TIMER_SOUND_CUES)[number];

/** Seconds left that tick: one marker at ten, then each of the last five. */
export const CLASS_TIMER_TICK_SECONDS: readonly number[] = [10, 5, 4, 3, 2, 1];

/**
 * A cue plays only this soon after the moment it marks. A late joiner, a
 * reconnect or a tab that wakes from the background never hears past cues.
 */
export const CLASS_TIMER_CUE_FRESH_MS = 2500;

/** One look at the room timer on the room's clock. */
export interface ClassTimerSoundFrame {
  timer: Pick<
    ClassTimer,
    'id' | 'status' | 'durationMs' | 'remainingMs' | 'endsAt' | 'updatedAt'
  > | null;
  /** The room's clock in ms (`Date.now()` plus the measured skew). */
  now: number;
}

export interface ClassTimerSoundEvent {
  cue: ClassTimerSoundCue;
  /** The run id plus phase; each key plays at most once. */
  key: string;
}

type Phase = 'running' | 'paused' | 'ended';

function remainingAt(
  timer: NonNullable<ClassTimerSoundFrame['timer']>,
  now: number
) {
  if (timer.status === 'paused') return timer.remainingMs;
  if (timer.status === 'ended' || !timer.endsAt) return 0;
  const endsAt = Date.parse(timer.endsAt);
  return Number.isFinite(endsAt)
    ? Math.max(0, endsAt - now)
    : timer.remainingMs;
}

const fresh = (at: number | null, now: number) =>
  at !== null &&
  now - at >= -CLASS_TIMER_CUE_FRESH_MS &&
  now - at <= CLASS_TIMER_CUE_FRESH_MS;

/**
 * Turns room timer frames into sound cues. Every client derives cues from the
 * shared timer on its own, so nothing travels over the call's media. A cue
 * is keyed by run id plus phase and remembered once observed, whether or not
 * it was audible, so muting and unmuting, rerenders and reconnect replays
 * never replay one.
 */
export function createClassTimerSoundScheduler() {
  const played = new Set<string>();
  let lastId: string | null = null;
  let lastPhase: Phase | null = null;

  const take = (
    events: ClassTimerSoundEvent[],
    cue: ClassTimerSoundCue,
    key: string
  ) => {
    if (played.has(key)) return;
    played.add(key);
    events.push({ cue, key });
  };

  return {
    /** The cues this frame earns, each returned once. */
    observe({ timer, now }: ClassTimerSoundFrame): ClassTimerSoundEvent[] {
      if (!timer) return [];
      const events: ClassTimerSoundEvent[] = [];
      const remaining = remainingAt(timer, now);
      const phase: Phase =
        timer.status === 'ended' || remaining <= 0
          ? 'ended'
          : timer.status === 'paused'
            ? 'paused'
            : 'running';
      const known = lastId === timer.id;
      // Run ids never come back, so an earlier run's keys can go.
      if (!known && lastId !== null) played.clear();
      const previous = known ? lastPhase : null;
      const updatedAt = Date.parse(timer.updatedAt);
      const changedAt = Number.isFinite(updatedAt) ? updatedAt : null;

      if (phase === 'running') {
        // The run began now: no pause has worn its time down yet.
        if (
          !known &&
          timer.durationMs - remaining <= CLASS_TIMER_CUE_FRESH_MS &&
          fresh(changedAt, now)
        )
          take(events, 'start', `${timer.id}:start`);
        if (previous === 'paused' && fresh(changedAt, now))
          take(events, 'resume', `${timer.id}:resume:${timer.updatedAt}`);
        const second = Math.ceil(remaining / 1000);
        // Only the second now showing ticks; one a slow frame skipped stays
        // silent. Ticks key on the stretch since the last change, so a minute
        // added near the end counts down again.
        if (CLASS_TIMER_TICK_SECONDS.includes(second))
          take(events, 'tick', `${timer.id}:${timer.updatedAt}:tick:${second}`);
      } else if (phase === 'paused') {
        if (previous === 'running' && fresh(changedAt, now))
          take(events, 'pause', `${timer.id}:pause:${timer.updatedAt}`);
      } else if (previous !== 'ended') {
        // A client counting down knows the end time. A timer the room already
        // closed carries only its update time, which on join is the join
        // itself, so only a client that watched it run trusts that.
        const at = timer.endsAt
          ? Date.parse(timer.endsAt)
          : known
            ? changedAt
            : null;
        if (fresh(Number.isFinite(at) ? at : null, now))
          take(events, 'end', `${timer.id}:end`);
      }
      lastId = timer.id;
      lastPhase = phase;
      return events;
    },
  };
}
