// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/internal-api', () => ({ updateMeetCallTitle: vi.fn() }));

import { OptimisticMeetingLobby } from './optimistic-meeting-lobby';
import { optimisticMeetings } from './optimistic-meeting';
import { PrejoinProvider, usePrejoin } from './prejoin-context';

const MEETING = '10000000-0000-4000-8000-000000000021';

/** A stream whose tracks stay live until stopped. */
function fakeStream() {
  const track = {
    kind: 'audio',
    readyState: 'live',
    stop: vi.fn(() => {
      track.readyState = 'ended';
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  return {
    track,
    stream: {
      getTracks: () => [track],
      getAudioTracks: () => [track],
      getVideoTracks: () => [],
    } as unknown as MediaStream,
  };
}

const getUserMedia = vi.fn();
beforeEach(() => {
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
  getUserMedia.mockReset();
});

function created() {
  const attempt = optimisticMeetings.begin({
    title: 'Weekly sync',
    displayName: 'Linh Tran',
    leaveHref: '/ws/meetings',
  });
  optimisticMeetings.update(attempt, {
    status: { kind: 'created', meetingId: MEETING, code: 'code' },
  });
  return optimisticMeetings.read()!;
}

function MicProbe() {
  const capture = usePrejoin();
  return <output>{capture?.micStream ? 'mic live' : 'mic off'}</output>;
}

it('keeps the live microphone across the handoff to the room stage', async () => {
  const mic = fakeStream();
  getUserMedia.mockResolvedValue(mic.stream);
  const entry = created();
  const lobby = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <OptimisticMeetingLobby
        entry={entry}
        onBack={vi.fn()}
        onRetry={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  await act(async () => {});
  expect(getUserMedia).toHaveBeenCalledOnce();
  lobby.unmount();
  // Parked, not stopped, while the room stage mounts.
  expect(mic.track.stop).not.toHaveBeenCalled();

  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PrejoinProvider
        info={{
          meetingId: MEETING,
          meetingName: 'Weekly sync',
          displayName: 'Linh Tran',
          leaveHref: '/ws/meetings',
        }}
      >
        <MicProbe />
      </PrejoinProvider>
    </NextIntlClientProvider>
  );
  await act(async () => {});
  expect(screen.getByText('mic live')).toBeTruthy();
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(mic.track.stop).not.toHaveBeenCalled();
});

it('stops parked streams nobody adopts', async () => {
  vi.useFakeTimers();
  try {
    const mic = fakeStream();
    getUserMedia.mockResolvedValue(mic.stream);
    const lobby = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <OptimisticMeetingLobby
          entry={created()}
          onBack={vi.fn()}
          onRetry={vi.fn()}
        />
      </NextIntlClientProvider>
    );
    await act(async () => {});
    lobby.unmount();
    expect(mic.track.stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(15_000);
    expect(mic.track.stop).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('stops the preview on Back instead of parking it', async () => {
  const mic = fakeStream();
  getUserMedia.mockResolvedValue(mic.stream);
  const entry = created();
  const onBack = vi.fn(() => optimisticMeetings.clear(entry.attempt));
  const lobby = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <OptimisticMeetingLobby entry={entry} onBack={onBack} onRetry={vi.fn()} />
    </NextIntlClientProvider>
  );
  await act(async () => {});
  screen.getByRole('button', { name: messages.meet.call.prejoin.back }).click();
  lobby.unmount();
  expect(onBack).toHaveBeenCalledOnce();
  expect(mic.track.stop).toHaveBeenCalled();
});

function MicErrorProbe() {
  const capture = usePrejoin();
  return <output>{capture?.micError ?? 'no hint'}</output>;
}

it('keeps the refused-microphone hint across the handoff to the room stage', async () => {
  getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
  const hint = messages.meet.call.lobby_mic_blocked;
  const lobby = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <OptimisticMeetingLobby
        entry={created()}
        onBack={vi.fn()}
        onRetry={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  await act(async () => {});
  expect(screen.getByText(hint)).toBeTruthy();
  lobby.unmount();
  getUserMedia.mockClear();

  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PrejoinProvider
        info={{
          meetingId: MEETING,
          meetingName: 'Weekly sync',
          displayName: 'Linh Tran',
          leaveHref: '/ws/meetings',
        }}
      >
        <MicErrorProbe />
      </PrejoinProvider>
    </NextIntlClientProvider>
  );
  await act(async () => {});
  // The room stage starts muted with the same hint and does not ask again.
  expect(screen.getByText(hint)).toBeTruthy();
  expect(getUserMedia).not.toHaveBeenCalled();
});
