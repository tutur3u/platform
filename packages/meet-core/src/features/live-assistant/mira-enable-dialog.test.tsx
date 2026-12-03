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
import type { MeetAiState } from '@tuturuuu/internal-api';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../apps/meet/messages/vi.json';

const f = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  workspace: vi.fn(),
  confirmAccount: vi.fn(),
  readRoom: vi.fn(),
  accept: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  room: null as Record<string, unknown> | null,
}));
vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  getWorkspace: f.workspace,
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: f.read,
  updateMiraAudienceAttestation: f.update,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  confirmMeetMiraAccount: f.confirmAccount,
  readRoomMiraConsent: f.readRoom,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: f.success, error: f.error },
}));
vi.mock('../call/components/use-room-mira', () => ({
  useRoomMira: () => ({
    data: f.room?.available ? f.room : undefined,
    loading: false,
    available: !!f.room?.available,
    acceptance: { mutateAsync: f.accept },
  }),
}));

import { CallPanelOwnerContext } from '../call/components/resizable-call-panel';
import { roomMiraConsentKey } from '../call/components/room-mira-key';
import { MiraEnableDialog } from './mira-enable-dialog';
import {
  clearMiraEnableRequest,
  useMiraEnableOpener,
} from './mira-enable-request';

const copy = messages.meet.mira_adults;
const ai = messages.meet.ai;
const off = {
  attested: false,
  attestedAt: null,
  attestedByCurrentUser: false,
  canEdit: true,
};
const on = {
  attested: true,
  attestedAt: '2026-11-30T04:00:00.000Z',
  attestedByCurrentUser: true,
  canEdit: true,
};
const roomOff = {
  available: true,
  acceptance: null,
  canAccept: true,
  accountConfirmation: 'confirmed',
};
const blocked = {
  available: false,
  unavailableReason: 'audience',
} as unknown as MeetAiState;
const aiKey = ['meet-ai', 'synthetic-account', 'synthetic-ws', 'meeting-1'];
let opener: ReturnType<typeof useMiraEnableOpener> = null;
function Opener() {
  opener = useMiraEnableOpener();
  return null;
}

function show({
  data = blocked,
  canManage = true,
  locale = 'en',
}: { data?: MeetAiState; canManage?: boolean; locale?: 'en' | 'vi' } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(aiKey, data);
  if (f.room) client.setQueryData(roomMiraConsentKey('meeting-1'), f.room);
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? messages : vietnamese}
      >
        <WorkspaceVisibilityProvider actorId="synthetic-account">
          <CallPanelOwnerContext.Provider value="synthetic-account">
            <MiraEnableDialog
              wsId="synthetic-ws"
              meetingId="meeting-1"
              data={data}
              canManage={canManage}
            />
            <Opener />
          </CallPanelOwnerContext.Provider>
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return client;
}

const primary = (name: string) => screen.findByRole('button', { name });
const settled = (client: QueryClient) =>
  waitFor(() =>
    expect(
      client.getQueryState([
        'meet-mira-audience',
        'synthetic-account',
        'synthetic-ws',
      ])?.status
    ).toBe('success')
  );

beforeEach(() => {
  vi.resetAllMocks();
  window.sessionStorage.clear();
  // In production the room reports Mira unavailable until the workspace
  // accepts; the fresh read afterwards shows it off for the host.
  f.room = { available: false };
  f.readRoom.mockResolvedValue({ ...roomOff });
  f.workspace.mockResolvedValue({ creator_id: 'synthetic-account' });
  f.read.mockResolvedValue(off);
  f.update.mockResolvedValue(on);
  f.accept.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  clearMiraEnableRequest();
});

