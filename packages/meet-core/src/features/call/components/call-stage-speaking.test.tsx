// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { CallStage } from './call-stage';

vi.mock('./media-receiving-status', () => ({
  useStreamReadiness: () => ({}),
  MediaReceivingStatus: () => null,
}));
vi.mock('../lib/media-playback', () => ({
  attachMediaPlayback: () => undefined,
}));
vi.mock('../lib/video-presentation', () => ({
  observeVideoPresentation: () => undefined,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function audioFixture() {
  const microphone = () => ({
    kind: 'audio',
    enabled: true,
    muted: false,
    readyState: 'live',
    level: 0,
  });
  type Track = ReturnType<typeof microphone>;
  class Stream {
    constructor(private readonly tracks: Track[]) {}
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks;
    }
    getVideoTracks() {
      return [];
    }
  }
  class Analyser {
    fftSize = 0;
    track?: Track;
    getFloatTimeDomainData(samples: Float32Array) {
      samples.fill(this.track?.level ?? 0);
    }
    disconnect() {}
  }
  const close = vi.fn().mockResolvedValue(undefined);
  const activated = { value: false };
  const create = vi.fn();
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      constructor() {
        create();
      }
      async resume() {
        if (activated.value) this.state = 'running';
      }
      createAnalyser() {
        return new Analyser();
      }
      createMediaStreamSource(stream: Stream) {
        return {
          connect(analyser: Analyser) {
            [analyser.track] = stream.getAudioTracks();
          },
          disconnect() {},
        };
      }
      close = close;
    }
  );
  return { microphone, Stream, close, create, activated };
}

it('highlights camera tiles from their microphones and clears the ring on silence or mute', () => {
  vi.useFakeTimers();
  const { microphone, Stream, close, create, activated } = audioFixture();
  const localMic = microphone();
  const remoteMic = microphone();
  const screenAudio = microphone();
  const participant = (userId: string, screenEnabled = false) =>
    ({
      userId,
      displayName: userId,
      media: { audioEnabled: true, videoEnabled: false, screenEnabled },
    }) as MeetRealtimePresence;
  const localStream = new Stream([localMic]);
  const room = {
    state: {
      ...INITIAL_CALL_STATE,
      participants: {
        self: participant('self'),
        peer: participant('peer', true),
      },
      selfUserId: 'self',
      stage: { ...INITIAL_CALL_STATE.stage, raisedHandUserIds: ['peer'] },
    },
    localStream,
    remoteMedia: { peer: { audio: remoteMic, screen_audio: screenAudio } },
  } as unknown as MeetRoomController;
  const { unmount } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallStage
        room={room}
        layout="grid"
        focus={null}
        onFocus={vi.fn()}
        onChat={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  const isSpeaking = (id: string, kind = 'camera') =>
    screen
      .getByTestId(`participant-${id}-${kind}`)
      .classList.contains('ring-dynamic-green');
  const sample = (ms = 100) => act(() => vi.advanceTimersByTime(ms));

  const peerTile = screen.getByTestId('participant-peer-camera');
  expect(peerTile.classList.contains('ring-dynamic-orange')).toBe(true);
  expect(isSpeaking('self')).toBe(false);
  expect(isSpeaking('peer')).toBe(false);
  localMic.level = 0.06;
  remoteMic.level = 0.06;
  screenAudio.level = 0.1;
  sample();
  expect(isSpeaking('peer')).toBe(false);

  activated.value = true;
  fireEvent.click(document.body);
  sample();
  expect(isSpeaking('self')).toBe(true);
  expect(isSpeaking('peer')).toBe(true);
  expect(peerTile.classList.contains('ring-dynamic-orange')).toBe(false);
  expect(screen.getByText(messages.meet.call.hand_raised)).toBeDefined();
  expect(isSpeaking('peer', 'screen')).toBe(false);

  localMic.enabled = false;
  remoteMic.level = 0;
  sample();
  expect(isSpeaking('self')).toBe(false);
  expect(isSpeaking('peer')).toBe(true);
  sample(600);
  expect(isSpeaking('peer')).toBe(false);
  expect(peerTile.classList.contains('ring-dynamic-orange')).toBe(true);
  expect(isSpeaking('peer', 'screen')).toBe(false);

  unmount();
  expect(create).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});
