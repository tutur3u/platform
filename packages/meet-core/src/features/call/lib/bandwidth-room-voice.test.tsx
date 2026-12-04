// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { expect, it, vi } from 'vitest';
import { useAdaptiveSenderBandwidth } from './bandwidth';
import { type CallState, INITIAL_CALL_STATE } from './call-state';

function sender(kind: 'audio' | 'video') {
  let parameters = { encodings: [{}] } as RTCRtpSendParameters;
  return {
    track: { kind },
    getParameters: () => structuredClone(parameters),
    setParameters: async (next: RTCRtpSendParameters) => {
      parameters = next;
    },
  } as unknown as RTCRtpSender;
}

it('keeps only the microphone encoding active while Mira is the sole listener', async () => {
  vi.useFakeTimers();
  const mic = sender('audio');
  const screenAudio = sender('audio');
  const camera = sender('video');
  const senders = new Map([
    ['host-audio', mic],
    ['host-screen_audio', screenAudio],
    ['host-video', camera],
  ]);
  const encodings = () =>
    [...senders.values()].map((s) => s.getParameters().encodings[0]?.active);
  const host = { userId: 'host' } as MeetRealtimePresence;
  const state: { current: CallState } = {
    current: { ...INITIAL_CALL_STATE, participants: { host } },
  };
  const peer = {
    connectionState: 'connected',
    signalingState: 'stable',
    getStats: async () => new Map(),
  } as unknown as RTCPeerConnection;
  const hook = renderHook(() =>
    useAdaptiveSenderBandwidth({
      state,
      peer: { current: peer },
      senders: { current: senders },
      stage: { current: null },
    })
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(encodings()).toEqual([false, false, false]);
    state.current.miraVoice = {
      id: 'mira',
      expiresAt: Date.now() + 60_000,
      mode: 'addressed',
      muted: false,
      speaking: false,
    };
    await vi.advanceTimersByTimeAsync(3_000);
    expect(encodings()).toEqual([true, false, false]);
    state.current.miraVoice = null;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(encodings()).toEqual([false, false, false]);
    state.current.participants.peer = { ...host, userId: 'peer' };
    await vi.advanceTimersByTimeAsync(3_000);
    expect(encodings()).toEqual([true, true, true]);
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
});
