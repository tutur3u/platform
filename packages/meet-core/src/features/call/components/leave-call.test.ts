import { expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../meeting-ai/failure-toast', () => ({
  showMeetingAiFailure: vi.fn(),
}));

import {
  peekMiraJoinChoice,
  rememberMiraJoinChoice,
} from '../../live-assistant/mira-join-choice';
import { leaveCall, meetingListHref } from './leave-call';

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
  const tick = () =>
    rememberMiraJoinChoice('room', {
      ticked: true,
      textHash: '',
      locale: 'en',
      seenRevision: -1,
    });
  tick();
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
      guestMeetingId: 'room',
    },
    (key) => key
  );
  await vi.waitFor(() => expect(drainSelf).toHaveBeenCalledWith(3000));
  expect(drainRoom).toHaveBeenCalledWith(3000);
  expect(disconnect).not.toHaveBeenCalled();
  // A guest's tick ends at once, and again if one was saved while draining.
  expect(peekMiraJoinChoice('room')).toBeNull();
  tick();
  completeSelf(false);
  await vi.waitFor(() => expect(disconnect).toHaveBeenCalledOnce());
  expect(finish).toHaveBeenCalledWith(true);
  expect(onDisconnected).toHaveBeenCalledOnce();
  expect(peekMiraJoinChoice('room')).toBeNull();
  completeNotes();
  await leaving;
});

it.each([
  ['/ws/meetings/meeting-id?view=details', '/ws/meetings'],
  ['/vi/ws/meetings/meeting-id', '/vi/ws/meetings'],
  // An instant meeting leaves to the Meetings list it started from.
  ['/ws/meetings', '/ws/meetings'],
  ['/vi/ws/meetings', '/vi/ws/meetings'],
  ['/', '/'],
  ['/ws/plans', '/'],
  ['//evil.example/meetings', '/'],
])('sends a leave from %s to %s', (leaveHref, list) => {
  expect(meetingListHref(leaveHref)).toBe(list);
});
