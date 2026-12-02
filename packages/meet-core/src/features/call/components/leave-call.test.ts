import { expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../meeting-ai/failure-toast', () => ({
  showMeetingAiFailure: vi.fn(),
}));

import { leaveCall } from './leave-call';

it('waits for both transcript drains and disconnects before notes finish', async () => {
  let completeSelf!: (complete: boolean) => void;
  const drainSelf = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        completeSelf = resolve;
      })
  );
  let completeNotes!: () => void;
  const drainRoom = vi.fn(async () => {});
  const disconnect = vi.fn();
  const onDisconnected = vi.fn();
  const finish = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        completeNotes = resolve;
      })
  );
  const leaving = leaveCall(
    {
      drainRoom,
      drainSelf,
      finish,
      disconnect,
      onDisconnected,
      stopRecording: async () => {},
    },
    (key) => key
  );
  await vi.waitFor(() => expect(drainSelf).toHaveBeenCalledWith(3000));
  expect(drainRoom).toHaveBeenCalledWith(3000);
  expect(disconnect).not.toHaveBeenCalled();
  completeSelf(false);
  await vi.waitFor(() => expect(disconnect).toHaveBeenCalledOnce());
  expect(finish).toHaveBeenCalledWith(true);
  expect(onDisconnected).toHaveBeenCalledOnce();
  completeNotes();
  await leaving;
});
