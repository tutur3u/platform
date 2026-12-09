// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { MeetRoomController } from '../lib/room-controller';
import type { PrejoinCapture } from './use-prejoin-capture';

vi.mock('../components/guest-lobby-upgrade', () => ({
  GuestLobbyUpgrade: () => null,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@tuturuuu/internal-api', () => ({ renameMeetCall: vi.fn() }));

import { ConnectedPrejoin } from './connected-prejoin';
import { optimisticMeetings } from './optimistic-meeting';
import { PrejoinConnecting } from './prejoin-connecting';
import { PrejoinProvider } from './prejoin-context';

const call = messages.meet.call;
const MEETING = '10000000-0000-4000-8000-000000000009';

function capture() {
  const media = {
    previewStream: null,
    audioEnabled: true,
    videoEnabled: false,
    audioDeviceId: '',
    videoDeviceId: '',
    outputDeviceId: '',
  };
  return {
    devices: [],
    ...media,
    toggleAudio: vi.fn(),
    toggleVideo: vi.fn(),
    micStream: null,
    previewError: null,
    micError: null,
    handedOff: false,
    limited: false,
    setLimit: vi.fn(),
    setAudioDeviceId: vi.fn(),
    setVideoDeviceId: vi.fn(),
    setOutputDeviceId: vi.fn(),
    handOff: vi.fn(() => media),
    release: vi.fn(),
    reset: vi.fn(),
    finish: vi.fn(),
  } as unknown as PrejoinCapture;
}

/** A room at one point of its startup: admission, role and whether settings arrived. */
function room(
  admission: 'connecting' | 'admitted',
  role: string | null,
  settings: 'unknown' | 'media' | 'presence'
) {
  return {
    state: {
      role,
      settings: { transport: settings === 'media' ? 'media' : 'presence' },
      ...(settings === 'unknown' ? {} : { settingsFeatures: [] }),
      error: null,
      admission,
      title: null,
    },
    connectionStatus: admission === 'admitted' ? 'open' : 'connecting',
    media: {},
    setDisplayName: vi.fn(),
    selectDevice: vi.fn(async () => {}),
    adoptPreview: vi.fn(async () => {}),
    toggleMicrophone: vi.fn(async () => {}),
    toggleCamera: vi.fn(async () => {}),
    updateSettings: vi.fn(),
    renameMeeting: vi.fn(),
  } as unknown as MeetRoomController;
}

function stage(controller: MeetRoomController, cap: PrejoinCapture) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <PrejoinProvider
        info={{
          meetingId: MEETING,
          meetingName: 'Weekly sync',
          displayName: 'Linh Tran',
          leaveHref: '/ws/meetings',
        }}
      >
        <ConnectedPrejoin
          canReadWorkspace
          capture={cap}
          defaultDisplayName="Linh Tran"
          joined={false}
          meetingName="Weekly sync"
          onJoined={onJoined}
          onLeave={vi.fn()}
          onOutputDeviceChange={vi.fn()}
          onRetry={vi.fn()}
          outputDeviceId=""
          participants={[]}
          prepareJoin={() => true}
          room={controller}
          runMediaAction={async (action) => action()}
        />
      </PrejoinProvider>
    </NextIntlClientProvider>
  );
}

const onJoined = vi.fn();

afterEach(() => {
  cleanup();
  optimisticMeetings.clear();
  vi.clearAllMocks();
});

it('keeps the preview and media controls while the room settings are unknown', () => {
  const cap = capture();
  render(stage(room('connecting', null, 'unknown'), cap));
  expect(screen.queryByText(call.presence_only)).toBeNull();
  expect(screen.getByRole('button', { name: call.mute })).toBeTruthy();
  expect(screen.getByRole('button', { name: call.camera_on })).toBeTruthy();
  // The fail-closed default never blocks the preview; the room's answer may.
  expect(cap.setLimit).toHaveBeenLastCalledWith('pending');
  expect(cap.setLimit).not.toHaveBeenCalledWith('blocked');
});

it('accepts Join before the room is ready and joins exactly once when it is', () => {
  const cap = capture();
  const view = render(stage(room('connecting', null, 'unknown'), cap));
  const join = screen.getByRole('button', { name: call.join_now });
  expect(join).toHaveProperty('disabled', false);
  fireEvent.click(join);
  const pending = screen.getByRole('button', {
    name: new RegExp(call.join_now),
  });
  expect(pending).toHaveProperty('disabled', true);
  expect(pending.getAttribute('aria-busy')).toBe('true');
  expect(cap.handOff).not.toHaveBeenCalled();

  view.rerender(stage(room('admitted', 'host', 'media'), cap));
  expect(cap.handOff).toHaveBeenCalledOnce();
  expect(onJoined).toHaveBeenCalledOnce();
  view.rerender(stage(room('admitted', 'host', 'media'), cap));
  expect(cap.handOff).toHaveBeenCalledOnce();
});

it('waits for a press when Join was not pressed early', () => {
  const cap = capture();
  const view = render(stage(room('connecting', null, 'unknown'), cap));
  view.rerender(stage(room('admitted', 'host', 'media'), cap));
  expect(cap.handOff).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: call.join_now }));
  expect(cap.handOff).toHaveBeenCalledOnce();
});

