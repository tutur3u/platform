import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLOSE_SAVE_ROUNDS,
  CLOSE_SAVE_TIMEOUT_MS,
  settleWithin,
  useTaskDialogClose,
} from './use-task-dialog-close';

afterEach(() => vi.useRealTimers());

function renderClose(
  overrides: Partial<Parameters<typeof useTaskDialogClose>[0]> = {}
) {
  const props = {
    shell: true,
    taskId: 'task-1',
    isCreateMode: false,
    collaborationMode: false,
    synced: true,
    connected: true,
    draftStorageKey: 'tu-do:task-draft:test-board',
    onClose: vi.fn(),
    flushNameUpdate: vi.fn(async () => true),
    persistTaskDescription: vi.fn(async () => true),
    onCloseBlocked: vi.fn(),
    setShowSyncWarning: vi.fn(),
    ...overrides,
  };
  return { props, hook: renderHook(() => useTaskDialogClose(props)) };
}

describe('settleWithin', () => {
  it('resolves the value when the promise settles in time', async () => {
    await expect(settleWithin(Promise.resolve('saved'), 50)).resolves.toBe(
      'saved'
    );
  });

  it('resolves timeout when the promise never settles', async () => {
    vi.useFakeTimers();
    const outcome = settleWithin(new Promise(() => {}), 50);
    await vi.advanceTimersByTimeAsync(50);
    await expect(outcome).resolves.toBe('timeout');
  });
});

describe('useTaskDialogClose', () => {
  it('closes once every save succeeds', async () => {
    const { props, hook } = renderClose();
    await act(async () => {
      expect(await hook.result.current.handleClose()).toBe(true);
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open when the rename fails to save', async () => {
    const { props, hook } = renderClose({
      flushNameUpdate: vi.fn(async () => false),
    });
    await act(async () => {
      expect(await hook.result.current.handleClose()).toBe(false);
    });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.persistTaskDescription).not.toHaveBeenCalled();
  });

  it('gives a never-settling save back behind the close warning, and can retry', async () => {
    vi.useFakeTimers();
    let settle!: (saved: boolean) => void;
    const persistTaskDescription = vi
      .fn<() => Promise<boolean>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settle = resolve;
          })
      )
      .mockResolvedValue(true);
    const { props, hook } = renderClose({ persistTaskDescription });

    let first!: Promise<boolean>;
    act(() => {
      first = hook.result.current.handleClose();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLOSE_SAVE_TIMEOUT_MS);
    });
    await expect(first).resolves.toBe(false);
    expect(props.onCloseBlocked).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();

    // A late completion of the abandoned save never closes the dialog.
    await act(async () => settle(true));
    expect(props.onClose).not.toHaveBeenCalled();

    // The close lock was released, so a retry runs and closes.
    await act(async () => {
      expect(await hook.result.current.handleClose()).toBe(true);
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('saves edits made while the close was saving before it closes', async () => {
    const hasUnsavedEdits = vi
      .fn<() => boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValue(false);
    const { props, hook } = renderClose({ hasUnsavedEdits });
    await act(async () => {
      expect(await hook.result.current.handleClose()).toBe(true);
    });
    expect(props.flushNameUpdate).toHaveBeenCalledTimes(2);
    expect(props.persistTaskDescription).toHaveBeenCalledTimes(2);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('gives the edit back when edits keep arriving during every save', async () => {
    const { props, hook } = renderClose({ hasUnsavedEdits: () => true });
    await act(async () => {
      expect(await hook.result.current.handleClose()).toBe(false);
    });
    expect(props.flushNameUpdate).toHaveBeenCalledTimes(CLOSE_SAVE_ROUNDS);
    expect(props.onCloseBlocked).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
