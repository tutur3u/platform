// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  type MiraRoomVoiceController,
  resolveMiraVoicePhase,
} from '../hooks/use-mira-room-voice';
import { MiraParticipant, type MiraParticipantState } from './mira-participant';

vi.mock('./mira-profile', () => ({ MiraAvatar: () => <span /> }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it('shows an AI participant with speaking feedback, pinning and the shared chat entrypoint', () => {
  vi.useFakeTimers();
  const onFocus = vi.fn(),
    onChat = vi.fn();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MiraParticipant
        sessionId="live"
        focused={false}
        onFocus={onFocus}
        onChat={onChat}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(messages.meet.live.tile_footer)).toBeTruthy();
  act(() => {
    window.dispatchEvent(
      new CustomEvent('meet:assistant-audio', {
        detail: { message: { type: 'assistant.audio', sessionId: 'live' } },
      })
    );
  });
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.live.tile_speaking_status
  );
  act(() => vi.advanceTimersByTime(1200));
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.live.tile_listening_status
  );
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.live.pin_mira })
  );
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.live.tile_open_chat })
  );
  expect(onFocus).toHaveBeenCalledOnce();
  expect(onChat).toHaveBeenCalledOnce();
});

it('shows no 18+ badge on the chat entrypoint', () => {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MiraParticipant focused={false} onFocus={vi.fn()} onChat={vi.fn()} />
    </NextIntlClientProvider>
  );
  const chat = screen.getByRole('button', {
    name: messages.meet.live.tile_open_chat,
  });
  expect(chat.textContent).toBe(messages.meet.live.tile_open_chat);
  expect(chat.getAttribute('aria-describedby')).toBeNull();
});

it.each([
  ['listening', 'Mira • Live', 'Listening'],
  ['speaking', 'Mira • Live', 'Speaking'],
  ['chat', 'Mira • Chat', 'Typing in Room Chat'],
] satisfies [MiraParticipantState, string, string][])(
  'renders the %s tile with a caption and no required animation',
  (state, label, status) => {
    const { container } = render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <MiraParticipant
          sessionId="live"
          focused
          state={state}
          caption="Current response preview"
          onFocus={vi.fn()}
          onChat={vi.fn()}
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(status);
    expect(screen.getByText('Current response preview')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'Pin Mira' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      container.querySelectorAll('[class*="motion-reduce:animate-none"]').length
    ).toBeGreaterThanOrEqual(state === 'chat' ? 0 : 3);
  }
);

it('shows live hearing reactivity, thinking and muted states plus simple room-voice controls', () => {
  const toggleConsent = vi.fn();
  const toggleMute = vi.fn();
  const remove = vi.fn();
  const controller: MiraRoomVoiceController = {
    meetingId: 'room',
    available: true,
    loaded: true,
    voice: {
      id: 'voice-1',
      expiresAt: 2_000_000_000_000,
      mode: 'addressed',
      muted: false,
      speaking: false,
      phase: 'hearing-you',
      inputLevel: 65,
    },
    canManage: true,
    consented: true,
    hasSourceSlot: true,
    sourceCapacityReached: false,
    busy: false,
    blockedError: null,
    invite: vi.fn(),
    remove,
    toggleMute,
    toggleMode: vi.fn(),
    toggleConsent,
    retry: vi.fn(),
  };
  const { rerender } = render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MiraParticipant
        sessionId="voice-1"
        focused={false}
        state="hearing-you"
        roomVoice={{ controller, hasLocalSlot: true, micOn: true, level: 65 }}
        onFocus={vi.fn()}
        onChat={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.live.tile_hearing_status
  );
  expect(
    document
      .querySelector('[data-slot="mira-orb"]')
      ?.getAttribute('data-hearing')
  ).toBe('active');
  expect(screen.getByText(messages.meet.live.tile_hearing_hint)).toBeTruthy();

  fireEvent.click(screen.getByTestId('meet-mira-voice-consent'));
  expect(toggleConsent).toHaveBeenCalledOnce();
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.miraVoice.mute })
  );
  expect(toggleMute).toHaveBeenCalledOnce();
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.miraVoice.remove })
  );
  expect(remove).toHaveBeenCalledOnce();

  rerender(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MiraParticipant
        sessionId="voice-1"
        focused={false}
        state="thinking"
        roomVoice={{ controller, hasLocalSlot: true, micOn: true, level: 0 }}
        onFocus={vi.fn()}
        onChat={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.live.tile_thinking_status
  );
});

it('resolves room-voice phases across muted, speaking, thinking, hearing-you and listening', () => {
  const base = {
    id: 'v1',
    expiresAt: 1,
    mode: 'addressed' as const,
    muted: false,
    speaking: false,
  };
  expect(resolveMiraVoicePhase({ ...base, muted: true })).toBe('muted');
  expect(resolveMiraVoicePhase({ ...base, speaking: true })).toBe('speaking');
  expect(resolveMiraVoicePhase({ ...base, phase: 'thinking' })).toBe(
    'thinking'
  );
  expect(resolveMiraVoicePhase({ ...base, phase: 'hearing-you' })).toBe(
    'hearing-you'
  );
  expect(resolveMiraVoicePhase({ ...base, inputLevel: 30 })).toBe(
    'hearing-you'
  );
  expect(resolveMiraVoicePhase(base, { localHearing: true })).toBe(
    'hearing-you'
  );
  expect(resolveMiraVoicePhase(base)).toBe('listening');
});
