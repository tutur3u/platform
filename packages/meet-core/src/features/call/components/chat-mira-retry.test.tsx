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
import type { MeetAiState, RoomMiraConsent } from '@tuturuuu/internal-api';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { ConversationPanel } from './conversation-panel';
import { CallPanelOwnerContext } from './resizable-call-panel';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const f = vi.hoisted(() => ({
  ask: vi.fn(),
  listReviews: vi.fn(),
  readRoom: vi.fn(),
  acceptRoom: vi.fn(),
  readAudience: vi.fn(),
  updateAudience: vi.fn(),
  visibleWorkspaces: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: f.readAudience,
  updateMiraAudienceAttestation: f.updateAudience,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  listMeetAssistantReviews: f.listReviews,
  askMeetAssistant: f.ask,
  askPersonalMeetAssistant: vi.fn(),
  discardMeetChatFile: vi.fn(async () => undefined),
  readMeetChatFile: vi.fn(),
  uploadMeetChatFile: vi.fn(),
  readRoomMiraConsent: f.readRoom,
  acceptRoomMira: f.acceptRoom,
  confirmMeetMiraAccount: vi.fn(),
  readMeetTranscriptConsent: vi.fn(async () => ({})),
  reportRoomMiraMinor: vi.fn(),
  setMeetTranscriptChoice: vi.fn(),
  setRoomMiraChoice: vi.fn(),
  turnOffRoomMira: vi.fn(),
}));
vi.mock('@tuturuuu/ui/hooks/use-visible-workspaces', () => ({
  useVisibleWorkspaces: (enabled = true) => f.visibleWorkspaces(enabled),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));
vi.mock('./mira-profile', () => ({
  MiraAvatar: () => null,
  MiraProfile: () => null,
}));
vi.mock('./assistant-private-review', () => ({
  AssistantPrivateReview: () => null,
}));
vi.mock('./personal-chat', () => ({
  PersonalChat: () => <div>Private</div>,
}));

import { clearMiraEnableRequest } from '../../live-assistant/mira-enable-request';
import { roomMiraConsentKey } from './room-mira-key';

const call = messages.meet.call;
const refusal = messages.meet.ai_refusal;
const adults = messages.meet.mira_adults;

import {
  accountId,
  meetingId,
  renderRoom,
  roomAcceptedPendingChoice,
  roomOn,
  wsId,
} from './chat-mira-retry-view';

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  f.listReviews.mockResolvedValue([]);
  f.visibleWorkspaces.mockImplementation((enabled: boolean) => ({
    data: enabled
      ? [{ id: 'personal-ws', personal: true, access_type: 'member' }]
      : undefined,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }));
  f.readRoom.mockResolvedValue({ available: false });
  f.readAudience.mockResolvedValue({
    attested: false,
    attestedAt: null,
    attestedByCurrentUser: false,
    canEdit: true,
  });
  f.updateAudience.mockResolvedValue({
    attested: true,
    attestedAt: '2026-12-01T12:00:00.000Z',
    attestedByCurrentUser: true,
    canEdit: true,
  });
});

afterEach(() => {
  cleanup();
  clearMiraEnableRequest();
});

it('re-POSTs the original refused prompt once after owner accepts terms and Mira turns on, with real workspace scope', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  f.ask
    .mockRejectedValueOnce(
      Object.assign(new Error('Terms required'), {
        status: 403,
        code: 'terms_required',
        meetAiRefusal: { code: 'terms_required', viewerIsOwner: true },
      })
    )
    .mockResolvedValueOnce({ ok: true });

  renderRoom({
    client,
    messageId: 'refused-owner-msg',
    withDialog: true,
    aiState: { available: true } as unknown as MeetAiState,
  });
  await waitFor(() => expect(f.readRoom).toHaveBeenCalled());

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira summarize this call' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));

  const acceptBtn = await screen.findByRole('button', {
    name: refusal.accept_terms,
  });
  expect(f.ask).toHaveBeenCalledTimes(1);
  expect(f.ask).toHaveBeenLastCalledWith(
    meetingId,
    'refused-owner-msg',
    expect.any(String),
    undefined
  );

  // After owner accepts terms, room becomes available -> acceptRoom sets acceptance
  // with choice: null until the owner turns Mira on, then choice becomes 'on'.
  f.readRoom.mockResolvedValue({
    available: true,
    acceptance: null,
    canAccept: true,
    accountConfirmation: 'confirmed',
    choice: null,
    lastChoice: null,
  });
  f.acceptRoom.mockResolvedValue(roomAcceptedPendingChoice(1));

  fireEvent.click(acceptBtn);
  const checkbox = await screen.findByRole('checkbox', { name: adults.toggle });
  fireEvent.click(checkbox);
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.ai.enable_confirm })
  );

  await waitFor(() => expect(f.updateAudience).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(f.acceptRoom).toHaveBeenCalledTimes(1));

  // The owner turns Mira on for themselves, so Mira is fully ON.
  f.readRoom.mockResolvedValue(roomOn(1));
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), roomOn(1));
  });

  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('refused-owner-msg');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());

  // A second admin acceptance revision must not re-POST the same message id again.
  f.readRoom.mockResolvedValue(roomOn(2));
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), roomOn(2));
  });
  await act(async () => {});
  expect(f.ask).toHaveBeenCalledTimes(2);
});

