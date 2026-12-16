// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { MeetRealtimeRoomTrack } from '@tuturuuu/realtime/meet';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CallState } from './call-state';
import { createMediaPolicy, type MediaPolicy } from './media-policy';
import { useWindowedSubscriber } from './negotiation';
import type { RemoteTrackOwner } from './remote-playback';
import type { StageVideoWindow } from './room-actions';
import type { MeetSignaling } from './signaling';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const speakerAudio: MeetRealtimeRoomTrack = {
  sessionId: 'pub-b',
  trackName: 'b-audio',
  userId: 'b',
};

function setup(policy?: MediaPolicy) {
  const pc = {
    remoteDescription: null,
    getTransceivers: () => [],
  } as unknown as RTCPeerConnection;
  const request = vi.fn(async (_message: { type: string }) => ({}));
  const state = {
    admission: 'admitted',
    selfUserId: 'a',
    participants: { a: {}, b: {} },
    remoteTracks: {} as Record<string, MeetRealtimeRoomTrack>,
  } as unknown as CallState;
  const refs = {
    activeRef: { current: true },
    stateRef: { current: state },
    stageWindow: { current: null as StageVideoWindow | null },
    subscribeSessionRef: { current: 'receiver' as string | null },
    subscribePcRef: { current: pc as RTCPeerConnection | null },
    subscribedRef: { current: new Set<string>() },
    trackOwnersRef: { current: new Map<string, RemoteTrackOwner>() },
    pendingSubscriptionsRef: { current: new Set<string>() },
    subscribeQueue: { current: Promise.resolve() },
    signalingRef: {
      current: { request } as unknown as MeetSignaling | null,
    },
    // The room passes stable callbacks, so rerenders alone never re-run the pull.
    ensureSubscribeSession: async () => ({ pc, sessionId: 'receiver' }),
    resetSubscriber: vi.fn(),
    setRemoteMedia: vi.fn(),
  };
  const hook = renderHook(
    ({ remoteTracks }) =>
      useWindowedSubscriber({
        ...refs,
        admission: 'admitted',
        policy,
        remoteTracks,
      }),
    { initialProps: { remoteTracks: state.remoteTracks } }
  );
  const subscribes = () =>
    request.mock.calls.filter(
      ([message]) => message.type === 'sfu.tracks.subscribe'
    );
  return { hook, refs, subscribes };
}

it('subscribes to a newly published speaker as soon as the room announces it', async () => {
  const { hook, refs, subscribes } = setup();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(subscribes()).toHaveLength(0);

  // A hidden tab may run timers once a minute, so the announcement itself
  // has to start the pull rather than the periodic retry.
  const remoteTracks = { 'pub-b:b-audio': speakerAudio };
  refs.stateRef.current = { ...refs.stateRef.current, remoteTracks };
  hook.rerender({ remoteTracks });
  await act(() => vi.advanceTimersByTimeAsync(0));

  expect(subscribes()).toHaveLength(1);
  expect(subscribes()[0]?.[0]).toMatchObject({
    type: 'sfu.tracks.subscribe',
    sessionId: 'receiver',
    tracks: [
      expect.objectContaining({ sessionId: 'pub-b', trackName: 'b-audio' }),
    ],
  });
});

it('keeps the failure backoff when announcements arrive during failing pulls', async () => {
  const { hook, refs, subscribes } = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const request = refs.signalingRef.current?.request as unknown as ReturnType<
    typeof vi.fn
  >;
  request.mockRejectedValue(new Error('sfu down'));
  const remoteTracks = { 'pub-b:b-audio': speakerAudio };
  refs.stateRef.current = { ...refs.stateRef.current, remoteTracks };
  hook.rerender({ remoteTracks });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(subscribes()).toHaveLength(1);

  // Echoes of the room's track list inside the backoff send nothing new.
  for (const echo of [1, 2, 3]) {
    const next = { ...remoteTracks };
    refs.stateRef.current = { ...refs.stateRef.current, remoteTracks: next };
    hook.rerender({ remoteTracks: next });
    await act(() => vi.advanceTimersByTimeAsync(echo));
  }
  expect(subscribes()).toHaveLength(1);
});

it('pulls an announced speaker at once after failing pulls recover', async () => {
  const policy = createMediaPolicy(null);
  const { hook, refs, subscribes } = setup(policy);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const request = refs.signalingRef.current?.request as unknown as ReturnType<
    typeof vi.fn
  >;
  request.mockRejectedValueOnce(new Error('sfu down'));
  request.mockRejectedValueOnce(new Error('sfu down'));
  const first = { 'pub-b:b-audio': speakerAudio };
  refs.stateRef.current = { ...refs.stateRef.current, remoteTracks: first };
  hook.rerender({ remoteTracks: first });
  await act(() => vi.advanceTimersByTimeAsync(0));
  // A visibility change pulls at once: it fails, then the next one succeeds
  // well inside the backoff window.
  await act(async () => {
    policy.setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    policy.setVisibility('visible');
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(subscribes()).toHaveLength(3);

  const next = {
    ...first,
    'pub-c:c-audio': { sessionId: 'pub-c', trackName: 'c-audio', userId: 'c' },
  };
  refs.stateRef.current = {
    ...refs.stateRef.current,
    participants: { ...refs.stateRef.current.participants, c: {} },
    remoteTracks: next,
  } as typeof refs.stateRef.current;
  hook.rerender({ remoteTracks: next });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(subscribes()).toHaveLength(4);
});