it('lets a current admin accept in their own name after the same 18+ tick', async () => {
  f.read.mockResolvedValue({ ...off, editRole: 'admin' });
  show();
  const action = await primary(copy.allow_and_enable);
  expect(screen.getByText(copy.acting_as.admin)).toBeTruthy();
  expect((action as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(action);
  await waitFor(() =>
    expect(f.update).toHaveBeenCalledExactlyOnceWith(
      'synthetic-ws',
      true,
      undefined,
      { confirmedByCaller: true }
    )
  );
});

it('asks the owner host for the unticked 18+ declaration, then allows and turns Mira on', async () => {
  const client = show();
  const action = await primary(copy.allow_and_enable);
  const box = screen.getByRole('checkbox', { name: copy.toggle });
  expect(box.getAttribute('aria-checked')).toBe('false');
  expect((action as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('link', { name: 'Terms of Service' })).toBeTruthy();
  expect(screen.getByText(copy.processing)).toBeTruthy();
  fireEvent.click(box);
  expect((action as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(action);
  await waitFor(() => expect(f.accept).toHaveBeenCalledWith('accept'));
  expect(f.update).toHaveBeenCalledExactlyOnceWith(
    'synthetic-ws',
    true,
    undefined,
    { confirmedByCaller: true }
  );
  expect(f.update.mock.invocationCallOrder[0]).toBeLessThan(
    f.accept.mock.invocationCallOrder[0] ?? 0
  );
  await waitFor(() =>
    expect(client.getQueryState(aiKey)?.isInvalidated).toBe(true)
  );
  expect(f.success).toHaveBeenCalledWith(copy.allowed);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('asks an owner who is not the host only for the workspace step', async () => {
  f.room = null;
  show({ canManage: false });
  const action = await primary(copy.allow);
  fireEvent.click(screen.getByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(action);
  await waitFor(() => expect(f.update).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(f.accept).not.toHaveBeenCalled();
});

it('keeps the saved declaration and retries only the room step after it fails', async () => {
  f.accept.mockRejectedValueOnce(new Error('Synthetic room failure'));
  show();
  fireEvent.click(await screen.findByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(await primary(copy.allow_and_enable));
  expect(await screen.findByText(ai.enable_partial_failed)).toBeTruthy();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(f.success).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: copy.allow_and_enable }));
  await waitFor(() => expect(f.accept).toHaveBeenCalledTimes(2));
  expect(f.update).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('never accepts the room twice when the first acceptance took effect', async () => {
  // The acceptance reached the room but its response was lost.
  f.accept.mockRejectedValueOnce(new Error('Synthetic lost response'));
  show();
  fireEvent.click(await screen.findByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(await primary(copy.allow_and_enable));
  expect(await screen.findByText(ai.enable_partial_failed)).toBeTruthy();
  f.readRoom.mockResolvedValue({
    ...roomOff,
    acceptance: {
      revision: 1,
      acceptorName: 'Host',
      capabilities: [],
      acceptedAt: 0,
    },
  });
  fireEvent.click(screen.getByRole('button', { name: copy.allow_and_enable }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(f.accept).toHaveBeenCalledTimes(1);
});

it('reports a room that stays unavailable instead of claiming success', async () => {
  f.readRoom.mockResolvedValue({ available: false });
  show();
  fireEvent.click(await screen.findByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(await primary(copy.allow_and_enable));
  expect(await screen.findByText(ai.enable_partial_failed)).toBeTruthy();
  expect(f.accept).not.toHaveBeenCalled();
  expect(f.success).not.toHaveBeenCalled();
});

it('cannot be closed while it is turning Mira on', async () => {
  let finish: () => void = () => {};
  f.accept.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  show();
  fireEvent.click(await screen.findByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(await primary(copy.allow_and_enable));
  await waitFor(() => expect(f.accept).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBeTruthy();
  act(() => finish());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(window.sessionStorage.length).toBe(0);
});

it('closes fully when a request and the automatic prompt were both open', async () => {
  show();
  await primary(copy.allow_and_enable);
  act(() => opener?.({ reason: 'workspace' }));
  fireEvent.click(screen.getByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(await primary(copy.allow_and_enable));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByText(ai.enable_host_needed)).toBeNull();
});

it('ignores a request for another meeting', async () => {
  f.read.mockResolvedValue(on);
  show({ data: { available: true } as unknown as MeetAiState });
  await waitFor(() => expect(opener).toBeTruthy());
  act(() => opener?.({ meetingId: 'other', reason: 'room' }));
  await act(async () => {});
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => opener?.({ meetingId: 'meeting-1', reason: 'room' }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
});

it('never turns Mira on when the workspace save fails', async () => {
  f.update.mockRejectedValue(new Error('Synthetic save failure'));
  show();
  fireEvent.click(await screen.findByRole('checkbox', { name: copy.toggle }));
  fireEvent.click(screen.getByRole('button', { name: copy.allow_and_enable }));
  expect(await screen.findByText(ai.enable_failed)).toBeTruthy();
  expect(f.accept).not.toHaveBeenCalled();
});

it('confirms the host account before turning Mira on where the room asks', async () => {
  f.room = { ...roomOff, accountConfirmation: 'required' };
  f.readRoom.mockResolvedValue({ ...roomOff, accountConfirmation: 'required' });
  f.update.mockResolvedValue(on);
  f.confirmAccount.mockResolvedValue({ ...roomOff });
  f.read.mockResolvedValue(on);
  show({ data: { available: true } as unknown as MeetAiState });
  await waitFor(() => expect(opener).toBeTruthy());
  const started = vi.fn().mockResolvedValue(undefined);
  act(() => opener?.({ reason: 'room', onEnabled: started }));
  expect(
    await screen.findByText(messages.meet.mira_consent.account_statement)
  ).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(await primary(ai.enable_confirm));
  await waitFor(() => expect(started).toHaveBeenCalled());
  expect(f.confirmAccount.mock.invocationCallOrder[0]).toBeLessThan(
    f.accept.mock.invocationCallOrder[0] ?? 0
  );
  expect(f.update).not.toHaveBeenCalled();
});

it('tells a host who is not the owner, in Vietnamese, with no writes', async () => {
  f.read.mockResolvedValue({ ...off, canEdit: false, editRole: null });
  show({ locale: 'vi' });
  const vi_ = vietnamese.meet.mira_adults;
  expect(
    await screen.findByRole('dialog', { name: vi_.owner_needed_title })
  ).toBeTruthy();
  expect(screen.getByText(vi_.owner_needed)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: vi_.got_it }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(f.update).not.toHaveBeenCalled();
  expect(f.accept).not.toHaveBeenCalled();
});

it('declines the automatic prompt for the rest of the meeting without writing', async () => {
  show();
  fireEvent.click(await primary(copy.decline));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  cleanup();
  const client = show();
  await settled(client);
  await act(async () => {});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(f.update).not.toHaveBeenCalled();
});

it('stays closed for a participant who is neither owner nor host', async () => {
  f.read.mockResolvedValue({ ...off, canEdit: false, editRole: null });
  const client = show({ canManage: false });
  await settled(client);
  await act(async () => {});
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the consent title clear of the close button on phones', async () => {
  show();
  await primary(copy.allow_and_enable);
  const title = screen.getByRole('heading', {
    name: messages.meet.mira_adults.consent_title,
  });
  expect(title.parentElement?.className).toContain('max-sm:px-6');
});
