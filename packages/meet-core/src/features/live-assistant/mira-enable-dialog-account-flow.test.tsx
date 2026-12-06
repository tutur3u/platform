// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MeetAiState, RoomMiraConsent } from '@tuturuuu/internal-api';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';

const api = vi.hoisted(() => ({
  readAudience: vi.fn(),
  updateAudience: vi.fn(),
  readRoom: vi.fn(),
  acceptRoom: vi.fn(),
  confirmAccount: vi.fn(),
  readAccountConfirmation: vi.fn(),
  readTranscript: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: api.readAudience,
  updateMiraAudienceAttestation: api.updateAudience,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  acceptRoomMira: api.acceptRoom,
  confirmMeetMiraAccount: api.confirmAccount,
  readMeetMiraAccountConfirmation: api.readAccountConfirmation,
  readMeetTranscriptConsent: api.readTranscript,
  readRoomMiraConsent: api.readRoom,
  reportRoomMiraMinor: vi.fn(),
  setMeetTranscriptChoice: vi.fn(),
  setRoomMiraChoice: vi.fn(),
  turnOffRoomMira: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: api.success, error: api.error },
}));
vi.mock('../call/prejoin/use-prejoin-capture', () => ({
  usePrejoinCapture: () => ({
    previewStream: null,
    audioEnabled: false,
    videoEnabled: false,
    audioDeviceId: '',
    videoDeviceId: '',
    outputDeviceId: '',
    audioDevices: [],
    videoDevices: [],
    outputDevices: [],
    permissionError: null,
    toggleAudio: vi.fn(),
    toggleVideo: vi.fn(),
    selectAudioDevice: vi.fn(),
    selectVideoDevice: vi.fn(),
    selectOutputDevice: vi.fn(),
    claim: vi.fn(),
    release: vi.fn(),
  }),
}));

import { CallPanelOwnerContext } from '../call/components/resizable-call-panel';
import { PrejoinProvider } from '../call/prejoin/prejoin-context';
import { MiraEnableDialog } from './mira-enable-dialog';
import { clearMiraEnableRequest } from './mira-enable-request';
import { MiraEnableStepError, useMiraEnableFlow } from './use-mira-enable-flow';

const copy = messages.meet.mira_adults;
const consent = messages.meet.mira_consent;
const ACCOUNT_ID = 'synthetic-account';
const WS_ID = 'synthetic-ws';
const MEETING_ID = 'meeting-1';

const off = {
  attested: false,
  attestedAt: null,
  attestedByCurrentUser: false,
  canEdit: true,
};
const on = {
  attested: true,
  attestedAt: '2026-12-01T17:00:00.000Z',
  attestedByCurrentUser: true,
  canEdit: true,
};
const blocked = {
  available: false,
  unavailableReason: 'audience',
} as unknown as MeetAiState;

function availableRoom(
  accountConfirmation: 'confirmed' | 'required',
  accepted = false
): RoomMiraConsent {
  return {
    available: true,
    version: '2026-12-03-room-v3',
    acceptance: accepted
      ? {
          revision: 1,
          acceptorName: 'Host',
          capabilities: ['chat', 'captions', 'notes'],
          acceptedAt: 1,
          accountConfirmationRequired: true,
        }
      : null,
    choice: null,
    lastChoice: null,
    pausing: false,
    ready: false,
    canAccept: true,
    status: { active: accepted, included: 0, admitted: 1 },
    boxTickedByDefault: false,
    accountConfirmation,
    noticeMode: 'room',
  };
}

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <WorkspaceVisibilityProvider actorId={ACCOUNT_ID}>
          <PrejoinProvider
            info={{
              meetingId: MEETING_ID,
              meetingName: 'Test call',
              displayName: 'Host',
              leaveHref: '/',
            }}
          >
            <CallPanelOwnerContext.Provider value={ACCOUNT_ID}>
              <MiraEnableDialog
                wsId={WS_ID}
                meetingId={MEETING_ID}
                data={blocked}
                canManage
              />
            </CallPanelOwnerContext.Provider>
          </PrejoinProvider>
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return client;
}

