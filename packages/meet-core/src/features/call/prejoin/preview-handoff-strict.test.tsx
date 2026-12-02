// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { StrictMode, useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/internal-api', () => ({ updateMeetCallTitle: vi.fn() }));

import { OptimisticMeetingLobby } from './optimistic-meeting-lobby';
import { optimisticMeetings } from './optimistic-meeting';
import { type PrejoinCapture, usePrejoinCapture } from './use-prejoin-capture';

const call = messages.meet.call;
type Kind = 'audio' | 'video';
type Captured = { kind: Kind; device: string; stream: MediaStream };
const captured: Captured[] = [];

/** A stream per request, live until one of its tracks is stopped. */
const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
  const kind: Kind = constraints.video ? 'video' : 'audio';
  const request = constraints[kind];
  const device =
    typeof request === 'object' && request && 'deviceId' in request
      ? String((request.deviceId as { exact: string }).exact)
      : '';
  const track = {
    kind,
    readyState: 'live',
    stop: vi.fn(() => {
      track.readyState = 'ended';
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => (kind === 'audio' ? [track] : []),
    getVideoTracks: () => (kind === 'video' ? [track] : []),
  } as unknown as MediaStream;
  captured.push({ kind, device, stream });
  return stream;
});

const isLive = (stream: MediaStream) =>
  stream.getTracks().some((track) => track.readyState === 'live');
const live = (kind: Kind) =>
  captured.filter((entry) => entry.kind === kind && isLive(entry.stream));

beforeEach(() => {
  captured.length = 0;
  getUserMedia.mockClear();
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn(async () => []),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
});
afterEach(() => {
  cleanup();
  optimisticMeetings.clear();
});

function created() {
  const attempt = optimisticMeetings.begin({
    title: 'Weekly sync',
    displayName: 'Linh Tran',
    leaveHref: '/ws/meetings',
  });
  optimisticMeetings.update(attempt, {
    status: { kind: 'created', meetingId: 'meeting', code: 'code' },
    media: {
      audioEnabled: true,
      videoEnabled: true,
      audioDeviceId: '',
      videoDeviceId: '',
      outputDeviceId: '',
    },
  });
  return optimisticMeetings.read()!;
}

function strict(node: React.ReactNode) {
  return render(
    <StrictMode>
      <NextIntlClientProvider locale="en" messages={messages}>
        {node}
      </NextIntlClientProvider>
    </StrictMode>
  );
}

it('stops what mute and camera off release, and parks only the live preview', async () => {
  const entry = created();
  const lobby = strict(
    <OptimisticMeetingLobby entry={entry} onBack={vi.fn()} onRetry={vi.fn()} />
  );
  await act(async () => {});
  expect(live('audio')).toHaveLength(1);
  expect(live('video')).toHaveLength(1);

  // Muting releases the microphone even after StrictMode replayed the
  // stage's unmount, which parks the streams it holds at that moment.
  fireEvent.click(screen.getByRole('button', { name: call.mute }));
  await act(async () => {});
  expect(live('audio')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: call.unmute }));
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: call.camera_off }));
  await act(async () => {});
  expect(live('video')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: call.camera_on }));
  await act(async () => {});
  const [mic] = live('audio');
  const [camera] = live('video');
  expect(mic && camera).toBeTruthy();

  lobby.unmount();
  // Exactly the current preview waits for the next stage; nothing else runs.
  expect(live('audio')).toEqual([mic]);
  expect(live('video')).toEqual([camera]);
  expect(optimisticMeetings.adopt(entry.attempt, 'audio')).toBe(mic?.stream);
  expect(optimisticMeetings.adopt(entry.attempt, 'video')).toBe(camera?.stream);
});

let capture: PrejoinCapture | null = null;
/** A stage that parks on unmount, the way the instant lobby does. */
function ParkingStage({ attempt }: { attempt: number }) {
  const current = usePrejoinCapture(optimisticMeetings.read()?.media, (kind) =>
    optimisticMeetings.adopt(attempt, kind)
  );
  capture = current;
  const latest = useRef(current);
  useLayoutEffect(() => {
    latest.current = current;
  });
  useLayoutEffect(
    () => () => optimisticMeetings.park(attempt, latest.current.park()),
    [attempt]
  );
  return null;
}

it('stops the old device on a switch and parks the new one', async () => {
  const entry = created();
  const stage = strict(<ParkingStage attempt={entry.attempt} />);
  await act(async () => {});
  act(() => capture?.setAudioDeviceId('mic-2'));
  await act(async () => {});
  act(() => capture?.setVideoDeviceId('cam-2'));
  await act(async () => {});
  expect(live('audio').map((entry) => entry.device)).toEqual(['mic-2']);
  expect(live('video').map((entry) => entry.device)).toEqual(['cam-2']);

  stage.unmount();
  expect(live('audio').map((entry) => entry.device)).toEqual(['mic-2']);
  expect(live('video').map((entry) => entry.device)).toEqual(['cam-2']);

  // The next stage adopts both without asking the browser again.
  const requests = getUserMedia.mock.calls.length;
  const next = strict(<ParkingStage attempt={entry.attempt} />);
  await act(async () => {});
  expect(getUserMedia.mock.calls.length).toBe(requests);
  expect(live('audio').map((entry) => entry.device)).toEqual(['mic-2']);
  expect(live('video').map((entry) => entry.device)).toEqual(['cam-2']);

  // Once the stage ends for good, nothing is left running.
  optimisticMeetings.clear(entry.attempt);
  next.unmount();
  expect(live('audio')).toHaveLength(0);
  expect(live('video')).toHaveLength(0);
});
