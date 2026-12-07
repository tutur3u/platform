// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type {
  MiraAccountConfirmation,
  RoomMiraChoiceInput,
  RoomMiraConsent,
} from '@tuturuuu/internal-api';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';

/**
 * Start transcript with Mira off: one confirm turns room Mira on, records the
 * host's own account confirmation and "Mira for me" choice, then starts the
 * transcript. A synthetic room enforces the server rules that matter here.
 */
const api = vi.hoisted(() => ({
  calls: [] as string[],
  readAudience: vi.fn(),
  updateAudience: vi.fn(),
  readRoom: vi.fn(),
  acceptRoom: vi.fn(),
  confirmAccount: vi.fn(),
  readAccountConfirmation: vi.fn(),
  readTranscript: vi.fn(),
  setChoice: vi.fn(),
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
  setRoomMiraChoice: api.setChoice,
  turnOffRoomMira: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: api.success, error: api.error, info: vi.fn() },
}));

import { CallPanelOwnerContext } from '../call/components/resizable-call-panel';
import { PrejoinProvider } from '../call/prejoin/prejoin-context';
import { hashMiraConsentText } from './mira-consent-box';
import { MiraEnableDialog } from './mira-enable-dialog';
import {
  clearMiraEnableRequest,
  useMiraEnableOpener,
} from './mira-enable-request';
import { miraRoomChoiceText } from './mira-notice-text';

const ai = messages.meet.ai;
const consent = messages.meet.mira_consent;
const ACCOUNT_ID = 'synthetic-account';
const MEETING_ID = 'meeting-1';
const accepted = {
  attested: true,
  attestedAt: '2026-12-01T17:00:00.000Z',
  attestedByCurrentUser: true,
  canEdit: true,
};

/** The synthetic room's state for the host. */
let room: {
  revision: number;
  account: MiraAccountConfirmation;
  /** Account confirmation the room asks for once Mira is on. */
  accountAfterAccept: MiraAccountConfirmation;
  choice: 'on' | 'off' | null;
  /** False: a room without the account flow (the tick-box notice). */
  accountFlow: boolean;
};

function view(): RoomMiraConsent {
  return {
    available: true,
    version: '2026-12-03-room-v3',
    acceptance: room.revision
      ? {
          revision: room.revision,
          acceptorName: 'Host',
          capabilities: ['chat', 'captions', 'notes'],
          acceptedAt: 1,
          accountConfirmationRequired: true,
        }
      : null,
    choice: room.choice,
    lastChoice: room.choice,
    pausing: false,
    ready: room.choice === 'on',
    canAccept: true,
    status: { active: !!room.revision, included: 0, admitted: 1 },
    boxTickedByDefault: false,
    ...(room.accountFlow ? { accountConfirmation: room.account } : {}),
    noticeMode: 'room',
  };
}

const refused = (code: string, status: number) =>
  Object.assign(new Error(code), { code, status });

/** The transcript start: the room refuses the host's Allow while their Mira is off. */
const start = vi.fn(async () => {
  api.calls.push('transcript-consent');
  if (room.choice !== 'on') throw refused('MIRA_ROOM_CONSENT_REQUIRED', 409);
});

let opener: ReturnType<typeof useMiraEnableOpener> = null;
function Opener() {
  opener = useMiraEnableOpener();
  return null;
}

