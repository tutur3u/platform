// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { createContext, type ReactNode, useContext } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import type { MeetAiSettings } from './ai-settings-contract';

const api = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  audience: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  readMeetAiSettings: api.read,
  updateMeetAiSettings: api.update,
}));
vi.mock('../live-assistant/use-mira-audience', () => ({
  useMiraAudience: api.audience,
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

function show({
  enabled,
  isHost,
  owner,
}: {
  enabled: boolean;
  isHost: boolean;
  owner: boolean;
}) {
  api.audience.mockReturnValue({ owner, readOnly: !owner });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en}>
        <MeetingAiSettingsAvailability enabled={enabled}>
          <RoomAiSettings meetingId="room" wsId="ws" isHost={isHost} />
        </MeetingAiSettingsAvailability>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('lets the hosting workspace owner who did not create the room save', async () => {
  api.read.mockResolvedValueOnce(settings);
  api.update.mockResolvedValueOnce(settings);
  show({ enabled: true, isHost: false, owner: true });
  expect(api.audience).toHaveBeenCalledWith('ws');
  await screen.findByText(copy.credit_source);
  const chat = screen.getAllByRole('group')[1] as HTMLElement;
  fireEvent.click(within(chat).getByRole('option', { name: 'Model A' }));
  await waitFor(() =>
    expect(api.update).toHaveBeenCalledWith('room', {
      models: { chat: 'model-a' },
    })
  );
});

it('hides the panel from an ordinary participant without asking for settings', () => {
  show({ enabled: true, isHost: false, owner: false });
  expect(screen.queryByText(copy.title)).toBeNull();
  expect(api.read).not.toHaveBeenCalled();
});

it('shows the panel to the host', async () => {
  api.read.mockResolvedValueOnce(settings);
  show({ enabled: true, isHost: true, owner: false });
  expect(await screen.findByText(copy.title)).toBeTruthy();
  // The host needs no ownership read.
  expect(api.audience).toHaveBeenCalledWith(undefined);
});

it.each([true, false])(
  'stays hidden and quiet where the app serves no settings (host: %s)',
  (isHost) => {
    show({ enabled: false, isHost, owner: true });
    expect(screen.queryByText(copy.title)).toBeNull();
    expect(api.read).not.toHaveBeenCalled();
    expect(api.audience).toHaveBeenCalledWith(undefined);
  }
);
