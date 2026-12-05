// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  toast: vi.fn(),
  reload: vi.fn(),
  t: (key: string) => `meet.call.${key}`,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({ toast: f.toast }));
vi.mock('next-intl', () => ({ useTranslations: () => f.t }));

import { useStaleChunkNotice } from './use-stale-chunk-notice';

const originalLocation = window.location;

beforeEach(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, reload: f.reload },
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
  vi.clearAllMocks();
});

function preloadError(message: string) {
  const event = Object.assign(
    new Event('vite:preloadError', { cancelable: true }),
    { payload: new Error(message) }
  );
  window.dispatchEvent(event);
  return event;
}

type ToastOptions = {
  id: string;
  duration: number;
  action: { label: string; onClick: () => void };
};

describe('useStaleChunkNotice', () => {
  it('leaves the prejoin screen alone when a deploy removes a chunk', () => {
    renderHook(() => useStaleChunkNotice(false));

    const css = preloadError('Unable to preload CSS for /assets/prejoin.css');
    const module = preloadError('Failed to fetch dynamically imported module');

    expect(css.defaultPrevented).toBe(false);
    expect(module.defaultPrevented).toBe(false);
    expect(f.toast).not.toHaveBeenCalled();
    expect(f.reload).not.toHaveBeenCalled();
  });

  it('keeps a live call loaded and offers the reload as a choice', () => {
    renderHook(() => useStaleChunkNotice(true));

    const css = preloadError('Unable to preload CSS for /assets/room.css');
    preloadError('Unable to preload CSS for /assets/panel.css');

    expect(css.defaultPrevented).toBe(true);
    expect(f.reload).not.toHaveBeenCalled();
    expect(f.toast).toHaveBeenCalledTimes(1);
    const [message, options] = f.toast.mock.calls[0] as [string, ToastOptions];
    expect(message).toBe('meet.call.update_available');
    expect(options).toMatchObject({
      id: 'meet-update-available',
      duration: Number.POSITIVE_INFINITY,
      action: { label: 'meet.call.update_reload' },
    });

    options.action.onClick();
    expect(f.reload).toHaveBeenCalledTimes(1);
  });

  it('stops intercepting once the participant leaves the call', () => {
    const { rerender } = renderHook(
      ({ inCall }) => useStaleChunkNotice(inCall),
      { initialProps: { inCall: true } }
    );
    rerender({ inCall: false });

    const css = preloadError('Unable to preload CSS for /assets/room.css');

    expect(css.defaultPrevented).toBe(false);
    expect(f.toast).not.toHaveBeenCalled();
  });

  it('starts intercepting when a prejoin participant joins', () => {
    const { rerender } = renderHook(
      ({ inCall }) => useStaleChunkNotice(inCall),
      { initialProps: { inCall: false } }
    );
    preloadError('Unable to preload CSS for /assets/prejoin.css');
    expect(f.toast).not.toHaveBeenCalled();

    rerender({ inCall: true });
    const css = preloadError('Unable to preload CSS for /assets/room.css');

    expect(css.defaultPrevented).toBe(true);
    expect(f.toast).toHaveBeenCalledTimes(1);
    expect(f.reload).not.toHaveBeenCalled();
  });
});
