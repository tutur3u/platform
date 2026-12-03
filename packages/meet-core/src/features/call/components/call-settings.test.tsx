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
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { MeetRoomController } from '../lib/room-controller';
import { CallSettings } from './call-settings';

const mockShareNotes = vi.hoisted(() => vi.fn(async () => ({ updated: true })));
vi.mock('@tuturuuu/internal-api/meet-ai', () => ({
  updateMeetNotesSharing: mockShareNotes,
}));

vi.mock('./device-settings', () => ({
  DeviceSettings: () => <div>Device controls</div>,
}));
vi.mock('./classroom-settings', () => ({ ClassroomSettings: () => null }));
vi.mock('./chat-settings', () => ({ ChatSettings: () => null }));
vi.mock('./connection-panel', () => ({ ConnectionPanel: () => null }));
vi.mock('./ai-costs', () => ({ AiCosts: () => null }));
vi.mock('./cloudflare-costs', () => ({ CloudflareCosts: () => null }));
vi.mock('./meeting-public-settings', () => ({
  MeetingPublicSettings: () => null,
}));
vi.mock('./recording-settings', () => ({ RecordingSettings: () => null }));
vi.mock('@tuturuuu/meet-core/features/live-assistant/memory-settings', () => ({
  MeetMemorySettings: () => null,
}));
vi.mock('../../live-assistant/mira-audience-settings', () => ({
  MiraAudienceSettings: () => null,
}));
vi.mock(
  '../../../../../ui/src/components/ui/custom/onboarding-settings-panel',
  () => ({ OnboardingSettingsPanel: () => null })
);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('finds permissions with shared settings search and dispatches all host lock toggles', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  const updateSettings = vi.fn();
  const room = {
    getBandwidthMode: () => 'auto',
    updateSettings,
    state: {
      role: 'host',
      selfUserId: 'host',
      participants: {},
      settings: { shareNotes: false },
    },
  } as unknown as MeetRoomController;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <NuqsTestingAdapter>
          <CallSettings
            room={room}
            meetingId="meeting"
            wsId="workspace"
            canManage
            ai={{} as Parameters<typeof CallSettings>[0]['ai']}
            sound={false}
            onSound={vi.fn()}
            outputDeviceId=""
            onOutput={vi.fn()}
          />
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Meeting settings' }));
  expect(screen.getByText('Device controls')).toBeDefined();
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Search settings...' }),
    { target: { value: 'Lock cameras' } }
  );
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Chat & recording' })
    ).toBeNull()
  );
  fireEvent.click(screen.getByRole('button', { name: 'Permissions' }));
  for (const name of [
    'Lock microphones',
    'Lock cameras',
    'Lock screen sharing',
    'Admit everyone automatically',
  ])
    fireEvent.click(screen.getByRole('switch', { name }));
  expect(updateSettings.mock.calls).toEqual([
    [{ micsLocked: true }],
    [{ camerasLocked: true }],
    [{ screensLocked: true }],
    [{ skipLobby: true }],
  ]);
});

function renderSettings(
  role: 'host' | 'participant',
  manage: {
    canManage?: boolean;
    canManageParticipants?: boolean;
    classRole?: 'cohost';
  } = {}
) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  const shareNotes = vi.fn();
  const room = {
    getBandwidthMode: () => 'auto',
    updateSettings: vi.fn(),
    shareNotes,
    state: {
      role,
      selfUserId: 'self',
      participants: {},
      settings: { shareNotes: false },
      canManageParticipants: manage.canManageParticipants,
      classRole: manage.classRole,
    },
  } as unknown as MeetRoomController;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <NuqsTestingAdapter>
          <CallSettings
            room={room}
            meetingId="meeting"
            wsId="workspace"
            canManage={manage.canManage ?? role === 'host'}
            ai={{} as Parameters<typeof CallSettings>[0]['ai']}
            sound={false}
            onSound={vi.fn()}
            outputDeviceId=""
            onOutput={vi.fn()}
          />
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Meeting settings' }));
  return { shareNotes };
}

const pages = messages.meet.call.settings_pages;

it('lets the host choose who reads notes from the Notes access page', async () => {
  const { shareNotes } = renderSettings('host');
  // Each page carries its own description instead of the shell default.
  expect(screen.getByText(pages.devices)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: pages.notes_access }));
  expect(screen.getByText(pages.notes_access_description)).toBeDefined();
  const toggle = screen.getByRole('switch', {
    name: messages.meet.call.share_notes,
  });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText(messages.meet.call.share_notes_hint)).toBeDefined();
  fireEvent.click(toggle);
  expect(shareNotes).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(mockShareNotes).toHaveBeenCalledWith('workspace', 'meeting', {
      shareNotes: true,
    })
  );
});

it('keeps Notes access out of a participant’s settings', () => {
  renderSettings('participant');
  expect(screen.queryByRole('button', { name: pages.notes_access })).toBeNull();
  expect(
    screen.queryByRole('switch', { name: messages.meet.call.share_notes })
  ).toBeNull();
});

it('keeps Notes access hidden for a participant who can manage', () => {
  renderSettings('participant', {
    canManage: true,
    canManageParticipants: true,
  });
  expect(screen.queryByRole('button', { name: pages.notes_access })).toBeNull();
});

it('shows Insights to an assigned room admin', () => {
  renderSettings('participant', { classRole: 'cohost' });
  expect(
    screen.getByRole('button', { name: messages.meet.insights.tab })
  ).toBeDefined();
});