it('re-POSTs a member refused prompt once when another owner turns Mira on and does not duplicate on second accept', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  f.ask
    .mockRejectedValueOnce(
      Object.assign(new Error('Terms required'), {
        status: 403,
        code: 'terms_required',
        meetAiRefusal: { code: 'terms_required', viewerIsOwner: false },
      })
    )
    .mockResolvedValueOnce({ ok: true });

  renderRoom({
    client,
    messageId: 'refused-member-msg',
    withDialog: true,
    canManage: false,
    aiState: { available: true } as unknown as MeetAiState,
  });
  await waitFor(() => expect(f.readRoom).toHaveBeenCalled());

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira what did we decide?' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));

  expect(
    await screen.findByRole('button', { name: refusal.request_fix })
  ).toBeTruthy();
  expect(f.ask).toHaveBeenCalledTimes(1);

  // Another participant (owner) accepts terms and turns Mira on for the room.
  f.readRoom.mockResolvedValue(roomOn(1));
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), roomOn(1));
  });

  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('refused-member-msg');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());

  // Second admin accept / refetch must stay idempotent.
  f.readRoom.mockResolvedValue(roomOn(2));
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), roomOn(2));
  });
  await act(async () => {});
  expect(f.ask).toHaveBeenCalledTimes(2);
});

it('re-POSTs the same message id on Retry with real workspace scope and surfaces a real error if it fails again', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  f.readRoom.mockResolvedValue(roomOn(1));
  f.ask
    .mockRejectedValueOnce(
      Object.assign(new Error('Temporary upstream error'), {
        status: 503,
        code: 'temporary_error_retry',
        meetAiRefusal: { code: 'temporary_error_retry' },
      })
    )
    .mockRejectedValueOnce(
      Object.assign(new Error('Out of credits'), {
        status: 402,
        code: 'out_of_credits',
        meetAiRefusal: {
          code: 'out_of_credits',
          viewerCanManageCredits: false,
        },
      })
    );

  renderRoom({ client, messageId: 'retry-real-scope-msg' });
  await waitFor(() => expect(f.readRoom).toHaveBeenCalled());

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira summarize action items' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));

  const retryBtn = await screen.findByRole('button', { name: refusal.retry });
  expect(screen.getByRole('alert').textContent).toContain(
    refusal.temporary_error_retry
  );
  expect(f.ask).toHaveBeenCalledTimes(1);

  // Clicking Retry MUST actually re-POST /assistant with the same messageId
  // and surface the real 402 error instead of failing workspace-scope check.
  fireEvent.click(retryBtn);
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('retry-real-scope-msg');
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain(
      refusal.out_of_credits_member
    )
  );
});

it('re-POSTs on Retry and clears the alert when the retry succeeds with real workspace scope', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  f.readRoom.mockResolvedValue(roomOn(1));
  f.ask
    .mockRejectedValueOnce(
      Object.assign(new Error('Temporary outage'), {
        status: 503,
        code: 'temporary_error_retry',
        meetAiRefusal: { code: 'temporary_error_retry' },
      })
    )
    .mockResolvedValueOnce({ ok: true });

  renderRoom({ client, messageId: 'retry-success-msg' });
  await waitFor(() => expect(f.readRoom).toHaveBeenCalled());

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira hello' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));

  fireEvent.click(await screen.findByRole('button', { name: refusal.retry }));
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('retry-success-msg');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('does not auto-repost a refused message id again after a reload already ran it', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  sessionStorage.setItem(
    `meet-mira-auto-rerun:${meetingId}:self-user:already-reran-msg`,
    '1'
  );
  f.ask.mockRejectedValueOnce(
    Object.assign(new Error('Terms required'), {
      status: 403,
      code: 'terms_required',
      meetAiRefusal: { code: 'terms_required', viewerIsOwner: false },
    })
  );

  renderRoom({ client, messageId: 'already-reran-msg' });
  await waitFor(() => expect(f.readRoom).toHaveBeenCalled());

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira recap' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));
  await screen.findByRole('alert');
  expect(f.ask).toHaveBeenCalledTimes(1);

  // Turning Mira on must not re-POST a message id already auto-retried before reload.
  f.readRoom.mockResolvedValue(roomOn(1));
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), roomOn(1));
  });
  await act(async () => {});
  expect(f.ask).toHaveBeenCalledTimes(1);
});

