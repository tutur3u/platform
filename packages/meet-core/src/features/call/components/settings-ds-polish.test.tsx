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
import { CALL_SOUND_PREFS_KEY } from '../hooks/use-call-sound-prefs';
import { largeRoomLabels } from '../lib/large-room-labels';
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

it('groups devices into sections with bandwidth and sounds', async () => {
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
    getBandwidthMode: () => 'auto',
    setBandwidthMode: vi.fn(),
  } as never;
  window.localStorage.clear();
  wrap(
    <DeviceSettings
      surface={{
        place: 'call',
        account: null,
        call: { room, ai: {} as never },
        devices: { audio: '', video: '', output: '', select: vi.fn() },
      }}
    />
  );
  const headings = screen
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent);
  expect(headings).toEqual([
    call.audio_input,
    call.video_input,
    call.audio_output,
    largeRoomLabels.en.settings_large_room,
    call.notification_sounds,
    call.troubleshooting,
  ]);
  expect(screen.getByRole('combobox', { name: call.bandwidth })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: call.restart_microphone })
  ).toBeTruthy();
  const all = screen.getByRole('switch', { name: call.sound_cues_all });
  const join = screen.getByRole('switch', { name: call.sound_cue_join });
  expect(all.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(all);
  expect(all.getAttribute('aria-checked')).toBe('false');
  expect(join.hasAttribute('disabled')).toBe(true);
  expect(
    JSON.parse(window.localStorage.getItem(CALL_SOUND_PREFS_KEY) ?? '{}')
  ).toMatchObject({ enabled: false });
  fireEvent.click(all);
  fireEvent.click(join);
  expect(join.getAttribute('aria-checked')).toBe('false');
  expect(
    JSON.parse(window.localStorage.getItem(CALL_SOUND_PREFS_KEY) ?? '{}')
  ).toMatchObject({ enabled: true, cues: { join: false, leave: true } });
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
