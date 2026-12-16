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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import vi_messages from '../../../../../../apps/meet/messages/vi.json';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import { roomHidesEarlierChat } from '../lib/room-chat-visibility';
import { ConversationPanel } from './conversation-panel';

const f = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({
  listMeetAssistantReviews: async () => [],
  askMeetAssistant: f.ask,
  askPersonalMeetAssistant: vi.fn(),
  discardMeetChatFile: vi.fn(async () => undefined),
  readMeetChatFile: vi.fn(),
  uploadMeetChatFile: vi.fn(),
}));
vi.mock('./assistant-workspace-picker', () => ({
  AssistantWorkspacePicker: () => null,
  isCurrentAssistantWorkspace: () => true,
  useAssistantWorkspaceSelection: () => ({
    allowed: true,
    value: 'personal',
    actor: null,
  }),
}));
vi.mock('./mira-profile', () => ({
  MiraAvatar: () => null,
  MiraProfile: () => null,
}));
vi.mock('./assistant-private-review', () => ({
  AssistantPrivateReview: () => null,
}));
vi.mock('./personal-chat', () => ({ PersonalChat: () => <div>Private</div> }));
vi.mock('../prejoin/use-meet-call-ux', () => ({
  useMeetCallUx: vi.fn(),
}));

const call = messages.meet.call;
beforeEach(() => {
  f.ask.mockReset();
  f.ask.mockResolvedValue(undefined);
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.clear();
});
afterEach(cleanup);

function show(meetUxV2 = false, earlierChatHidden?: boolean) {
  vi.mocked(useMeetCallUx).mockReturnValue(meetUxV2);
  const onSendChat = vi.fn(async () => ({ id: 'sent' }));
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={messages}>
        <ConversationPanel
          solo={false}
          chat={[]}
          meetingId="meeting"
          accountId="synthetic-account"
          selfUserId="me"
          onSendChat={onSendChat}
          earlierChatHidden={earlierChatHidden}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return onSendChat;
}

it('names the tabs Meeting Room and Private Assistant in English and Vietnamese', () => {
  show();
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    'Meeting Room',
    'Private Assistant',
  ]);
  const vn = vi_messages.meet.call.miraEverywhere;
  expect([vn.roomTab, vn.tutor.tab]).toEqual(['Phòng họp', 'Trợ lý riêng']);
});

it('keeps the room audience note in the empty state only', () => {
  show();
  expect(screen.getAllByText(call.room_chat_audience)).toHaveLength(1);
  const empty = screen.getByText(call.chat_empty).parentElement;
  expect(empty?.textContent).toContain(call.room_chat_audience);
});

it('tells a first-time guest that later arrivals miss earlier chat while the room hides it', () => {
  // A host left hide-earlier-chat at its default, so the guest's chat is empty.
  const hidden = roomHidesEarlierChat({
    settings: {},
    settingsFeatures: ['chatHistory'],
  });
  expect(hidden).toBe(true);
  show(false, hidden);
  const empty = screen.getByText(call.chat_empty).parentElement;
  expect(empty?.textContent).toContain(
    "Messages are visible to people in the room now; people who join later won't see earlier messages."
  );
  expect(empty?.textContent).not.toContain(call.room_chat_audience);
  expect(vi_messages.meet.call.room_chat_audience_from_join).toBeTruthy();
  expect(vi_messages.meet.call.room_chat_audience_from_join).not.toBe(
    call.room_chat_audience_from_join
  );
});

it('keeps the join-later wording when the host shows earlier chat or the room cannot hide it', () => {
  for (const state of [
    { settings: { hideEarlierChat: false }, settingsFeatures: ['chatHistory'] },
    { settings: {}, settingsFeatures: [] },
    { settings: {} },
  ]) {
    const hidden = roomHidesEarlierChat(state);
    expect(hidden).toBe(false);
    show(false, hidden);
    const empty = screen.getByText(call.chat_empty).parentElement;
    expect(empty?.textContent).toContain(
      'Everyone in the room can see these, including people who join later.'
    );
    expect(empty?.textContent).not.toContain(call.room_chat_audience_from_join);
    cleanup();
  }
});

it('keeps one short audience line in the empty state, with no @mira hint', () => {
  show();
  const empty = screen.getByText(call.chat_empty).parentElement;
  expect(empty?.querySelectorAll('p')).toHaveLength(2);
  expect(empty?.textContent).not.toContain('@mira');
  expect(empty?.textContent).not.toContain('@ttr');
});

it('keeps the host /summary command working in the Meeting Room tab', async () => {
  const sent = show();
  const composer = screen.getByRole('textbox', { name: call.chat });
  fireEvent.change(composer, { target: { value: '/summary' } });
  const option = within(screen.getByRole('listbox')).getByRole('option', {
    name: /^\/summary/,
  });
  fireEvent.click(option);
  expect((composer as HTMLTextAreaElement).value).toBe(
    '@Tuturuuu Summarize this conversation.'
  );
  fireEvent.keyDown(composer, { key: 'Enter' });
  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith(
      '@Tuturuuu Summarize this conversation.',
      []
    )
  );
  expect(f.ask).toHaveBeenCalledOnce();
});

