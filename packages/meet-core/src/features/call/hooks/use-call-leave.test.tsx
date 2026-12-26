// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ forget: vi.fn() }));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  forgetMeetCallGuest: f.forget,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../meeting-ai/failure-toast', () => ({
  showMeetingAiFailure: vi.fn(),
}));

import { toast } from '@tuturuuu/ui/sonner';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import { END_GUEST_SESSION_MS } from '../lib/guest-exit';
import { useCallLeave } from './use-call-leave';

type Options = Parameters<typeof useCallLeave>[0];

/** What happened, in order, and the meetings this browser is a guest in. */
let log: string[];
let sessions: Set<string>;

/** One tab of the browser, in one meeting. */
function openTab(options: Partial<Options> = {}) {
  const initialProps: Options = {
    state: { ...INITIAL_CALL_STATE, admission: 'admitted' },
    canManage: false,
    guestMeetingId: 'room',
    steps: () => ({
      endCapture: () => undefined,
      drainRoom: async () => void log.push('room drained'),
      drainSelf: async () => {
        log.push('self drained');
        return true;
      },
      disconnect: () => void log.push('disconnected'),
      onDisconnected: () => void log.push('left'),
      finish: async () => void log.push('notes finished'),
      stopRecording: async () => void log.push('recording stopped'),
    }),
    onStart: () => void log.push('started'),
    onGuestExit: (exit) => void log.push(`guest ${exit}`),
    t: (key) => key,
    ...options,
  };
  const view = renderHook((props: Options) => useCallLeave(props), {
    initialProps,
  });
  return {
    ...view,
    change: (state: Partial<Options['state']>) =>
      view.rerender({
        ...initialProps,
        state: { ...initialProps.state, ...state },
      }),
  };
}

beforeEach(() => {
  log = [];
  sessions = new Set(['room', 'other-room']);
  f.forget.mockReset();
  f.forget.mockImplementation(async (id: string) => {
    log.push('session ended');
    sessions.delete(id);
    return { ok: true };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('ends a guest session once, after every leave step', async () => {
  let finishNotes!: () => void;
  const { result } = openTab({
    steps: () => ({
      endCapture: () => undefined,
      drainRoom: async () => undefined,
      drainSelf: null,
      disconnect: () => void log.push('disconnected'),
      onDisconnected: () => undefined,
      finish: () =>
        new Promise<void>((resolve) => {
          finishNotes = () => {
            log.push('notes finished');
            resolve();
          };
        }),
      stopRecording: async () => undefined,
    }),
  });
  act(() => {
    result.current.leaveNow();
    result.current.leaveNow();
  });
  await waitFor(() => expect(log).toContain('disconnected'));
  // Finishing the notes still needs the session.
  expect(f.forget).not.toHaveBeenCalled();
  expect(result.current.saving).toBe(true);
  await act(async () => finishNotes());
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(log).toEqual([
    'started',
    'guest leaving',
    'disconnected',
    'notes finished',
    'guest over',
    'session ended',
  ]);
  expect(f.forget).toHaveBeenCalledOnce();
});

it('ends only the meeting that was left, not the one in a second tab', async () => {
  const first = openTab();
  const second = openTab({ guestMeetingId: 'other-room' });
  act(() => first.result.current.leaveNow());
  await waitFor(() => expect(sessions.has('room')).toBe(false));
  expect(sessions).toEqual(new Set(['other-room']));
  expect(second.result.current.saving).toBe(false);
  expect(second.result.current.leftRef.current).toBe(false);
});

it.each([
  ['the meeting ends', { ended: true }],
  [
    'the host removes the guest',
    { admission: 'denied' as const, admissionReason: 'removed' as const },
  ],
  ['the host refuses the guest', { admission: 'denied' as const }],
])('keeps the session when %s', async (_name, state) => {
  const tab = openTab();
  tab.change(state);
  await waitFor(() => expect(log).toContain('recording stopped'));
  await waitFor(() => expect(tab.result.current.saving).toBe(false));
  // Pressing Leave after that changes nothing either.
  act(() => tab.result.current.leaveNow());
  expect(f.forget).not.toHaveBeenCalled();
  expect(log.filter((entry) => entry.startsWith('guest'))).toEqual([]);
});

it.each([
  ['Leave', undefined],
  ['the end of the meeting', { ended: true }],
  ['a removal', { admission: 'denied' as const }],
])('ends capture at once on %s', (_name, state) => {
  const endCapture = vi.fn();
  const waiting = () => new Promise<never>(() => {});
  const tab = openTab({
    steps: () => ({
      disconnect: () => undefined,
      drainRoom: waiting,
      drainSelf: null,
      endCapture,
      finish: waiting,
      onDisconnected: () => undefined,
      stopRecording: waiting,
    }),
  });
  if (state) tab.change(state);
  else act(() => tab.result.current.leaveNow());
  expect(endCapture).toHaveBeenCalledOnce();
});

it('keeps the session through a reload and a lost connection', async () => {
  const tab = openTab();
  window.dispatchEvent(new Event('offline'));
  tab.change({ admission: 'connecting' });
  tab.change({ admission: 'admitted' });
  window.dispatchEvent(new Event('beforeunload'));
  window.dispatchEvent(new Event('pagehide'));
  tab.unmount();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(log).toEqual([]);
  expect(sessions.has('room')).toBe(true);
});

it('ends no session for someone with an account', async () => {
  const { result } = openTab({ guestMeetingId: undefined });
  act(() => result.current.leaveNow());
  await waitFor(() => expect(log).toContain('recording stopped'));
  await waitFor(() => expect(result.current.saving).toBe(false));
  act(() => result.current.leaveLobby());
  expect(f.forget).not.toHaveBeenCalled();
});

it('ends the session of a guest who leaves the lobby', async () => {
  const { result } = openTab();
  act(() => result.current.leaveLobby());
  expect(log).toEqual(['disconnected', 'session ended']);
  expect(sessions).toEqual(new Set(['other-room']));
});

it('lets the guest go on when ending the session fails', async () => {
  f.forget.mockRejectedValue(new Error('offline'));
  const { result } = openTab();
  act(() => result.current.leaveNow());
  await waitFor(() => expect(f.forget).toHaveBeenCalledOnce());
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(toast.error).not.toHaveBeenCalled();
});

it('holds Rejoin for a slow answer, but not for long', async () => {
  vi.useFakeTimers();
  f.forget.mockImplementation(
    (_id: string, options: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () =>
          reject(new Error('aborted'))
        );
      })
  );
  const { result } = openTab();
  await act(async () => {
    result.current.leaveNow();
    await vi.advanceTimersByTimeAsync(END_GUEST_SESSION_MS - 1);
  });
  expect(f.forget).toHaveBeenCalledOnce();
  expect(result.current.saving).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(result.current.saving).toBe(false);
});

const lobby = { shareNotes: false };
const open = { ...lobby, allowAnonymousGuests: true, skipLobby: true };
it.each([
  ['a guest with a waiting room', false, 'room', lobby, true],
  ['a guest without one', false, 'room', open, false],
  ['a member', false, undefined, lobby, false],
  ['the host', true, undefined, open, true],
])(
  'asks %s before leaving only when needed',
  (_name, canManage, guestMeetingId, settings, confirms) => {
    const { result } = openTab({
      canManage,
      guestMeetingId,
      state: { ...INITIAL_CALL_STATE, settings },
    });
    expect(result.current.confirmsLeave).toBe(confirms);
  }
);
