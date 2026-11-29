// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { DeviceSettings } from './device-settings';
import { EventModeSetting } from './event-mode-setting';
import { PersonalChatPrivacyRow } from './personal-chat-toolbar';
import { RoomMediaHealth } from './room-media-health';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const call = messages.meet.call;

function wrap(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: async () => [],
      getSupportedConstraints: () => ({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      }),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
});
afterEach(cleanup);

it('turns event mode on from its own settings row', () => {
  const updateSettings = vi.fn();
  wrap(<EventModeSetting room={{ updateSettings }} />);
  expect(screen.getByText(call.guest_join.event_mode_title)).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: call.guest_join.event_mode_enable })
  );
  expect(updateSettings).toHaveBeenCalledWith({ eventMode: true });
});

it('offers to turn off a running event window', () => {
  wrap(
    <EventModeSetting
      room={{ updateSettings: vi.fn() }}
      activeUntil={Date.UTC(2026, 10, 29, 18, 30)}
    />
  );
  expect(
    screen.getByRole('button', { name: call.guest_join.event_mode_disable })
  ).toBeTruthy();
});

it('groups devices into sections and leaves bandwidth to Audio & video', async () => {
  const room = {
    media: { audioEnabled: true },
    getSelectedDevices: () => ({ audio: '', video: '' }),
    selectDevice: vi.fn(),
    reconnectMedia: vi.fn(),
    getAudioProcessing: () => ({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    }),
    getAudioProcessingSettings: () => null,
    setAudioProcessing: vi.fn(),
  } as never;
  const onSound = vi.fn();
  wrap(
    <DeviceSettings
      room={room}
      outputDeviceId=""
      onOutput={vi.fn()}
      sound
      onSound={onSound}
    />
  );
  const headings = screen
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent);
  expect(headings).toEqual([
    call.audio_input,
    call.video_input,
    call.audio_output,
    call.troubleshooting,
  ]);
  expect(screen.queryByText(call.bandwidth)).toBeNull();
  expect(
    screen.getByRole('button', { name: call.restart_microphone })
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('switch', { name: call.notification_sounds })
  );
  expect(onSound).toHaveBeenCalledOnce();
});

it('keeps room media health collapsed behind a one-line summary', async () => {
  const read = vi.fn().mockResolvedValue({
    reporters: 3,
    cameraReporters: 2,
    freezeReporters: 0,
    sendKbps: null,
    recvVideoKbps: null,
    recvLoss: null,
    rttMs: { p50: 40, p95: 90 },
    freezesPerMinute: null,
    layers: { high: 1, mid: 1, low: 1 },
    overEntitlement: 0,
    cpuLimited: 0,
    audioOnly: 0,
    hidden: 0,
    smallMode: 0,
  });
  wrap(<RoomMediaHealth meetingId="m" read={read} />);
  await waitFor(() => screen.getByText('3 devices reporting'));
  expect(screen.queryByText(call.media_rtt_p95)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Room media health/ }));
  expect(screen.getByText(call.media_rtt_p95)).toBeTruthy();
  expect(screen.getByText('90 ms')).toBeTruthy();
});

it('insets the private assistant notice with its info control', () => {
  const view = wrap(
    <PersonalChatPrivacyRow summary="Private notice" permissions={{}} />
  );
  const notice = screen.getByText('Private notice');
  expect(view.container.firstElementChild?.className).toContain('px-3');
  expect(notice.parentElement?.querySelector('button')).toBeTruthy();
});
