import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveActivitiesView } from '../activities-store';
import { closeAnswersAndConfirm } from './close-answers';

type Assessment = { attemptId: string | null; status: string };

function fakeRoom(accepts = true) {
  let assessment: Assessment = { attemptId: 'attempt-1', status: 'open' };
  let error: string | null = null;
  const listeners = new Set<() => void>();
  const room = {
    send: vi.fn(() => accepts),
    read: () =>
      ({ snapshot: { assessment }, error }) as unknown as LiveActivitiesView,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const publish = (next: { assessment?: Assessment; error?: string }) => {
    if (next.assessment) assessment = next.assessment;
    if (next.error) error = next.error;
    for (const listener of listeners) listener();
  };
  return { room, publish, listeners };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('closeAnswersAndConfirm', () => {
  it('settles once the room reports answers closed', async () => {
    const { room, publish, listeners } = fakeRoom();
    let settled = false;
    const done = closeAnswersAndConfirm(room, 'attempt-1').then(() => {
      settled = true;
    });
    expect(room.send).toHaveBeenCalledWith({
      kind: 'assessment.status',
      status: 'closed',
      attemptId: 'attempt-1',
      from: 'open',
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    publish({ assessment: { attemptId: 'attempt-1', status: 'closed' } });
    await done;
    expect(listeners.size).toBe(0);
  });

  it('keeps the activity open when a co-host starts another attempt', async () => {
    const { room, publish, listeners } = fakeRoom();
    const done = closeAnswersAndConfirm(room, 'attempt-1');
    publish({ assessment: { attemptId: 'attempt-2', status: 'open' } });
    await expect(done).rejects.toThrow('Another attempt');
    expect(listeners.size).toBe(0);
  });

  it('keeps the activity open when the room empties as it disconnects', async () => {
    const { room, publish } = fakeRoom();
    const done = closeAnswersAndConfirm(room, 'attempt-1');
    publish({ assessment: { attemptId: null, status: 'draft' } });
    await expect(done).rejects.toThrow();
  });

  it('rejects when the room refuses the command', async () => {
    const { room, publish, listeners } = fakeRoom();
    const done = closeAnswersAndConfirm(room, 'attempt-1');
    publish({ error: 'forbidden' });
    await expect(done).rejects.toThrow('forbidden');
    expect(listeners.size).toBe(0);
  });

  it('rejects at once when the socket does not take the command', async () => {
    const { room, listeners } = fakeRoom(false);
    await expect(closeAnswersAndConfirm(room, 'attempt-1')).rejects.toThrow();
    expect(listeners.size).toBe(0);
  });

  it('rejects when the room never confirms', async () => {
    vi.useFakeTimers();
    const { room, listeners } = fakeRoom();
    const done = closeAnswersAndConfirm(room, 'attempt-1', 1_000);
    const outcome = expect(done).rejects.toThrow('did not confirm');
    await vi.advanceTimersByTimeAsync(1_000);
    await outcome;
    expect(listeners.size).toBe(0);
  });
});
