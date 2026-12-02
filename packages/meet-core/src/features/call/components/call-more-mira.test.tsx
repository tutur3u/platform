// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import type { MiraRoomVoiceController } from '../hooks/use-mira-room-voice';
import { CallMoreMenu } from './call-more-menu';

const voiceContext = vi.hoisted(() => ({
  current: null as MiraRoomVoiceController | null,
}));
vi.mock('../hooks/use-mira-room-voice', async (load) => ({
  ...(await load<typeof import('../hooks/use-mira-room-voice')>()),
  useMiraRoomVoiceContext: () => voiceContext.current,
}));

afterEach(() => {
  cleanup();
  voiceContext.current = null;
});

const copy = messages.meet.call.miraVoice;
const groupName = messages.meet.call.more_groups.mira;

function controller(
  patch: Partial<MiraRoomVoiceController> = {}
): MiraRoomVoiceController {
  return {
    meetingId: 'room',
    available: true,
    loaded: true,
    voice: {
      id: 'voice-1',
      expiresAt: 2_000_000_000_000,
      mode: 'addressed',
      muted: false,
      speaking: false,
    },
    canManage: true,
    consented: false,
    hasSourceSlot: false,
    sourceCapacityReached: false,
    busy: false,
    blockedError: null,
    invite: vi.fn(),
    remove: vi.fn(),
    toggleMute: vi.fn(),
    toggleMode: vi.fn(),
    toggleConsent: vi.fn(),
    retry: vi.fn(),
    ...patch,
  };
}

function openMenu(locale: 'en' | 'vi' = 'en') {
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? messages : viMessages}
    >
      <TooltipProvider>
        <CallMoreMenu phone={{ chat: null, hand: null }} />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  const strings = locale === 'en' ? messages : viMessages;
  fireEvent.click(
    screen.getByRole('button', { name: strings.meet.call.more_actions })
  );
}

it('pauses and removes a live Mira from the More menu', () => {
  const live = controller();
  voiceContext.current = live;
  openMenu();
  const group = within(screen.getByRole('group', { name: groupName }));
  expect(
    group.getAllByRole('button').map((row) => row.getAttribute('aria-label'))
  ).toEqual([copy.pause, copy.remove]);
  expect(
    group.getByRole('button', { name: copy.pause }).getAttribute('aria-pressed')
  ).toBe('false');
  fireEvent.click(group.getByRole('button', { name: copy.pause }));
  expect(live.toggleMute).toHaveBeenCalledOnce();
  // The row closes the menu; open it again for Remove.
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.more_actions })
  );
  fireEvent.click(
    within(screen.getByRole('group', { name: groupName })).getByRole('button', {
      name: copy.remove,
    })
  );
  expect(live.remove).toHaveBeenCalledOnce();
  expect(live.invite).not.toHaveBeenCalled();
});

it('offers Resume with the paused note while Mira is paused', () => {
  const paused = controller({
    voice: {
      id: 'voice-1',
      expiresAt: 2_000_000_000_000,
      mode: 'addressed',
      muted: true,
      speaking: false,
    },
  });
  voiceContext.current = paused;
  openMenu();
  const group = within(screen.getByRole('group', { name: groupName }));
  const resume = group.getByRole('button', { name: copy.resume });
  expect(resume.getAttribute('aria-pressed')).toBe('true');
  expect(group.getByText(copy.paused)).toBeTruthy();
  expect(group.queryByRole('button', { name: copy.pause })).toBeNull();
  fireEvent.click(resume);
  expect(paused.toggleMute).toHaveBeenCalledOnce();
});

it('adds Mira to a running call when she is not in it', () => {
  const absent = controller({ voice: null });
  voiceContext.current = absent;
  openMenu('vi');
  const vi_ = viMessages.meet.call;
  const group = within(
    screen.getByRole('group', { name: vi_.more_groups.mira })
  );
  fireEvent.click(group.getByRole('button', { name: vi_.miraVoice.invite }));
  expect(absent.invite).toHaveBeenCalledExactlyOnceWith('addressed');
  expect(
    group.queryByRole('button', { name: vi_.miraVoice.remove })
  ).toBeNull();
});

it('hides the Mira group from people who cannot manage Mira', () => {
  for (const patch of [
    { canManage: false },
    { available: false },
    { loaded: false },
  ]) {
    voiceContext.current = controller(patch);
    openMenu();
    expect(screen.queryByRole('group', { name: groupName })).toBeNull();
    cleanup();
  }
  voiceContext.current = null;
  openMenu();
  expect(screen.queryByRole('group', { name: groupName })).toBeNull();
});