it('re-POSTs once when owner accepts through MiraWorkspaceOff fallback (viewerIsOwner omitted)', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  f.ask
    .mockRejectedValueOnce(
      Object.assign(new Error('Workspace terms needed'), {
        status: 403,
        code: 'MIRA_WORKSPACE_UNAVAILABLE',
      })
    )
    .mockResolvedValueOnce({ ok: true });

  renderRoom({
    client,
    messageId: 'fallback-owner-msg',
    withDialog: true,
    aiState: { available: true } as unknown as MeetAiState,
  });
  await waitFor(() => expect(f.readRoom).toHaveBeenCalled());

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira draft notes' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));

  const allowBtn = await screen.findByRole('button', { name: adults.allow });
  f.readRoom.mockResolvedValue({
    available: true,
    acceptance: null,
    canAccept: true,
    accountConfirmation: 'confirmed',
    choice: null,
    lastChoice: null,
  });
  f.acceptRoom.mockResolvedValue(roomOn(1));

  fireEvent.click(allowBtn);
  fireEvent.click(await screen.findByRole('checkbox', { name: adults.toggle }));
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.ai.enable_confirm })
  );

  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('fallback-owner-msg');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('does not fire a premature auto-repost or burn the dedupe token against a stale ready roomMira cache', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const staleReady = roomOn(1);
  client.setQueryData(roomMiraConsentKey(meetingId), staleReady);
  // Simulate slow invalidation refetch while Mira has been turned off server-side.
  let resolveRefetch: ((value: RoomMiraConsent) => void) | undefined;
  f.readRoom.mockImplementation(
    () =>
      new Promise<RoomMiraConsent>((resolve) => {
        resolveRefetch = resolve;
      })
  );
  f.ask
    .mockRejectedValueOnce(
      Object.assign(new Error('Terms required'), {
        status: 403,
        code: 'terms_required',
        meetAiRefusal: { code: 'terms_required', viewerIsOwner: false },
      })
    )
    .mockResolvedValueOnce({ ok: true });

  renderRoom({ client, messageId: 'stale-cache-msg' });

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira summarize after revoke' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));

  await screen.findByRole('alert');
  await act(async () => {});
  // Must NOT have fired a premature second POST while cache is still stale.
  expect(f.ask).toHaveBeenCalledTimes(1);

  // Refetch settles confirming Mira is off.
  act(() => {
    resolveRefetch?.({ available: false } as unknown as RoomMiraConsent);
  });
  await waitFor(() =>
    expect(client.getQueryData(roomMiraConsentKey(meetingId))).toEqual({
      available: false,
    })
  );
  expect(f.ask).toHaveBeenCalledTimes(1);

  // Now Mira genuinely turns back on -> original refused prompt re-POSTs once!
  const freshReady = roomOn(2);
  f.readRoom.mockResolvedValue(freshReady);
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), freshReady);
  });
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('stale-cache-msg');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('re-POSTs once even when miraReady flips true while review invalidation in finally is still pending', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let resolveReviews: ((value: unknown[]) => void) | undefined;
  f.listReviews
    .mockResolvedValueOnce([])
    .mockImplementationOnce(
      () =>
        new Promise<unknown[]>((resolve) => {
          resolveReviews = resolve;
        })
    )
    .mockResolvedValue([]);
  f.ask
    .mockRejectedValueOnce(
      Object.assign(new Error('Terms required'), {
        status: 403,
        code: 'terms_required',
        meetAiRefusal: { code: 'terms_required', viewerIsOwner: false },
      })
    )
    .mockResolvedValueOnce({ ok: true });

  renderRoom({ client, messageId: 'review-race-msg' });
  await waitFor(() => expect(f.readRoom).toHaveBeenCalled());
  await waitFor(() => expect(f.listReviews).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira summarize during invalidation' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));

  // Wait until catch has set notice and finally is awaiting review invalidation.
  await waitFor(() => expect(f.listReviews).toHaveBeenCalledTimes(2));
  expect(f.ask).toHaveBeenCalledTimes(1);

  // Flip Mira to ready BEFORE the review invalidation promise resolves.
  const ready = roomOn(1);
  f.readRoom.mockResolvedValue(ready);
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), ready);
  });
  await act(async () => {});
  expect(f.ask).toHaveBeenCalledTimes(1);

  // Now finish the review invalidation -> effect must re-run when thinking clears.
  act(() => {
    resolveReviews?.([]);
  });
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('review-race-msg');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('allows a new ask immediately after switching meetingId while an older ask is still in flight without clobbering new-scope state', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  f.readRoom.mockResolvedValue(roomOn(1));
  let rejectFirstAsk: ((reason?: unknown) => void) | undefined;
  let resolveSecondAsk: ((value: unknown) => void) | undefined;
  f.ask
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectFirstAsk = reject;
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecondAsk = resolve;
        })
    );

  const onSendChatA = vi.fn(async () => ({ id: 'msg-room-a' }));
  const onSendChatB = vi.fn(async () => ({ id: 'msg-room-b' }));
  const renderPanel = (id: string, onSendChat: typeof onSendChatA) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <WorkspaceVisibilityProvider actorId={accountId}>
          <CallPanelOwnerContext.Provider value={accountId}>
            <ConversationPanel
              solo={false}
              chat={[]}
              onSendChat={onSendChat}
              selfUserId="self-user"
              accountId={accountId}
              meetingId={id}
              wsId={wsId}
            />
          </CallPanelOwnerContext.Provider>
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(renderPanel('meeting-a', onSendChatA));

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira old meeting question' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(1));
  expect(f.ask.mock.calls[0]?.[0]).toBe('meeting-a');

  // Switch to meeting-b while meeting-a's ask is still pending.
  view.rerender(renderPanel('meeting-b', onSendChatB));

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira new meeting question' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[0]).toBe('meeting-b');
  expect(f.ask.mock.calls[1]?.[1]).toBe('msg-room-b');
  expect(screen.getByText(call.miraEverywhere.typing)).toBeTruthy();

  // Rejecting the old meeting-a request must not clobber meeting-b's thinking or alert state.
  act(() => {
    rejectFirstAsk?.(new Error('Old room failure'));
  });
  await act(async () => {});
  expect(screen.getByText(call.miraEverywhere.typing)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();

  // Completing meeting-b clears thinking cleanly.
  act(() => {
    resolveSecondAsk?.({ ok: true });
  });
  await waitFor(() =>
    expect(screen.queryByText(call.miraEverywhere.typing)).toBeNull()
  );
});

