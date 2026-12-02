// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { MeetRoomController } from '../lib/room-controller';

const f = vi.hoisted(() => ({
  read: vi.fn(),
  confirmation: vi.fn(),
  write: vi.fn(),
  withdraw: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/internal-api/meet-call')
  >()),
  readMeetMiraAccountConfirmation: f.confirmation,
  withdrawMeetMiraAccount: f.withdraw,
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: f.read,
  updateMiraAudienceAttestation: f.write,
}));
vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  getWorkspace: async () => ({ creator_id: 'synthetic-account' }),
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
vi.mock(
  '../../../../../ui/src/components/ui/custom/onboarding-settings-panel',
  () => ({ OnboardingSettingsPanel: () => null })
);

import { CallSettings } from './call-settings';
import { CallSettingsLinkProvider } from './call-settings-link';

const live = messages.meet.live;
const off = {
  attested: false,
  attestedAt: null,
  attestedByCurrentUser: false,
  canEdit: true,
};

function show(state: {
  role: 'host' | 'participant';
  classRole?: 'host' | 'cohost' | 'participant';
  settingsFeatures?: string[];
}) {
  const room = {
    getBandwidthMode: () => 'auto',
    updateSettings: vi.fn(),
    state: {
      selfUserId: 'device',
      participants: { device: { accountId: 'synthetic-account' } },
      settings: { shareNotes: false, assistantLanguage: 'vi-VN' },
      classRole: 'participant',
      ...state,
    },
  } as unknown as MeetRoomController;
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <WorkspaceVisibilityProvider actorId="synthetic-account">
          <NuqsTestingAdapter>
            <CallSettingsLinkProvider>
              <CallSettings
                room={room}
                meetingId="synthetic-meeting"
                wsId="synthetic-workspace"
                canManage={state.role === 'host'}
                ai={{} as Parameters<typeof CallSettings>[0]['ai']}
                sound={false}
                onSound={vi.fn()}
                outputDeviceId=""
                onOutput={vi.fn()}
              />
            </CallSettingsLinkProvider>
          </NuqsTestingAdapter>
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

async function openMiraSettings() {
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.settings_title })
  );
  fireEvent.click(
    await screen.findByRole('button', {
      name: messages.meet.mira_adults.settings_tab,
    })
  );
  // The workspace switch marks the Mira section as loaded.
  await screen.findByRole('switch', {
    name: messages.meet.mira_adults.toggle,
  });
}

const language = () => screen.queryByRole('combobox', { name: live.language });

beforeEach(() => {
  vi.resetAllMocks();
  f.read.mockResolvedValue(off);
  f.confirmation.mockResolvedValue({
    accountId: 'synthetic-account',
    confirmed: true,
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('lets the host set the meeting language in the Mira section', async () => {
  show({
    role: 'host',
    classRole: 'host',
    settingsFeatures: ['assistantLanguage'],
  });
  await openMiraSettings();
  const select = language();
  expect(select).not.toBeNull();
  expect(select?.hasAttribute('disabled')).toBe(false);
  expect(screen.getByText(live.language_hint, { exact: false })).toBeTruthy();
});

it('lets a room co-host who controls Mira set the meeting language', async () => {
  show({
    role: 'participant',
    classRole: 'cohost',
    settingsFeatures: ['assistantLanguage'],
  });
  await openMiraSettings();
  expect(language()?.hasAttribute('disabled')).toBe(false);
});

it('shows other participants the meeting language read-only', async () => {
  show({ role: 'participant', settingsFeatures: ['assistantLanguage'] });
  await openMiraSettings();
  expect(language()?.hasAttribute('disabled')).toBe(true);
  expect(
    screen.getByText(live.language_readonly, { exact: false })
  ).toBeTruthy();
});

it('hides the meeting language when the room cannot store it', async () => {
  show({ role: 'host', classRole: 'host', settingsFeatures: ['joinQr'] });
  await openMiraSettings();
  expect(language()).toBeNull();
});
