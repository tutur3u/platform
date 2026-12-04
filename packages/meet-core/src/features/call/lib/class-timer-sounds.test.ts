import { describe, expect, it } from 'vitest';
import {
  CLASS_TIMER_CUE_FRESH_MS,
  type ClassTimerSoundFrame,
  createClassTimerSoundScheduler,
} from './class-timer-sounds';

const START = Date.parse('2026-12-05T02:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

function running(durationMs: number, startedAt = START, id = 'run-1') {
  return {
    id,
    status: 'running' as const,
    durationMs,
    remainingMs: durationMs,
    endsAt: iso(startedAt + durationMs),
    updatedAt: iso(startedAt),
  };
}

/** Observes the timer every 250 ms from `from` to `to` and lists every cue. */
function sweep(
  scheduler: ReturnType<typeof createClassTimerSoundScheduler>,
  timer: ClassTimerSoundFrame['timer'],
  from: number,
  to: number
) {
  const cues: string[] = [];
  for (let now = from; now <= to; now += 250)
    for (const event of scheduler.observe({ timer, now })) cues.push(event.cue);
  return cues;
}

describe('createClassTimerSoundScheduler', () => {
  it('plays start, the countdown ticks and the end once per run', () => {
    const scheduler = createClassTimerSoundScheduler();
    const timer = running(60_000);
    const cues = sweep(scheduler, timer, START, START + 65_000);
    expect(cues).toEqual([
      'start',
      'tick',
      'tick',
      'tick',
      'tick',
      'tick',
      'tick',
      'end',
    ]);
    // Rerenders and a reconnect replay of the same frames play nothing.
    expect(sweep(scheduler, timer, START, START + 65_000)).toEqual([]);
  });

  it('keys each cue by run id and phase', () => {
    const scheduler = createClassTimerSoundScheduler();
    const keys = [
      START,
      START + 50_000,
      START + 55_000,
      START + 60_000,
    ].flatMap((now) =>
      scheduler.observe({ timer: running(60_000), now }).map((e) => e.key)
    );
    expect(keys).toEqual([
      'run-1:start',
      `run-1:${iso(START)}:tick:10`,
      `run-1:${iso(START)}:tick:5`,
      'run-1:end',
    ]);
  });

  it('starts over for a new run', () => {
    const scheduler = createClassTimerSoundScheduler();
    expect(sweep(scheduler, running(60_000), START, START)).toEqual(['start']);
    const next = running(60_000, START + 5000, 'run-2');
    expect(sweep(scheduler, next, START + 5000, START + 5000)).toEqual([
      'start',
    ]);
  });

  it('never replays past cues to a late joiner', () => {
    const scheduler = createClassTimerSoundScheduler();
    // Joins 30 s into a one-minute run: no start, only the cues still ahead.
    expect(
      sweep(scheduler, running(60_000), START + 30_000, START + 65_000)
    ).toEqual(['tick', 'tick', 'tick', 'tick', 'tick', 'tick', 'end']);
  });

  it('keeps a timer that ended before the join silent', () => {
    const scheduler = createClassTimerSoundScheduler();
    expect(
      sweep(scheduler, running(60_000), START + 120_000, START + 125_000)
    ).toEqual([]);
    // The room closed the timer; its update time is the join itself.
    const closed = {
      ...running(60_000),
      status: 'ended' as const,
      remainingMs: 0,
      endsAt: undefined,
      updatedAt: iso(START + 300_000),
    };
    const late = createClassTimerSoundScheduler();
    expect(sweep(late, closed, START + 300_000, START + 301_000)).toEqual([]);
  });

  it('skips a cue that a slow frame left behind', () => {
    const scheduler = createClassTimerSoundScheduler();
    scheduler.observe({ timer: running(60_000), now: START });
    // A background tab wakes long after the end: no late chime.
    const late = START + 60_000 + CLASS_TIMER_CUE_FRESH_MS + 1000;
    expect(scheduler.observe({ timer: running(60_000), now: late })).toEqual(
      []
    );
  });

  it('plays pause and resume once each, even when replayed', () => {
    const scheduler = createClassTimerSoundScheduler();
    const timer = running(60_000);
    scheduler.observe({ timer, now: START });
    const pausedAt = START + 20_000;
    const paused = {
      ...timer,
      status: 'paused' as const,
      remainingMs: 40_000,
      endsAt: undefined,
      updatedAt: iso(pausedAt),
    };
    expect(sweep(scheduler, paused, pausedAt, pausedAt + 1000)).toEqual([
      'pause',
    ]);
    const resumedAt = pausedAt + 30_000;
    const resumed = {
      ...paused,
      status: 'running' as const,
      endsAt: iso(resumedAt + 40_000),
      updatedAt: iso(resumedAt),
    };
    expect(sweep(scheduler, resumed, resumedAt, resumedAt + 1000)).toEqual([
      'resume',
    ]);
    // A reconnect replays the paused and resumed frames.
    expect(scheduler.observe({ timer: paused, now: resumedAt + 1000 })).toEqual(
      []
    );
    expect(
      scheduler.observe({ timer: resumed, now: resumedAt + 1250 })
    ).toEqual([]);
    expect(
      sweep(scheduler, resumed, resumedAt + 1500, resumedAt + 41_000)
    ).toEqual(['tick', 'tick', 'tick', 'tick', 'tick', 'tick', 'end']);
  });

  it('does not tick while paused in the last seconds', () => {
    const scheduler = createClassTimerSoundScheduler();
    scheduler.observe({ timer: running(60_000), now: START });
    const pausedAt = START + 57_000;
    const paused = {
      ...running(60_000),
      status: 'paused' as const,
      remainingMs: 3000,
      endsAt: undefined,
      updatedAt: iso(pausedAt),
    };
    expect(sweep(scheduler, paused, pausedAt, pausedAt + 5000)).toEqual([
      'pause',
    ]);
  });

  it('stays silent without a timer', () => {
    const scheduler = createClassTimerSoundScheduler();
    expect(scheduler.observe({ timer: null, now: START })).toEqual([]);
  });
});
