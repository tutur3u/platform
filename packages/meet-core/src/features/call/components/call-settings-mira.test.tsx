// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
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

import { MiraWorkspaceOff } from '../../live-assistant/mira-workspace-off';
import { CallSettings } from './call-settings';
import { CallSettingsLinkProvider } from './call-settings-link';

const copy = messages.meet.mira_adults;
const off = {
  attested: false,
  attestedAt: null,
  attestedByCurrentUser: false,
  canEdit: true,
};
const on = {
  attested: true,
  attestedAt: '2026-11-20T00:00:00Z',
  attestedByCurrentUser: true,
  canEdit: true,
};
const withdrawLabel = { name: messages.meet.mira_consent.withdraw_account };

function show(participants: Record<string, { accountId?: string }>) {
  const room = {
    getBandwidthMode: () => 'auto',
    updateSettings: vi.fn(),
    state: {
      role: 'participant',
      selfUserId: 'device',
      participants,
      settings: { shareNotes: false },
    },
  } as unknown as MeetRoomController;
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <WorkspaceVisibilityProvider actorId="synthetic-account">
          <NuqsTestingAdapter>
            <CallSettingsLinkProvider>
              <MiraWorkspaceOff wsId="synthetic-workspace" />
              <CallSettings
                room={room}
                meetingId="synthetic-meeting"
                wsId="synthetic-workspace"
                canManage={false}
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
    await screen.findByRole('button', { name: copy.settings_tab })
  );
}

beforeEach(() => {
  vi.resetAllMocks();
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

it('opens the meeting settings on the Mira section from a refusal and saves the switch there', async () => {
  f.read.mockResolvedValue(off);
  f.write.mockResolvedValue(on);
  show({ device: { accountId: 'synthetic-account' } });
  expect(screen.queryByRole('switch', { name: copy.toggle })).toBeNull();
  fireEvent.click(
    await screen.findByRole('button', { name: copy.accept_workspace_terms })
  );
  const toggle = await screen.findByRole('switch', { name: copy.toggle });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByRole('button', { name: copy.settings_tab })).toBeTruthy();
  expect(screen.queryByText('Device controls')).toBeNull();
  expect(await screen.findByRole('button', withdrawLabel)).toBeTruthy();
  fireEvent.click(toggle);
  fireEvent.click(await screen.findByRole('button', { name: copy.allow }));
  await waitFor(() =>
    expect(f.write).toHaveBeenCalledExactlyOnceWith(
      'synthetic-workspace',
      true,
      undefined,
      { confirmedByCaller: true }
    )
  );
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
  expect(await screen.findByRole('button', withdrawLabel)).toBeTruthy();

  await waitFor(() => expect(toggle.getAttribute('disabled')).toBeNull());
  f.write.mockResolvedValue(off);
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(toggle.getAttribute('aria-checked')).toBe('false')
  );
  expect(screen.getByRole('button', withdrawLabel)).toBeTruthy();
});

it('hides withdrawal for an unconfirmed account with the workspace switch on', async () => {
  f.read.mockResolvedValue(on);
  f.confirmation.mockResolvedValue({
    accountId: 'synthetic-account',
    confirmed: false,
  });
  show({ device: { accountId: 'synthetic-account' } });
  await openMiraSettings();
  const toggle = await screen.findByRole('switch', { name: copy.toggle });
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(f.confirmation).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', withdrawLabel)).toBeNull();
});

it('offers the Mira section in the settings navigation only to signed-in participants', async () => {
  f.read.mockResolvedValue(off);
  show({ device: {} });
  fireEvent.click(screen.getByRole('button', { name: 'Meeting settings' }));
  expect(await screen.findByText('Device controls')).toBeDefined();
  expect(screen.queryByRole('button', { name: copy.settings_tab })).toBeNull();
});

it('withdraws the signed-in participant’s confirmation from Mira settings', async () => {
  f.read.mockResolvedValue(off);
  f.withdraw.mockResolvedValue({ available: false });
  show({ device: { accountId: 'synthetic-account' } });
  await openMiraSettings();
  fireEvent.click(await screen.findByRole('button', withdrawLabel));
  expect(
    await screen.findByText(messages.meet.mira_consent.withdrawn_account)
  ).toBeTruthy();
  expect(screen.queryByRole('button', withdrawLabel)).toBeNull();
  expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
    'synthetic-meeting',
    'synthetic-account',
    'en'
  );
});

it('retries an incomplete withdrawal for the same account and meeting', async () => {
  f.read.mockResolvedValue(on);
  f.withdraw
    .mockRejectedValueOnce(
      new InternalApiError('Incomplete', 503, 'withdraw_incomplete')
    )
    .mockResolvedValueOnce({ available: false });
  show({ device: { accountId: 'synthetic-account' } });
  await openMiraSettings();
  fireEvent.click(await screen.findByRole('button', withdrawLabel));
  await screen.findByText(messages.meet.mira_consent.withdrawn_account);
  expect(f.withdraw.mock.calls).toEqual([
    ['synthetic-meeting', 'synthetic-account', 'en'],
    ['synthetic-meeting', 'synthetic-account', 'en'],
  ]);
});
