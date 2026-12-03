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
    screen.getByRole('button', { name: messages.meet.call.miraVoice.pause })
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

it('shows the room-wide paused state on the tile with a Resume control', () => {
  const toggleMute = vi.fn();
  const controller: MiraRoomVoiceController = {
    meetingId: 'room',
    available: true,
    loaded: true,
    voice: {
      id: 'voice-1',
      expiresAt: 2_000_000_000_000,
      mode: 'proactive',
      muted: true,
      speaking: false,
    },
    canManage: true,
    consented: true,
    hasSourceSlot: false,
    sourceCapacityReached: false,
    busy: false,
    blockedError: null,
    invite: vi.fn(),
    remove: vi.fn(),
    toggleMute,
    toggleMode: vi.fn(),
    toggleConsent: vi.fn(),
    retry: vi.fn(),
  };
  const renderTile = (canManage: boolean) =>
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <MiraParticipant
          sessionId="voice-1"
          focused={false}
          state="muted"
          roomVoice={{
            controller: { ...controller, canManage },
            hasLocalSlot: false,
            micOn: true,
            level: 0,
          }}
          onFocus={vi.fn()}
          onChat={vi.fn()}
        />
      </NextIntlClientProvider>
    );
  renderTile(true);
  expect(
    screen.getByTestId('participant-mira').getAttribute('data-mira-state')
  ).toBe('muted');
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.live.tile_muted_status
  );
  expect(
    screen.getByText(messages.meet.call.miraVoice.paused_hint)
  ).toBeTruthy();
  // A paused Mira does not show the proactive badge or the hearing hint.
  expect(
    screen.queryByText(messages.meet.call.miraVoice.mode.proactive)
  ).toBeNull();
  const resume = screen.getByTestId('meet-mira-tile-pause');
  expect(resume.getAttribute('aria-label')).toBe(
    messages.meet.call.miraVoice.resume
  );
  expect(resume.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(resume);
  expect(toggleMute).toHaveBeenCalledOnce();
  cleanup();
  // Everyone sees the paused state; only managers get the control.
  renderTile(false);
  expect(
    screen.getByText(messages.meet.call.miraVoice.paused_hint)
  ).toBeTruthy();
  expect(screen.queryByTestId('meet-mira-tile-pause')).toBeNull();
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
  const hearing = { ...base, phase: 'hearing-you', hearingSelf: true } as const;
  expect(resolveMiraVoicePhase(hearing)).toBe('hearing-you');
  expect(resolveMiraVoicePhase(hearing, { canHear: false })).toBe('listening');
  expect(resolveMiraVoicePhase({ ...base, phase: 'hearing-you' })).toBe(
    'listening'
  );
  expect(resolveMiraVoicePhase({ ...base, inputLevel: 30 })).toBe('listening');
  expect(
    resolveMiraVoicePhase({ ...base, phase: 'listening', inputLevel: 30 })
  ).toBe('listening');
  expect(resolveMiraVoicePhase(base)).toBe('listening');
});

it('lays the tile out for rail widths: icon actions, wrapped controls and no squeezed caption', () => {
  const controller = {
    meetingId: 'room',
    available: true,
    loaded: true,
    voice: {
      id: 'voice-1',
      expiresAt: 2_000_000_000_000,
      mode: 'proactive',
      muted: false,
      speaking: false,
    },
    canManage: true,
    consented: true,
    hasSourceSlot: true,
    sourceCapacityReached: false,
    busy: false,
    blockedError: null,
    invite: vi.fn(),
    remove: vi.fn(),
    toggleMute: vi.fn(),
    toggleMode: vi.fn(),
    toggleConsent: vi.fn(),
    retry: vi.fn(),
  } as MiraRoomVoiceController;
  const { container } = render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MiraParticipant
        focused={false}
        caption="A long caption that would never fit a narrow rail tile"
        roomVoice={{ controller, hasLocalSlot: true, micOn: true, level: 0 }}
        onChat={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  const classes = (element: Element | null | undefined) =>
    (element?.getAttribute('class') ?? '').split(/\s+/);
  const card = screen.getByTestId('participant-mira').firstElementChild;
  expect(classes(card)).toEqual(
    expect.arrayContaining(['@container', 'min-w-0', 'overflow-hidden'])
  );
  // Controls wrap onto their own line instead of running past the tile edge.
  const actions = container.querySelector('[data-slot="mira-tile-actions"]');
  expect(classes(actions)).toEqual(
    expect.arrayContaining(['flex-wrap', 'min-w-0'])
  );
  expect(classes(actions)).not.toContain('shrink-0');
  const voice = messages.meet.call.miraVoice;
  for (const name of [voice.hearing_on, messages.meet.live.tile_open_chat]) {
    const button = screen.getByRole('button', { name });
    // Below 20rem the label collapses to an icon button with a tooltip.
    expect(button.getAttribute('title')).toBeTruthy();
    expect(classes(button)).toEqual(
      expect.arrayContaining([
        'shrink-0',
        '@max-xs:size-8',
        // Outranks the sm size's `has-[>svg]:px-2.5`; a bare px-0 would not.
        '@max-xs:has-[>svg]:px-0',
      ])
    );
    expect(classes(button)).not.toContain('@max-xs:px-0');
    expect(classes(button.querySelector('span'))).toEqual([
      'sr-only',
      '@xs:not-sr-only',
    ]);
  }
  // The caption shows at readable widths only and never shrinks to a sliver.
  const caption = container.querySelector('[data-slot="mira-caption"]');
  expect(classes(caption)).toEqual(
    expect.arrayContaining(['hidden', '@xs:line-clamp-2', 'shrink-0'])
  );
  // A display utility beside the clamp would override its -webkit-box display.
  expect(classes(caption)).not.toContain('@xs:block');
  expect(classes(caption)).not.toContain('line-clamp-2');
  // State chips wrap inside the top row.
  const chips = screen.getByText(voice.mode.proactive).parentElement;
  expect(classes(chips)).toEqual(
    expect.arrayContaining(['flex-wrap', 'min-w-0'])
  );
});
