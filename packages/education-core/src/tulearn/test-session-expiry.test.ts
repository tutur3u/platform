import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isAttemptExpired } from './test-session';

const GRACE_MS = 60_000;
const start = '2026-03-10T12:00:00.000Z';
const startMs = Date.parse(start);

function expired(
  durationInMinutes: number | null | undefined,
  now: number,
  startedAt = start
) {
  return isAttemptExpired({ started_at: startedAt }, durationInMinutes, now);
}

describe('timed test attempt expiry', () => {
  it('stays open through the one-minute grace and closes on the next millisecond', () => {
    const deadline = startMs + 10 * 60_000 + GRACE_MS;

    expect(expired(10, deadline - 1)).toBe(false);
    expect(expired(10, deadline)).toBe(false);
    expect(expired(10, deadline + 1)).toBe(true);
  });

  it('does not expire an attempt that has no positive duration', () => {
    const farFuture = startMs + 365 * 24 * 60 * 60 * 1000;

    expect(expired(null, farFuture)).toBe(false);
    expect(expired(undefined, farFuture)).toBe(false);
    expect(expired(0, farFuture)).toBe(false);
    expect(expired(null, farFuture, 'not-a-timestamp')).toBe(false);
  });

  it('counts a fractional duration in real minutes, not rounded minutes', () => {
    const deadline = startMs + 30_000 + GRACE_MS;

    expect(expired(0.5, deadline)).toBe(false);
    expect(expired(0.5, deadline + 1)).toBe(true);
  });

  it('keeps a future start open and applies a negative duration from that start', () => {
    expect(expired(15, startMs - 1)).toBe(false);

    const negativeDeadline = startMs + -1 * 60_000 + GRACE_MS;
    expect(negativeDeadline).toBe(startMs);
    expect(expired(-1, startMs)).toBe(false);
    expect(expired(-1, startMs + 1)).toBe(true);
  });
});
