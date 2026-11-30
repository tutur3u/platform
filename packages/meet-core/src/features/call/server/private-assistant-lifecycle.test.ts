import { expect, it, vi } from 'vitest';
import { watchPrivateAssistantLifecycle } from './private-assistant-lifecycle';

it('aborts the provider when the room is no longer active', async () => {
  vi.useFakeTimers();
  const reason = new Error('meeting ended');
  const watch = watchPrivateAssistantLifecycle(
    new AbortController().signal,
    vi.fn().mockRejectedValue(reason)
  );
  try {
    await vi.advanceTimersByTimeAsync(5000);
    expect(watch.signal.aborted).toBe(true);
    expect(watch.signal.reason).toBe(reason);
  } finally {
    watch.dispose();
    vi.useRealTimers();
  }
});
