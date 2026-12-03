// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MEET_ASSISTANT_USER_ID } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { requestRoomChatJump } from '../lib/room-chat-jump';
import { MiraSpokenAnswerPopup } from './mira-spoken-answer-popup';

vi.mock('../lib/room-chat-jump', () => ({ requestRoomChatJump: vi.fn() }));
afterEach(cleanup);

it('links a fresh spoken answer to its exact chat line and ignores ordinary replies', () => {
  const onOpenChat = vi.fn();
  const answer = {
    id: 'mira-voice-turn',
    userId: MEET_ASSISTANT_USER_ID,
    assistant: true,
    proactive: true as const,
    displayName: 'Mira',
    body: 'It is four.',
    createdAt: new Date().toISOString(),
  };
  const show = (chat: (typeof answer)[]) => (
    <NextIntlClientProvider locale="en" messages={en}>
      <MiraSpokenAnswerPopup
        chat={chat}
        meetingId="room"
        onOpenChat={onOpenChat}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(show([]));
  rerender(show([{ ...answer, id: 'ordinary-reply' }]));
  expect(screen.queryByText(en.meet.call.miraSuggest.answered)).toBeNull();
  rerender(show([answer]));
  fireEvent.click(screen.getByRole('button', { name: en.meet.call.chat }));
  expect(requestRoomChatJump).toHaveBeenCalledExactlyOnceWith(
    'room',
    answer.id
  );
  expect(onOpenChat).toHaveBeenCalledOnce();
  expect(screen.queryByText(answer.body)).toBeNull();
});