function show({ uxV2 = true }: { uxV2?: boolean } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const call = (
    <CallPanelOwnerContext.Provider value={ACCOUNT_ID}>
      <MiraEnableDialog
        wsId="synthetic-ws"
        meetingId={MEETING_ID}
        data={undefined}
        canManage
      />
      <Opener />
    </CallPanelOwnerContext.Provider>
  );
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <WorkspaceVisibilityProvider actorId={ACCOUNT_ID}>
          {uxV2 ? (
            <PrejoinProvider
              info={{
                meetingId: MEETING_ID,
                meetingName: 'Test call',
                displayName: 'Host',
                leaveHref: '/',
              }}
            >
              {call}
            </PrejoinProvider>
          ) : (
            call
          )}
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

/** Opens the dialog the way Start transcript does and returns its action. */
async function startTranscript(
  onEnabled: () => Promise<unknown> = start,
  {
    uxV2 = true,
    onSelfNeeded,
  }: { uxV2?: boolean; onSelfNeeded?: () => void } = {}
) {
  show({ uxV2 });
  await waitFor(() => expect(opener).not.toBeNull());
  act(() =>
    opener?.({
      meetingId: MEETING_ID,
      reason: 'room',
      onEnabled,
      forSelf: true,
      onSelfNeeded,
    })
  );
  return screen.findByRole('button', { name: ai.enable_confirm });
}

beforeEach(() => {
  vi.clearAllMocks();
  api.calls.length = 0;
  window.sessionStorage.clear();
  room = {
    revision: 0,
    account: 'confirmed',
    accountAfterAccept: 'confirmed',
    choice: null,
    accountFlow: true,
  };
  api.readAudience.mockResolvedValue(accepted);
  api.readTranscript.mockResolvedValue({ available: false });
  api.readRoom.mockImplementation(async () => view());
  api.acceptRoom.mockImplementation(async () => {
    api.calls.push('accept');
    room.revision += 1;
    room.choice = null;
    room.account = room.accountAfterAccept;
    return view();
  });
  api.confirmAccount.mockImplementation(async () => {
    api.calls.push('account');
    room.account = 'confirmed';
    return view();
  });
  api.setChoice.mockImplementation(
    async (_meetingId: string, input: RoomMiraChoiceInput) => {
      api.calls.push(`choice:${input.choice}`);
      if (room.revision && room.account === 'required')
        throw refused('account_confirmation_required', 403);
      if (input.choice === 'on' && input.acceptanceRevision !== room.revision)
        throw refused('MIRA_ROOM_STALE', 409);
      room.choice = input.choice;
      return { ...view(), pendingId: null };
    }
  );
});

afterEach(() => {
  cleanup();
  clearMiraEnableRequest();
  opener = null;
});

it('turns room Mira on, then Mira for the host, then starts the transcript in one confirm', async () => {
  const action = await startTranscript();
  // The dialog shows what the host's own choice is recorded under: the room
  // notice and, in the same control, the About Mira lines.
  expect(screen.getByText(ai.enable_self_note)).toBeTruthy();
  expect(screen.getByText(consent.room_notice)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: consent.about }));
  expect(await screen.findByText(consent.info_what_account)).toBeTruthy();
  expect(screen.getByText(consent.info_readers)).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: 'Escape',
  });
  fireEvent.click(action);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.calls).toEqual(['accept', 'choice:on', 'transcript-consent']);
  expect(start).toHaveBeenCalledOnce();
  await expect(start.mock.results[0]?.value).resolves.toBeUndefined();
  expect(api.setChoice).toHaveBeenCalledExactlyOnceWith(
    MEETING_ID,
    expect.objectContaining({
      choice: 'on',
      source: 'confirm',
      acceptanceRevision: 1,
      expectedActorId: ACCOUNT_ID,
      version: expect.any(String),
    })
  );
  // The recorded hash is over exactly the notice the dialog showed.
  const t = createTranslator({
    locale: 'en',
    messages,
    namespace: 'meet.mira_consent',
  });
  const shown = miraRoomChoiceText((key) => t(key as never), 'room');
  expect(api.setChoice.mock.calls[0]?.[1].textHash).toBe(
    await hashMiraConsentText(shown)
  );
  expect(room.choice).toBe('on');
});

it('confirms the account first when the room asks for it before Mira is on', async () => {
  room.account = 'required';
  const action = await startTranscript();
  expect(screen.getByText(consent.account_statement)).toBeTruthy();
  fireEvent.click(action);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.calls).toEqual([
    'account',
    'accept',
    'choice:on',
    'transcript-consent',
  ]);
});

it('shows the account statement before recording a confirmation asked for after Mira is on', async () => {
  room.accountAfterAccept = 'required';
  const action = await startTranscript();
  expect(screen.queryByText(consent.account_statement)).toBeNull();
  fireEvent.click(action);
  expect(await screen.findByText(consent.account_statement)).toBeTruthy();
  expect(api.calls).toEqual(['accept']);
  expect(api.confirmAccount).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ai.enable_confirm }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.calls).toEqual([
    'accept',
    'account',
    'choice:on',
    'transcript-consent',
  ]);
});

it('reports a room failure and records nothing for the host', async () => {
  api.acceptRoom.mockRejectedValueOnce(new Error('Synthetic room failure'));
  fireEvent.click(await startTranscript());
  expect(await screen.findByText(ai.enable_failed)).toBeTruthy();
  expect(api.setChoice).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it('reports an account confirmation failure after Mira is on and retries only that part', async () => {
  room.account = 'required';
  room.accountAfterAccept = 'required';
  // The confirmation before the acceptance succeeds; the room asks again.
  api.confirmAccount
    .mockImplementationOnce(async () => {
      api.calls.push('account');
      room.account = 'confirmed';
      return view();
    })
    .mockRejectedValueOnce(new Error('Synthetic account failure'));
  fireEvent.click(await startTranscript());
  expect(await screen.findByText(ai.enable_account_failed)).toBeTruthy();
  expect(api.setChoice).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ai.enable_confirm }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.acceptRoom).toHaveBeenCalledOnce();
  expect(api.calls.at(-2)).toBe('choice:on');
  expect(api.calls.at(-1)).toBe('transcript-consent');
});

