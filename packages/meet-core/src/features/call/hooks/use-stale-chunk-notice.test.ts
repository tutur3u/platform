import { describe, expect, it, vi } from 'vitest';
import { installStaleChunkNotice } from './use-stale-chunk-notice';

function preloadError(message: string) {
  return Object.assign(new Event('vite:preloadError', { cancelable: true }), {
    payload: new Error(message),
  });
}

describe('installStaleChunkNotice', () => {
  it('cancels only CSS preloads, lets module imports reject, and notifies once', () => {
    const target = new EventTarget();
    const notify = vi.fn();
    installStaleChunkNotice(target, notify);

    const first = preloadError('Unable to preload CSS for /assets/room.css');
    const second = preloadError('Failed to fetch dynamically imported module');
    target.dispatchEvent(first);
    target.dispatchEvent(second);

    expect(first.defaultPrevented).toBe(true);
    expect(second.defaultPrevented).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('leaves preload errors alone after the call ends', () => {
    const target = new EventTarget();
    const notify = vi.fn();
    const uninstall = installStaleChunkNotice(target, notify);
    uninstall();

    const event = preloadError('Unable to preload CSS for /assets/room.css');
    target.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });
});
