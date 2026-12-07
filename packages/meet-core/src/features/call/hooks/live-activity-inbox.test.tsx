// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { toast } from '@tuturuuu/ui/sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  isLiveView,
  LIVE_CLOSE_RETURN_MS,
  useLiveCloseCountdown,
} from './live-activity-inbox';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), { dismiss: vi.fn() }),
}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(toast).mockReset();
  vi.mocked(toast.dismiss).mockReset();
});

const polls = { surface: 'tool', toolId: 'polls' } as const;

it('matches a Summon to a live activity only while the room lists it', () => {
  expect(isLiveView({ enabled: true, liveIds: ['tool:polls'] }, polls)).toBe(
    true
  );
  expect(isLiveView({ enabled: true, liveIds: [] }, polls)).toBe(false);
  expect(isLiveView({ enabled: false, liveIds: ['tool:polls'] }, polls)).toBe(
    false
  );
});

it('returns people to the call after the countdown', () => {
  const close = vi.fn();
  const { result } = renderHook(() => useLiveCloseCountdown());
  act(() => result.current.start(polls, 'closed', 'Return now', close));
  expect(close).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS - 1));
  expect(close).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(close).toHaveBeenCalledOnce();
});

it('returns at once with Return now, and only once', () => {
  const close = vi.fn();
  const { result } = renderHook(() => useLiveCloseCountdown());
  act(() => result.current.start(polls, 'closed', 'Return now', close));
  const options = vi.mocked(toast).mock.calls[0]?.[1] as {
    action: { label: string; onClick: () => void };
    duration: number;
  };
  expect(options.duration).toBe(LIVE_CLOSE_RETURN_MS);
  expect(options.action.label).toBe('Return now');
  act(() => options.action.onClick());
  expect(close).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS));
  expect(close).toHaveBeenCalledOnce();
});

it('closes nothing after the call is gone', () => {
  const close = vi.fn();
  const { result, unmount } = renderHook(() => useLiveCloseCountdown());
  act(() => result.current.start(polls, 'closed', 'Return now', close));
  unmount();
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS));
  expect(close).not.toHaveBeenCalled();
});

it('keeps a restarted activity open when its countdown ends', () => {
  const close = vi.fn();
  let live = false;
  const { result } = renderHook(() => useLiveCloseCountdown());
  act(() =>
    result.current.start(polls, 'closed', 'Return now', close, () => live)
  );
  live = true;
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS));
  expect(close).not.toHaveBeenCalled();
});

it('drops the wait for an activity that is live again', () => {
  const close = vi.fn();
  const { result } = renderHook(() => useLiveCloseCountdown());
  act(() => result.current.start(polls, 'closed', 'Return now', close));
  act(() => result.current.cancel(['tool:other']));
  act(() => result.current.cancel(['tool:polls']));
  expect(toast.dismiss).toHaveBeenCalledWith('meet-live-close:tool:polls');
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS));
  expect(close).not.toHaveBeenCalled();
});