it('reports a Mira for me failure, keeps the dialog open and never accepts the room twice', async () => {
  api.setChoice.mockRejectedValueOnce(new Error('Synthetic choice failure'));
  fireEvent.click(await startTranscript());
  expect(await screen.findByText(ai.enable_self_failed)).toBeTruthy();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ai.enable_confirm }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.acceptRoom).toHaveBeenCalledOnce();
  expect(api.setChoice).toHaveBeenCalledTimes(2);
  expect(start).toHaveBeenCalledOnce();
});

it('reports a choice the room did not put into effect as a Mira for me failure', async () => {
  api.setChoice.mockImplementationOnce(async () => ({
    ...view(),
    pending: true,
    pendingId: 'synthetic',
  }));
  fireEvent.click(await startTranscript());
  expect(await screen.findByText(ai.enable_self_failed)).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
});

it('reports a transcript start failure as that step, not as Mira failing', async () => {
  const failing = vi.fn(async () => {
    throw refused('MEET_AI_START_FAILED', 500);
  });
  fireEvent.click(await startTranscript(failing));
  expect(await screen.findByText(ai.enable_start_failed)).toBeTruthy();
  expect(screen.queryByText(ai.enable_failed)).toBeNull();
  expect(room.choice).toBe('on');
});

it('says someone still has to allow the transcript when the start waits on consent', async () => {
  const waiting = vi.fn(async () => {
    throw refused('MEET_TRANSCRIPT_CONSENT_REQUIRED', 409);
  });
  fireEvent.click(await startTranscript(waiting));
  expect(await screen.findByText(ai.enable_start_waiting)).toBeTruthy();
  expect(screen.queryByText(ai.enable_start_failed)).toBeNull();
});

it('names a known reason under a transcript start failure', async () => {
  const unavailable = vi.fn(async () => {
    throw refused('MEET_AI_NOT_CONFIGURED', 503);
  });
  fireEvent.click(await startTranscript(unavailable));
  expect(await screen.findByText(ai.enable_start_failed)).toBeTruthy();
  expect(screen.getByText(ai.failure_unavailable)).toBeTruthy();
});

it('leaves the host choice alone when no action continues after Mira is on', async () => {
  show();
  await waitFor(() => expect(opener).not.toBeNull());
  act(() => opener?.({ meetingId: MEETING_ID, reason: 'room' }));
  fireEvent.click(
    await screen.findByRole('button', { name: consent.host_turn_on })
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.calls).toEqual(['accept']);
  expect(screen.queryByText(consent.room_notice)).toBeNull();
});

it('leaves the host choice to them for a continued action that does not ask for it', async () => {
  // A refused chat retry continues after room Mira is on; it never turns
  // the asker's own Mira on.
  const retry = vi.fn(async () => undefined);
  show();
  await waitFor(() => expect(opener).not.toBeNull());
  act(() =>
    opener?.({ meetingId: MEETING_ID, reason: 'room', onEnabled: retry })
  );
  fireEvent.click(
    await screen.findByRole('button', { name: ai.enable_confirm })
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.calls).toEqual(['accept']);
  expect(api.setChoice).not.toHaveBeenCalled();
  expect(retry).toHaveBeenCalledOnce();
});

it.each([
  ['the meeting uses the tick-box flow', { uxV2: false, accountFlow: true }],
  ['the room has no account flow', { uxV2: true, accountFlow: false }],
])(
  'hands the host choice to the Mira control when %s',
  async (_label, { uxV2, accountFlow }) => {
    room.accountFlow = accountFlow;
    const handoff = vi.fn();
    const action = await startTranscript(start, {
      uxV2,
      onSelfNeeded: handoff,
    });
    // The dialog records no tick-box choice, so it shows no such promise.
    expect(screen.queryByText(ai.enable_self_note)).toBeNull();
    fireEvent.click(action);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.calls).toEqual(['accept']);
    expect(api.setChoice).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(handoff).toHaveBeenCalledOnce();
  }
);