it('adopts a Join pressed on the Meetings page before the room existed', () => {
  const attempt = optimisticMeetings.begin({
    title: 'Weekly sync',
    displayName: 'Linh Tran',
    leaveHref: '/ws/meetings',
  });
  optimisticMeetings.update(attempt, {
    joinRequested: true,
    status: { kind: 'created', meetingId: MEETING, code: 'abc' },
  });
  const cap = capture();
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PrejoinProvider
        info={{
          meetingId: MEETING,
          meetingName: 'Weekly sync',
          displayName: 'Linh Tran',
          leaveHref: '/ws/meetings',
        }}
      >
        <PrejoinConnecting />
      </PrejoinProvider>
    </NextIntlClientProvider>
  );
  expect(
    screen.getByRole('button', { name: new RegExp(call.join_now) })
  ).toHaveProperty('disabled', true);
  // The room stage owns the meeting now.
  expect(optimisticMeetings.read()).toBeNull();
  view.unmount();
  render(stage(room('admitted', 'host', 'media'), cap));
  // A fresh provider has no entry left to adopt, so nothing joins by itself.
  expect(cap.handOff).not.toHaveBeenCalled();
});

it('stops the preview once the room reports presence only', () => {
  const cap = capture();
  const view = render(stage(room('connecting', null, 'unknown'), cap));
  expect(cap.setLimit).not.toHaveBeenCalledWith('blocked');
  view.rerender(stage(room('admitted', 'host', 'presence'), cap));
  expect(cap.setLimit).toHaveBeenLastCalledWith('blocked');
});

it('leaves a Meetings-page entry alone for a guest', () => {
  const attempt = optimisticMeetings.begin({
    title: 'Weekly sync',
    displayName: 'Linh Tran',
    leaveHref: '/ws/meetings',
  });
  optimisticMeetings.update(attempt, {
    joinRequested: true,
    status: { kind: 'created', meetingId: MEETING, code: 'abc' },
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PrejoinProvider
        info={{
          meetingId: MEETING,
          meetingName: 'Weekly sync',
          displayName: 'Guest',
          leaveHref: '/',
          guest: true,
        }}
      >
        <PrejoinConnecting />
      </PrejoinProvider>
    </NextIntlClientProvider>
  );
  // A guest's admission flow owns joining; the host's queued Join is not its.
  expect(optimisticMeetings.read()?.joinRequested).toBe(true);
  expect(screen.queryByText(call.presence_only)).toBeNull();
});

it('shows the participants placeholder only while the room is being reached', () => {
  const view = (guest: boolean) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PrejoinProvider
          info={{
            meetingId: MEETING,
            meetingName: 'Weekly sync',
            displayName: guest ? 'Guest' : 'Linh Tran',
            leaveHref: '/',
            guest,
          }}
        >
          <PrejoinConnecting />
        </PrejoinProvider>
      </NextIntlClientProvider>
    );
  const placeholder = () =>
    document.querySelector('[data-slot="loading-region"]');
  // A member reaches the room only after Join, so nothing would fill it.
  view(false);
  expect(placeholder()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.join_now }));
  expect(placeholder()).not.toBeNull();
  cleanup();
  // A guest's admission flow is already reaching the room.
  view(true);
  expect(placeholder()).not.toBeNull();
});
