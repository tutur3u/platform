// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { createContext, type ReactNode, useContext } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import type { MeetAiSettings } from './ai-settings-contract';

const api = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  workspace: vi.fn(),
  attestation: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  readMeetAiSettings: api.read,
  updateMeetAiSettings: api.update,
}));
vi.mock('@tuturuuu/internal-api/meet-ai-usage', () => ({
  readMeetAiUsage: async () => ({ status: 'credit_source_revoked' }),
}));
// Ownership comes from the real Mira audience read over these responses.
vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  getWorkspace: api.workspace,
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: api.attestation,
  updateMiraAudienceAttestation: vi.fn(),
}));
vi.mock('@tuturuuu/ui/select', async () => {
  const Choose = createContext<(value: string) => void>(() => {});
  return {
    Select: ({
      children,
      onValueChange,
    }: {
      children: ReactNode;
      onValueChange: (value: string) => void;
    }) => (
      <Choose.Provider value={onValueChange}>
        <div role="group">{children}</div>
      </Choose.Provider>
    ),
    SelectTrigger: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    SelectValue: () => null,
    SelectContent: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    SelectItem: ({
      children,
      value,
    }: {
      children: ReactNode;
      value: string;
    }) => {
      const choose = useContext(Choose);
      return (
        <button type="button" role="option" onClick={() => choose(value)}>
          {children}
        </button>
      );
    },
  };
});

import {
  MeetingAiSettingsAvailability,
  RoomAiSettings,
} from './room-ai-settings';

const copy = en.meet.ai_settings;
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const settings: MeetAiSettings = {
  canManage: true,
  creditSource: { kind: 'host_workspace' },
  creditWorkspaces: [],
  models: { chat: null, summary: null, transcription_notes: null },
  eligibleModels: {
    chat: [{ id: 'model-a', label: 'Model A' }],
    summary: [],
    transcription_notes: [],
  },
};

const ACCOUNT = 'synthetic-account';

function show({
  enabled,
  isHost,
  creator = 'synthetic-other-account',
}: {
  enabled?: boolean;
  isHost: boolean;
  creator?: string;
}) {
  api.workspace.mockResolvedValue({ id: 'ws', creator_id: creator });
  api.attestation.mockResolvedValue({
    attested: false,
    attestedAt: null,
    attestedByCurrentUser: false,
    // The settings server names the caller's role; only the owner manages
    // the room's AI settings here.
    canEdit: creator === ACCOUNT,
    editRole: creator === ACCOUNT ? 'owner' : null,
  });
  const panel = <RoomAiSettings meetingId="room" wsId="ws" isHost={isHost} />;
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={en}>
        <WorkspaceVisibilityProvider actorId={ACCOUNT}>
          {enabled === undefined ? (
            panel
          ) : (
            <MeetingAiSettingsAvailability enabled={enabled}>
              {panel}
            </MeetingAiSettingsAvailability>
          )}
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('lets the hosting workspace owner who did not create the room save', async () => {
  api.read.mockResolvedValueOnce(settings);
  api.update.mockResolvedValueOnce(settings);
  show({ enabled: true, isHost: false, creator: ACCOUNT });
  await screen.findByText(copy.credit_source);
  expect(api.attestation).toHaveBeenCalledWith('ws');
  const chat = screen.getAllByRole('group')[1] as HTMLElement;
  fireEvent.click(within(chat).getByRole('option', { name: 'Model A' }));
  await waitFor(() =>
    expect(api.update).toHaveBeenCalledWith('room', {
      models: { chat: 'model-a' },
    })
  );
});

it('keeps the settings query idle for an ordinary participant once ownership is read', async () => {
  show({ enabled: true, isHost: false });
  await waitFor(() => expect(api.attestation).toHaveBeenCalledWith('ws'));
  // Let the ownership read settle before checking nothing else followed.
  await act(async () => {
    await api.attestation.mock.results[0]?.value;
  });
  expect(screen.queryByText(copy.title)).toBeNull();
  expect(api.read).not.toHaveBeenCalled();
});

it('shows the panel to the host without an ownership read', async () => {
  api.read.mockResolvedValueOnce(settings);
  show({ enabled: true, isHost: true });
  expect(await screen.findByText(copy.credit_source)).toBeTruthy();
  expect(api.workspace).not.toHaveBeenCalled();
});

it.each([
  ['an app that turns it off', false],
  ['the Parley default, which sets nothing', undefined],
] as const)('stays hidden and quiet in %s', async (_label, enabled) => {
  for (const isHost of [true, false]) {
    show({ enabled, isHost, creator: ACCOUNT });
    expect(screen.queryByText(copy.title)).toBeNull();
    cleanup();
  }
  await act(async () => {});
  expect(api.read).not.toHaveBeenCalled();
  expect(api.workspace).not.toHaveBeenCalled();
});
