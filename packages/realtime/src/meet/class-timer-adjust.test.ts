import { describe, expect, it } from 'vitest';
import {
  applyClassTimerCommand,
  CLASS_TIMER_ADJUST_MS,
  CLASS_TIMER_MAX_MS,
  type ClassTimer,
  presentClassTimer,
} from './class-timer';

const NOW = '2026-12-04T12:00:00.000Z';
const at = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
const host = { userId: 'host', role: 'host' as const, scopes: [] };
const speaker = { userId: 'speaker', role: 'speaker' as const, scopes: [] };

function apply(
  timer: ClassTimer | null,
  command: Parameters<typeof applyClassTimerCommand>[1],
  now = NOW,
  actor: Parameters<typeof applyClassTimerCommand>[2] = host
) {
  const result = applyClassTimerCommand(timer, command, actor, now);
  if (!result.ok) throw new Error(result.error);
  return result.timer;
}

const start = (durationMs = 300_000) =>
  apply(null, { action: 'start', durationMs }) as ClassTimer;

describe('class timer minute adjustments', () => {
  it('adds a minute to a running timer by moving its end', () => {
    const timer = apply(
      start(),
      { action: 'adjust', deltaMs: CLASS_TIMER_ADJUST_MS },
      at(100_000)
    );
    expect(timer).toMatchObject({
      status: 'running',
      remainingMs: 260_000,
      durationMs: 360_000,
      endsAt: at(360_000),
      updatedAt: at(100_000),
    });
  });

  it('takes a minute from a running timer and keeps the length', () => {
    const timer = apply(
      start(),
      { action: 'adjust', deltaMs: -CLASS_TIMER_ADJUST_MS },
      at(100_000)
    );
    expect(timer).toMatchObject({
      status: 'running',
      remainingMs: 140_000,
      durationMs: 300_000,
      endsAt: at(240_000),
    });
  });

  it('ends the timer when the last minute is taken away', () => {
    const timer = apply(
      start(),
      { action: 'adjust', deltaMs: -CLASS_TIMER_ADJUST_MS },
      at(250_000)
    );
    expect(timer).toMatchObject({
      status: 'ended',
      remainingMs: 0,
      endsAt: undefined,
    });
  });

  it('adjusts a paused timer without starting it', () => {
    const paused = apply(start(), { action: 'pause' }, at(60_000));
    const timer = apply(
      paused,
      { action: 'adjust', deltaMs: CLASS_TIMER_ADJUST_MS },
      at(90_000)
    );
    expect(timer).toMatchObject({
      status: 'paused',
      remainingMs: 300_000,
      endsAt: undefined,
    });
  });

  it('caps the time left at the longest timer', () => {
    const long = start(CLASS_TIMER_MAX_MS);
    const timer = apply(long, {
      action: 'adjust',
      deltaMs: CLASS_TIMER_ADJUST_MS,
    });
    expect(timer).toBe(long);
  });

  it('accepts only a one-minute step and only from the host', () => {
    expect(
      applyClassTimerCommand(
        start(),
        { action: 'adjust', deltaMs: 5 * 60_000 },
        host,
        NOW
      )
    ).toEqual({ ok: false, error: 'invalid_duration' });
    expect(
      applyClassTimerCommand(
        start(),
        { action: 'adjust', deltaMs: CLASS_TIMER_ADJUST_MS },
        speaker,
        NOW
      )
    ).toEqual({ ok: false, error: 'permission_denied' });
  });

  it('leaves an ended timer alone', () => {
    const ended = presentClassTimer(start(60_000), at(61_000));
    expect(
      apply(
        ended,
        { action: 'adjust', deltaMs: CLASS_TIMER_ADJUST_MS },
        at(62_000)
      )
    ).toBe(ended);
  });

  it('keeps every client on one end time through pause and resume', () => {
    const paused = apply(start(), { action: 'pause' }, at(100_000));
    expect(paused).toMatchObject({ status: 'paused', remainingMs: 200_000 });
    const resumed = apply(paused, { action: 'resume' }, at(400_000));
    // The end is set by the room, so a client that joins later counts the same.
    expect(resumed).toMatchObject({
      status: 'running',
      endsAt: at(600_000),
      updatedAt: at(400_000),
    });
    expect(presentClassTimer(resumed, at(500_000))?.remainingMs).toBe(100_000);
    // A repeated resume changes nothing, so no client sees a second change.
    expect(apply(resumed, { action: 'resume' }, at(401_000))).toEqual(
      presentClassTimer(resumed, at(401_000))
    );
  });
});
