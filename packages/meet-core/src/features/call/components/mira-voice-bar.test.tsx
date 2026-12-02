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
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { MiraRoomVoiceProvider } from '../hooks/use-mira-room-voice';
import { MiraParticipantsRow, MiraVoiceBar } from './mira-voice-bar';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  control: vi.fn(),
  consent: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetRoomVoice: api.get,
  controlMeetRoomVoice: api.control,
  readRoomMiraConsent: api.consent,
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));

const copy = en.meet.call.miraVoice;
const voice = {
  id: 'voice-1',
  expiresAt: 2_000_000_000_000,
  mode: 'addressed' as const,
  muted: false,
  speaking: false,
};
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(state: Parameters<typeof MiraVoiceBar>[0]['state']) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en}>
        <MiraVoiceBar meetingId="room" state={state} available />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('lets a host invite Mira inline, and shows nothing to others while she is away', async () => {
  api.get.mockResolvedValue({ voice: null, consented: false, canManage: true });
  api.control.mockResolvedValue({ voice });
  show({ miraVoice: null });
  fireEvent.click(await screen.findByTestId('meet-mira-voice-invite'));
  await waitFor(() =>
    expect(api.control).toHaveBeenCalledWith('room', {
      action: 'invite',
      mode: 'addressed',
    })
  );
  cleanup();
  api.get.mockResolvedValue({
    voice: null,
    consented: false,
    canManage: false,
  });
  show({ miraVoice: null });
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.queryByTestId('meet-mira-voice-invite')).toBeNull();
});

it('shows inline status and consent toggle to a participant without host controls', async () => {
  api.get.mockResolvedValue({ voice, consented: false, canManage: false });
  api.control.mockResolvedValue({ voice });
  show({ miraVoice: voice });
  expect(await screen.findByTestId('meet-mira-voice-controls')).toBeTruthy();
  expect(screen.queryByRole('button', { name: copy.remove })).toBeNull();
  fireEvent.click(screen.getByTestId('meet-mira-voice-consent'));
  await waitFor(() =>
    expect(api.control).toHaveBeenCalledWith('room', {
      action: 'consent',
      sessionId: 'voice-1',
      allowed: true,
    })
  );
});

it('gives hosts mute and remove controls inside the inline voice section', async () => {
  api.get.mockResolvedValue({ voice, consented: true, canManage: true });
  api.control.mockResolvedValue({ voice: null });
  show({ miraVoice: voice });
  fireEvent.click(await screen.findByRole('button', { name: copy.remove }));
  await waitFor(() =>
    expect(api.control).toHaveBeenCalledWith('room', { action: 'remove' })
  );
  expect(screen.getByRole('button', { name: copy.stop_hearing })).toBeTruthy();
});

it('shows why a setting blocks Mira with its fix in place, and keeps the toast for other failures', async () => {
  const { toast } = await import('@tuturuuu/ui/sonner');
  api.get.mockResolvedValue({ voice, consented: false, canManage: false });
  api.control.mockRejectedValueOnce(
    Object.assign(new Error('refused'), {
      meetAiRefusal: { code: 'terms_required', viewerIsOwner: false },
    })
  );
  show({ miraVoice: voice });
  fireEvent.click(await screen.findByTestId('meet-mira-voice-consent'));
  await screen.findByText(en.meet.ai_refusal.terms_required_member);
  expect(toast.error).not.toHaveBeenCalled();

  api.control.mockRejectedValueOnce(new Error('network'));
  fireEvent.click(screen.getByTestId('meet-mira-voice-consent'));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.failed));
});

it('renders Mira cleanly inside the Participants panel with host pause/remove actions', async () => {
  api.consent.mockResolvedValue({ available: true });
  api.get.mockResolvedValue({ voice, consented: true, canManage: true });
  api.control.mockResolvedValue({ voice: { ...voice, muted: true } });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en}>
        <MiraRoomVoiceProvider
          meetingId="room"
          accountId="host"
          voice={{ ...voice, phase: 'thinking' }}
        >
          <MiraParticipantsRow miraActive canManage queryMatches />
        </MiraRoomVoiceProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  expect(await screen.findByTestId('participants-mira-row')).toBeTruthy();
  expect(screen.getByText(en.meet.live.tile_thinking_status)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: copy.pause }));
  await waitFor(() =>
    expect(api.control).toHaveBeenCalledWith('room', {
      action: 'mute',
      muted: true,
    })
  );
});