beforeEach(() => {
  vi.resetAllMocks();
  window.sessionStorage.clear();
  api.readAudience.mockResolvedValue(off);
  api.updateAudience.mockResolvedValue(on);
  api.readTranscript.mockResolvedValue({ mode: 'room' });
  api.readAccountConfirmation.mockResolvedValue({
    accountId: ACCOUNT_ID,
    confirmed: true,
    confirmable: true,
  });
  api.acceptRoom.mockResolvedValue(availableRoom('confirmed', true));
});

afterEach(() => {
  cleanup();
  clearMiraEnableRequest();
});

it('sends expectedActorId on the first click when room Mira becomes available after workspace consent', async () => {
  let workspaceAccepted = false;
  api.updateAudience.mockImplementation(async () => {
    workspaceAccepted = true;
    return on;
  });
  api.readRoom.mockImplementation(async () =>
    workspaceAccepted ? availableRoom('confirmed') : { available: false }
  );

  show();
  const action = await screen.findByRole('button', {
    name: copy.allow_and_enable,
  });
  expect(screen.queryByText(consent.account_statement)).toBeNull();

  fireEvent.click(screen.getByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(action);

  await waitFor(() =>
    expect(api.acceptRoom).toHaveBeenCalledExactlyOnceWith(
      MEETING_ID,
      ['chat', 'captions', 'notes'],
      ACCOUNT_ID,
      // Mira was off when the host accepted.
      null
    )
  );
  expect(api.confirmAccount).not.toHaveBeenCalled();
  expect(api.error).not.toHaveBeenCalled();
  expect(api.success).toHaveBeenCalledWith(copy.allowed);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('shows the account statement before clicking when workspace consent and account confirmation are both needed', async () => {
  let workspaceAccepted = false;
  api.readAccountConfirmation.mockResolvedValue({
    accountId: ACCOUNT_ID,
    confirmed: false,
    confirmable: true,
  });
  api.updateAudience.mockImplementation(async () => {
    workspaceAccepted = true;
    return on;
  });
  api.readRoom.mockImplementation(async () =>
    workspaceAccepted ? availableRoom('required') : { available: false }
  );
  api.confirmAccount.mockResolvedValue(availableRoom('confirmed'));

  show();
  expect(await screen.findByText(consent.account_statement)).toBeTruthy();

  fireEvent.click(screen.getByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(screen.getByRole('button', { name: copy.allow_and_enable }));

  await waitFor(() =>
    expect(api.acceptRoom).toHaveBeenCalledExactlyOnceWith(
      MEETING_ID,
      ['chat', 'captions', 'notes'],
      ACCOUNT_ID,
      // Mira was off when the host accepted.
      null
    )
  );
  expect(api.confirmAccount).toHaveBeenCalledExactlyOnceWith(
    MEETING_ID,
    ACCOUNT_ID,
    'en'
  );
  expect(api.confirmAccount.mock.invocationCallOrder[0]).toBeLessThan(
    api.acceptRoom.mock.invocationCallOrder[0] ?? 0
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('shows the account statement upfront when account confirmation status cannot be read', async () => {
  let workspaceAccepted = false;
  api.readAccountConfirmation.mockRejectedValue(new Error('503'));
  api.updateAudience.mockImplementation(async () => {
    workspaceAccepted = true;
    return on;
  });
  api.readRoom.mockImplementation(async () =>
    workspaceAccepted ? availableRoom('required') : { available: false }
  );
  api.confirmAccount.mockResolvedValue(availableRoom('confirmed'));

  show();
  expect(await screen.findByText(consent.account_statement)).toBeTruthy();

  fireEvent.click(screen.getByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(screen.getByRole('button', { name: copy.allow_and_enable }));

  await waitFor(() =>
    expect(api.confirmAccount).toHaveBeenCalledExactlyOnceWith(
      MEETING_ID,
      ACCOUNT_ID,
      'en'
    )
  );
  await waitFor(() =>
    expect(api.acceptRoom).toHaveBeenCalledExactlyOnceWith(
      MEETING_ID,
      ['chat', 'captions', 'notes'],
      ACCOUNT_ID,
      // Mira was off when the host accepted.
      null
    )
  );
});

it('reveals the account statement instead of silently confirming when account confirmation becomes required mid-flow', async () => {
  let workspaceAccepted = false;
  api.updateAudience.mockImplementation(async () => {
    workspaceAccepted = true;
    return on;
  });
  api.readRoom.mockImplementation(async () =>
    workspaceAccepted ? availableRoom('required') : { available: false }
  );
  api.confirmAccount.mockResolvedValue(availableRoom('confirmed'));

  show();
  const action = await screen.findByRole('button', {
    name: copy.allow_and_enable,
  });
  expect(screen.queryByText(consent.account_statement)).toBeNull();

  fireEvent.click(screen.getByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(action);

  expect(await screen.findByText(consent.account_statement)).toBeTruthy();
  expect(api.updateAudience).toHaveBeenCalledTimes(1);
  expect(api.confirmAccount).not.toHaveBeenCalled();
  expect(api.acceptRoom).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: copy.allow_and_enable }));

  await waitFor(() =>
    expect(api.acceptRoom).toHaveBeenCalledExactlyOnceWith(
      MEETING_ID,
      ['chat', 'captions', 'notes'],
      ACCOUNT_ID,
      // Mira was off when the host accepted.
      null
    )
  );
  expect(api.updateAudience).toHaveBeenCalledTimes(1);
  expect(api.confirmAccount).toHaveBeenCalledExactlyOnceWith(
    MEETING_ID,
    ACCOUNT_ID,
    'en'
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('opens Meeting defaults instead of offering terms when Room Mira is disabled', async () => {
  const settingsPath =
    '/d290f1ee-6c54-4b01-90e6-d701748f0851/meetings?settingsDialog=open&settingsTab=meet_defaults';
  api.readRoom.mockResolvedValue({
    available: false,
    refusal: { code: 'room_mira_disabled', settingsPath },
  } satisfies RoomMiraConsent);

  show();
  const settings = await screen.findByRole('link', {
    name: messages.meet.ai_refusal.open_meet_settings,
  });
  expect(settings.getAttribute('href')).toBe(settingsPath);
  expect(
    screen.queryByRole('button', { name: copy.allow_and_enable })
  ).toBeNull();
  expect(api.updateAudience).not.toHaveBeenCalled();
  expect(api.acceptRoom).not.toHaveBeenCalled();
});

it('rejects enable mutation when Room Mira is disabled without accepting workspace terms', async () => {
  const settingsPath =
    '/d290f1ee-6c54-4b01-90e6-d701748f0851/meetings?settingsDialog=open&settingsTab=meet_defaults';
  api.readRoom.mockResolvedValue({
    available: false,
    refusal: { code: 'room_mira_disabled', settingsPath },
  } satisfies RoomMiraConsent);

  let flow: ReturnType<typeof useMiraEnableFlow> | undefined;
  function Probe() {
    flow = useMiraEnableFlow({
      wsId: WS_ID,
      meetingId: MEETING_ID,
      canManage: true,
      workspaceBlocked: true,
    });
    return null;
  }

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <WorkspaceVisibilityProvider actorId={ACCOUNT_ID}>
          <PrejoinProvider
            info={{
              meetingId: MEETING_ID,
              meetingName: 'Test call',
              displayName: 'Host',
              leaveHref: '/',
            }}
          >
            <CallPanelOwnerContext.Provider value={ACCOUNT_ID}>
              <Probe />
            </CallPanelOwnerContext.Provider>
          </PrejoinProvider>
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );

  // Both reads settle first, so the workspace terms write is eligible and
  // only the disabled guard keeps it from running.
  await waitFor(() => {
    expect(flow?.availabilityRefusal?.code).toBe('room_mira_disabled');
    expect(flow?.plan?.workspace).toBe(true);
  });
  const error = await flow!.enable.mutateAsync().catch((err: unknown) => err);
  expect(error).toBeInstanceOf(MiraEnableStepError);
  expect((error as MiraEnableStepError).step).toBe('room');
  expect((error as MiraEnableStepError).cause).toBeInstanceOf(Error);
  expect(((error as MiraEnableStepError).cause as Error).message).toBe(
    'Room Mira is off in Meeting defaults'
  );
  expect(api.updateAudience).not.toHaveBeenCalled();
  expect(api.acceptRoom).not.toHaveBeenCalled();
  expect(api.confirmAccount).not.toHaveBeenCalled();
});