it('reposts both refused message IDs once after the room panel remounts', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const refusal = Object.assign(new Error('Workspace terms needed'), {
    status: 403,
    code: 'MIRA_WORKSPACE_UNAVAILABLE',
  });
  f.ask
    .mockRejectedValueOnce(refusal)
    .mockRejectedValueOnce(refusal)
    .mockResolvedValue({ ok: true });
  const { onSendChat } = renderRoom({ client, messageId: 'second' });
  onSendChat.mockResolvedValueOnce({ id: 'first' });

  const send = () => {
    fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
      target: { value: '@mira recap' },
    });
    fireEvent.click(screen.getByRole('button', { name: call.send }));
  };
  send();
  await screen.findByRole('alert');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: call.send })).toBeDefined()
  );
  send();
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  await screen.findByRole('alert');

  const toggle = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Toggle room panel' }));
  toggle();
  expect(screen.queryByRole('textbox', { name: call.chat })).toBeNull();
  f.readRoom.mockResolvedValue(roomOn());
  toggle();
  await waitFor(() =>
    expect(f.ask.mock.calls.map((args) => args[1])).toEqual([
      'first',
      'second',
      'first',
      'second',
    ])
  );
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), roomOn(2));
  });
  await act(async () => {});
  expect(f.ask).toHaveBeenCalledTimes(4);
});

it('keeps a refusal received after the room panel has remounted', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let refuse!: (error: Error) => void;
  f.ask
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          refuse = reject;
        })
    )
    .mockResolvedValue({ ok: true });
  renderRoom({ client, messageId: 'in-flight-refusal' });

  fireEvent.change(screen.getByRole('textbox', { name: call.chat }), {
    target: { value: '@mira recap' },
  });
  fireEvent.click(screen.getByRole('button', { name: call.send }));
  await waitFor(() => expect(f.ask).toHaveBeenCalledOnce());
  const toggle = screen.getByRole('button', { name: 'Toggle room panel' });
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  refuse(
    Object.assign(new Error('Workspace terms needed'), {
      status: 403,
      code: 'MIRA_WORKSPACE_UNAVAILABLE',
    })
  );
  await screen.findByRole('alert');

  f.readRoom.mockResolvedValue(roomOn());
  act(() => {
    client.setQueryData(roomMiraConsentKey(meetingId), roomOn());
  });
  await waitFor(() => expect(f.ask).toHaveBeenCalledTimes(2));
  expect(f.ask.mock.calls[1]?.[1]).toBe('in-flight-refusal');
});
