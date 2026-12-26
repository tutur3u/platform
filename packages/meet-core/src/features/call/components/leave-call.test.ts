import { expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../meeting-ai/failure-toast', () => ({
  showMeetingAiFailure: vi.fn(),
}));

import { toast } from '@tuturuuu/ui/sonner';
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
      endCapture: () => {},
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

it('ends capture at once, whatever the transcript is waiting for', () => {
  const log: string[] = [];
  const hangs = (name: string) => () => {
    log.push(name);
    return new Promise<never>(() => {});
  };
  void leaveCall(
    {
      drainRoom: hangs('room transcript'),
      drainSelf: hangs('own transcript'),
      endCapture: () => void log.push('capture ended'),
      finish: hangs('notes'),
      disconnect: () => void log.push('disconnected'),
      onDisconnected: () => {},
      stopRecording: hangs('recording'),
      guestMeetingId: undefined,
    },
    (key) => key
  );
  expect(log).toEqual([
    'recording',
    'room transcript',
    'own transcript',
    'capture ended',
  ]);
});

it('reports a recording that could not be saved once the notes are done', async () => {
  const log: string[] = [];
  await leaveCall(
    {
      drainRoom: async () => {},
      drainSelf: null,
      endCapture: () => {},
      finish: async () => void log.push('notes finished'),
      disconnect: () => void log.push('disconnected'),
      onDisconnected: () => {},
      stopRecording: () => Promise.reject(new Error('not saved')),
      guestMeetingId: undefined,
    },
    (key) => key
  );
  expect(log).toEqual(['notes finished', 'disconnected']);
  expect(toast.error).toHaveBeenCalledExactlyOnceWith('failed');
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
