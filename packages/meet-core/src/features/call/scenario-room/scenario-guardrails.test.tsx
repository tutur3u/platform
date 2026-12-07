// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  publicSettings: vi.fn(),
  notesSharing: vi.fn(),
  consent: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetPublicInfoSettings: api.publicSettings,
  updateMeetPublicInfoSettings: vi.fn(),
  updateMeetNotesSharing: api.notesSharing,
}));
vi.mock('@tuturuuu/internal-api/meet-ai', () => ({
  updateMeetNotesSharing: api.notesSharing,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../components/use-room-mira', () => ({
  useRoomMiraConsent: () => ({ data: { available: true, search: true } }),
}));

import { NotesSharingControl } from '../../meeting-ai/notes-sharing-control';
import { ChatSettings } from '../components/chat-settings';
import { MeetingPublicSettings } from '../components/meeting-public-settings';
import { useMiraSearchChoice } from '../components/mira-search-toggle';
import { NotesAccessSettings } from '../components/notes-access-settings';
import type { MeetRoomController } from '../lib/room-controller';
import { ScenarioRoomProvider } from './scenario-room-context';

const MEETING_ID = '00000000-0000-4000-8000-000000000001';
const roomController = {
  state: { settings: { shareNotes: false }, settingsFeatures: [] },
  updateSettings: vi.fn(),
  shareNotes: vi.fn(),
} as unknown as MeetRoomController;

beforeEach(() =>
  api.publicSettings.mockResolvedValue({
    publicLinkPreview: false,
    title: 'Demo',
  })
);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function wrap(scenario: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ScenarioRoomProvider
        scenarioRoom={scenario}
        scenarioSessionMode={scenario ? 'dedicated' : null}
      >
        {children}
      </ScenarioRoomProvider>
    </QueryClientProvider>
  );
}

function settings() {
  return (
    <>
      <MeetingPublicSettings meetingId={MEETING_ID} />
      <NotesAccessSettings
        room={roomController}
        wsId="ws"
        meetingId={MEETING_ID}
      />
      <NotesSharingControl wsId="ws" meetingId={MEETING_ID} />
      <ChatSettings room={roomController} canManage />
    </>
  );
}

it('hides Search, proactive Mira, the public preview and notes sharing in a scenario room', () => {
  render(settings(), { wrapper: wrap(true) });
  expect(screen.queryByText('setting_title')).toBeNull();
  expect(screen.queryByText('share_notes')).toBeNull();
  expect(screen.queryByText('share_ended_notes')).toBeNull();
  expect(screen.queryByText('mira_proactive')).toBeNull();
  expect(screen.getByText('mira_proactive_scenario_off')).toBeTruthy();
  // The hidden preview never reads its setting.
  expect(api.publicSettings).not.toHaveBeenCalled();
  const search = renderHook(() => useMiraSearchChoice(MEETING_ID), {
    wrapper: wrap(true),
  });
  expect(search.result.current.available).toBe(false);
});

it('keeps every control in an ordinary room', async () => {
  render(settings(), { wrapper: wrap(false) });
  expect(screen.getByText('setting_title')).toBeTruthy();
  expect(screen.getByText('share_notes')).toBeTruthy();
  expect(screen.getByText('share_ended_notes')).toBeTruthy();
  expect(screen.getByText('mira_proactive')).toBeTruthy();
  expect(screen.queryByText('mira_proactive_scenario_off')).toBeNull();
  const search = renderHook(() => useMiraSearchChoice(MEETING_ID), {
    wrapper: wrap(false),
  });
  expect(search.result.current.available).toBe(true);
  expect(api.publicSettings).toHaveBeenCalled();
});
