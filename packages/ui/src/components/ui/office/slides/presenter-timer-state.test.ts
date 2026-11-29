// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatSlidesTimer,
  initialSlidesTimerState,
  slidesTimerElapsedMs,
  slidesTimerReducer,
} from './presenter-timer-state';
import { useSlidesPresenterTimer } from './use-slides-presenter-timer';

describe('presenter timer state machine', () => {
  it('enforces valid idle, running, paused, and reset transitions', () => {
    const idle = initialSlidesTimerState;
    expect(slidesTimerElapsedMs(idle, 10_000)).toBe(0);
    expect(slidesTimerReducer(idle, { type: 'pause', at: 1000 })).toBe(idle);
    expect(slidesTimerReducer(idle, { type: 'resume', at: 1000 })).toBe(idle);

    const running = slidesTimerReducer(idle, { type: 'start', at: 1000 });
    expect(running).toEqual({
      kind: 'running',
      startedAt: 1000,
      accumulatedMs: 0,
    });
    expect(slidesTimerElapsedMs(running, 3500)).toBe(2500);
    // Clock skew before startedAt clamps elapsed time rather than going negative.
    expect(slidesTimerElapsedMs(running, 500)).toBe(0);
    expect(slidesTimerReducer(running, { type: 'start', at: 4000 })).toBe(
      running
    );
    expect(slidesTimerReducer(running, { type: 'resume', at: 4000 })).toBe(
      running
    );

    const paused = slidesTimerReducer(running, { type: 'pause', at: 6000 });
    expect(paused).toEqual({ kind: 'paused', accumulatedMs: 5000 });
    expect(slidesTimerElapsedMs(paused, 99_000)).toBe(5000);
    expect(slidesTimerReducer(paused, { type: 'start', at: 7000 })).toBe(
      paused
    );
    expect(slidesTimerReducer(paused, { type: 'pause', at: 7000 })).toBe(
      paused
    );

    const resumed = slidesTimerReducer(paused, { type: 'resume', at: 10_000 });
    expect(resumed).toEqual({
      kind: 'running',
      startedAt: 10_000,
      accumulatedMs: 5000,
    });
    expect(slidesTimerElapsedMs(resumed, 14_250)).toBe(9250);

    expect(slidesTimerReducer(resumed, { type: 'reset' })).toBe(
      initialSlidesTimerState
    );
    expect(slidesTimerReducer(paused, { type: 'reset' })).toBe(
      initialSlidesTimerState
    );
  });

  it('formats elapsed durations into m:ss and h:mm:ss', () => {
    expect(formatSlidesTimer(-5000)).toBe('0:00');
    expect(formatSlidesTimer(0)).toBe('0:00');
    expect(formatSlidesTimer(999)).toBe('0:00');
    expect(formatSlidesTimer(59_999)).toBe('0:59');
    expect(formatSlidesTimer(60_000)).toBe('1:00');
    expect(formatSlidesTimer(605_000)).toBe('10:05');
    expect(formatSlidesTimer(3_599_999)).toBe('59:59');
    expect(formatSlidesTimer(3_600_000)).toBe('1:00:00');
    expect(formatSlidesTimer(3_665_000)).toBe('1:01:05');
    expect(formatSlidesTimer(36_000_000)).toBe('10:00:00');
  });
});

describe('useSlidesPresenterTimer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ticks while running, freezes when paused, accumulates on resume, and resets to zero', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T00:00:00.000Z'));

    const { result } = renderHook(() => useSlidesPresenterTimer());
    expect(result.current.state).toEqual({ kind: 'idle' });
    expect(result.current.elapsedMs).toBe(0);

    act(() => result.current.start());
    expect(result.current.state.kind).toBe('running');

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(result.current.elapsedMs).toBe(2500);

    act(() => result.current.pause());
    expect(result.current.state).toEqual({
      kind: 'paused',
      accumulatedMs: 2500,
    });

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.elapsedMs).toBe(2500);

    act(() => result.current.resume());
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(result.current.elapsedMs).toBe(4000);

    act(() => result.current.reset());
    expect(result.current.state).toEqual({ kind: 'idle' });
    expect(result.current.elapsedMs).toBe(0);
  });
});
