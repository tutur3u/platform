import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAME_UPDATE_DEBOUNCE_MS } from '../constants';
import { useTaskNameUpdates } from './use-task-name-updates';

/** A server that applies renames in order and acknowledges each on demand. */
function serialServer() {
  const stored: string[] = [];
  const held: { name: string; resolve: () => void }[] = [];
  let chain = Promise.resolve();
  const save = vi.fn((name: string) => {
    const run = chain.then(
      () =>
        new Promise<boolean>((resolve) => {
          held.push({
            name,
            resolve: () => {
              stored.push(name);
              resolve(true);
            },
          });
        })
    );
    chain = run.then(() => undefined);
    return run;
  });
  return {
    save,
    stored,
    async ackNext() {
      await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
      held.shift()?.resolve();
      await Promise.resolve();
    },
  };
}

function setup(shell: boolean, save: (name: string) => Promise<boolean>) {
  const pendingNameRef = { current: null as string | null };
  const nameUpdateTimerRef = {
    current: null as ReturnType<typeof setTimeout> | null,
  };
  const { result } = renderHook(() =>
    useTaskNameUpdates({
      shell,
      saveNameToDatabase: save,
      nameUpdateTimerRef,
      pendingNameRef,
    })
  );
  return { result, pendingNameRef };
}

describe('useTaskNameUpdates', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a newer title when an older acknowledgment of the same text lands', async () => {
    const server = serialServer();
    const { result, pendingNameRef } = setup(true, server.save);

    act(() => result.current.updateName('B'));
    act(() => vi.advanceTimersByTime(NAME_UPDATE_DEBOUNCE_MS));
    act(() => result.current.updateName('C'));
    act(() => vi.advanceTimersByTime(NAME_UPDATE_DEBOUNCE_MS));
    act(() => result.current.updateName('B'));

    await act(() => server.ackNext());
    expect(pendingNameRef.current).toBe('B');

    let flushed: Promise<boolean> | undefined;
    act(() => {
      flushed = result.current.flushNameUpdate();
    });
    await act(() => server.ackNext());
    await act(() => server.ackNext());
    await expect(flushed).resolves.toBe(true);

    expect(server.stored).toEqual(['B', 'C', 'B']);
    expect(pendingNameRef.current).toBeNull();
  });

  it('keeps edit B when edit A is acknowledged after B was typed', async () => {
    const server = serialServer();
    const { result, pendingNameRef } = setup(true, server.save);

    act(() => result.current.updateName('A'));
    act(() => vi.advanceTimersByTime(NAME_UPDATE_DEBOUNCE_MS));
    act(() => result.current.updateName('B'));
    await act(() => server.ackNext());
    expect(pendingNameRef.current).toBe('B');

    let flushed: Promise<boolean> | undefined;
    act(() => {
      flushed = result.current.flushNameUpdate();
    });
    await act(() => server.ackNext());
    await expect(flushed).resolves.toBe(true);
    expect(server.stored).toEqual(['A', 'B']);
  });

  it('waits for a rename still in flight when nothing is pending', async () => {
    const server = serialServer();
    const { result } = setup(true, server.save);

    act(() => result.current.updateName('C'));
    act(() => vi.advanceTimersByTime(NAME_UPDATE_DEBOUNCE_MS));

    let settled = false;
    act(() => {
      void result.current.flushNameUpdate().then(() => {
        settled = true;
      });
    });
    await act(() => Promise.resolve());
    expect(settled).toBe(false);

    await act(() => server.ackNext());
    await vi.waitFor(() => expect(settled).toBe(true));
    expect(server.stored).toEqual(['C']);
  });

  it('awaits an in-flight rename of the pending title without sending it twice', async () => {
    const server = serialServer();
    const { result, pendingNameRef } = setup(true, server.save);

    act(() => result.current.updateName('C'));
    act(() => vi.advanceTimersByTime(NAME_UPDATE_DEBOUNCE_MS));
    expect(pendingNameRef.current).toBe('C');

    let flushed: Promise<boolean> | undefined;
    act(() => {
      flushed = result.current.flushNameUpdate();
    });
    await act(() => server.ackNext());
    await expect(flushed).resolves.toBe(true);
    expect(server.save).toHaveBeenCalledTimes(1);
    expect(pendingNameRef.current).toBeNull();
  });

  it('sends a failed debounced rename again on the next flush', async () => {
    let firstWrite: Promise<boolean> | undefined;
    const save = vi.fn((_name: string) => {
      if (firstWrite) return Promise.resolve(true);
      firstWrite = Promise.resolve(false);
      return firstWrite;
    });
    const { result, pendingNameRef } = setup(true, save);

    act(() => result.current.updateName('B'));
    act(() => vi.advanceTimersByTime(NAME_UPDATE_DEBOUNCE_MS));
    await act(async () => {
      await firstWrite;
    });
    expect(pendingNameRef.current).toBe('B');

    await expect(result.current.flushNameUpdate()).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(pendingNameRef.current).toBeNull();
  });

  it('keeps the pending title when its rename fails', async () => {
    const save = vi.fn(async () => false);
    const { result, pendingNameRef } = setup(true, save);

    act(() => result.current.updateName('B'));
    await expect(result.current.flushNameUpdate()).resolves.toBe(false);
    expect(pendingNameRef.current).toBe('B');
  });

  it('clears the pending title once sent with the navigation shell off', async () => {
    const save = vi.fn(async () => false);
    const { result, pendingNameRef } = setup(false, save);

    act(() => result.current.updateName('B'));
    await expect(result.current.flushNameUpdate()).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith('B');
    expect(pendingNameRef.current).toBeNull();
  });
});