it('puts attach and the Mira questions behind one Plus button', () => {
  show();
  const composer = screen.getByRole('textbox', { name: call.chat });
  for (const name of [
    call.attach_files,
    'Summary',
    'Decisions',
    'Action items',
  ])
    expect(screen.queryByRole('button', { name })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.composer_actions }));
  expect(
    [call.attach_files, 'Summary', 'Decisions', 'Action items'].map(
      (name) => screen.getByRole('button', { name }).textContent
    )
  ).toEqual([call.attach_files, 'Summary', 'Decisions', 'Action items']);
  expect(screen.getByRole('group', { name: call.ask_mira })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Decisions' }));
  expect((composer as HTMLTextAreaElement).value).toBe(
    `@mira ${call.decisions_prompt}`
  );
  expect(document.activeElement).toBe(composer);
  expect(screen.queryByRole('button', { name: 'Decisions' })).toBeNull();
});

it('keeps the Mira questions for an empty composer and attach always on', () => {
  show();
  const composer = screen.getByRole('textbox', { name: call.chat });
  fireEvent.change(composer, { target: { value: 'draft' } });
  fireEvent.click(screen.getByRole('button', { name: call.composer_actions }));
  expect(
    (screen.getByRole('button', { name: 'Summary' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  expect(
    (
      screen.getByRole('button', {
        name: call.attach_files,
      }) as HTMLButtonElement
    ).disabled
  ).toBe(false);
});

it('keeps the composer to Plus, the input and send', () => {
  show();
  const form = screen.getByRole('textbox', { name: call.chat }).closest('form');
  expect(
    within(form as HTMLElement)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
  ).toEqual([call.composer_actions, call.send]);
  expect(screen.queryByText('18+')).toBeNull();
});

it('ships the composer labels in Vietnamese', () => {
  const en = messages.meet.call;
  const vn = vi_messages.meet.call;
  for (const key of [
    'composer_actions',
    'ask_mira',
    'ask_summarize',
    'ask_decisions',
    'ask_actions',
  ] as const) {
    expect(vn[key]).toBeTruthy();
    expect(vn[key]).not.toBe(en[key]);
  }
});

it('grows the composer up to five lines, then scrolls', () => {
  show(true);
  const composer = screen.getByRole('textbox', { name: call.chat });
  expect(composer.classList.contains('max-h-[calc(5lh+0.875rem)]')).toBe(true);
  expect(composer.classList.contains('overflow-y-auto')).toBe(true);
  expect(composer.classList.contains('field-sizing-content')).toBe(true);
});

it('keeps focus in the composer after sending with Enter', async () => {
  const onSendChat = show(true);
  const composer = screen.getByRole('textbox', {
    name: call.chat,
  }) as HTMLTextAreaElement;
  composer.focus();
  fireEvent.change(composer, { target: { value: 'hello' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  expect(document.activeElement).toBe(composer);
  await waitFor(() => expect(onSendChat).toHaveBeenCalledWith('hello', []));
  await waitFor(() => expect(composer.value).toBe(''));
  await waitFor(() => expect(composer.readOnly).toBe(false));
  expect(composer.disabled).toBe(false);
  expect(document.activeElement).toBe(composer);
});

it('keeps Shift+Enter for a new line', () => {
  const onSendChat = show(true);
  const composer = screen.getByRole('textbox', { name: call.chat });
  fireEvent.change(composer, { target: { value: 'hello' } });
  fireEvent.keyDown(composer, { key: 'Enter', shiftKey: true });
  expect(onSendChat).not.toHaveBeenCalled();
});

it('keeps the Plus and send buttons square, Plus icon-only with a tooltip', async () => {
  show(true);
  const composer = screen.getByRole('textbox', { name: call.chat });
  const plus = screen.getByRole('button', { name: call.composer_actions });
  const send = screen.getByRole('button', { name: call.send });

  expect(plus.textContent).toBe('');
  expect(composer.getAttribute('placeholder')).toBe(call.chat_placeholder);
  expect(composer.classList.contains('min-h-9')).toBe(true);
  expect(composer.parentElement?.classList.contains('items-center')).toBe(true);
  for (const button of [plus, send]) {
    expect(button.classList.contains('size-9')).toBe(true);
    expect(button.classList.contains('self-end')).toBe(true);
  }

  fireEvent.focus(plus);
  expect((await screen.findByRole('tooltip')).textContent).toBe(
    call.composer_actions
  );
});

it('grows the composer buttons and the tabs to 44px on touch screens', () => {
  show(true);
  for (const name of [call.composer_actions, call.send]) {
    expect(
      screen
        .getByRole('button', { name })
        .classList.contains('pointer-coarse:size-11')
    ).toBe(true);
  }
  // The list pads its triggers, so each tab sets its own 44px height and the
  // list grows around them instead of squeezing them.
  for (const tab of screen.getAllByRole('tab')) {
    expect(tab.classList.contains('pointer-coarse:min-h-11')).toBe(true);
  }
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  expect(
    screen.getByRole('tablist').classList.contains('pointer-coarse:h-auto')
  ).toBe(true);
});