it('shows capacity instead of Hearing you for a consenting caller without a slot', async () => {
  const active = { ...voice, phase: 'hearing-you' as const, inputLevel: 60 };
  api.get.mockResolvedValue({
    voice: active,
    consented: true,
    hasSourceSlot: false,
    sourceCapacityReached: true,
    canManage: false,
  });
  show({ miraVoice: active });
  expect(await screen.findByText(copy.source_capacity)).toBeTruthy();
  expect(screen.queryByText(en.meet.live.tile_hearing_status)).toBeNull();
  expect(screen.getByRole('button', { name: copy.stop_hearing })).toBeTruthy();
});

it('uses the daily-limit copy instead of the generic retry toast', async () => {
  const { toast } = await import('@tuturuuu/ui/sonner');
  api.get.mockResolvedValue({ voice: null, consented: false, canManage: true });
  api.control.mockRejectedValueOnce(
    Object.assign(new Error('rate limited'), {
      code: 'MIRA_ROOM_VOICE_DAILY_LIMIT',
    })
  );
  show({ miraVoice: null });
  fireEvent.click(await screen.findByTestId('meet-mira-voice-invite'));
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(copy.daily_limit)
  );
  expect(toast.error).not.toHaveBeenCalledWith(copy.failed);
});

it('keeps the People-panel invite button whole however narrow the panel is', async () => {
  api.consent.mockResolvedValue({ available: true });
  api.get.mockResolvedValue({ voice: null, consented: false, canManage: true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en}>
        <MiraRoomVoiceProvider meetingId="room" accountId="host" voice={null}>
          <MiraParticipantsRow miraActive={false} canManage queryMatches />
        </MiraRoomVoiceProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const card = await screen.findByTestId('participants-mira-invite');
  const classes = (element: Element | null) =>
    (element?.getAttribute('class') ?? '').split(/\s+/);
  expect(classes(card)).toEqual(expect.arrayContaining(['flex', 'min-w-0']));
  const hint = screen.getByText(copy.invite_hint);
  // The text column gives way (and the hint wraps) instead of the button.
  expect(classes(hint.parentElement)).toEqual(
    expect.arrayContaining(['min-w-0', 'flex-1'])
  );
  expect(classes(hint)).toContain('line-clamp-2');
  // `block` would override the clamp's -webkit-box display and disable it.
  expect(classes(hint)).not.toContain('block');
  const invite = screen.getByRole('button', { name: copy.invite });
  expect(invite.parentElement).toBe(card);
  expect(classes(invite)).toContain('shrink-0');
  expect(classes(card.firstElementChild)).toContain('shrink-0');
});

it('tells the room once when the reopen limit ends Mira', async () => {
  api.consent.mockResolvedValue({ available: true });
  api.get.mockResolvedValue({ voice: null, consented: true, canManage: true });
  const client = new QueryClient();
  const frame = (endNotice?: { reason: 'reopen-limit'; at: number }) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={en}>
        <MiraRoomVoiceProvider
          meetingId="room"
          accountId="host"
          voice={null}
          endNotice={endNotice}
        >
          <span>call</span>
        </MiraRoomVoiceProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  // A notice that predates this mount is old news, not a new ending.
  const view = render(frame({ reason: 'reopen-limit', at: 1 }));
  expect(toast.info).not.toHaveBeenCalled();
  view.rerender(frame({ reason: 'reopen-limit', at: 2 }));
  expect(toast.info).toHaveBeenCalledExactlyOnceWith(copy.ended_reopen_limit);
  view.rerender(frame({ reason: 'reopen-limit', at: 2 }));
  expect(toast.info).toHaveBeenCalledOnce();
});
