// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import type { MeetAiSession } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import { MeetingSessionNotes } from './meeting-session-notes';

vi.mock('./meeting-followups', () => ({
  MeetingFollowups: () => <aside>Suggested actions</aside>,
}));

it('renders ended notes sections at the same level before follow-ups without a second warning', () => {
  const session = {
    id: 'session',
    notes: {
      incomplete: true,
      summary: 'Summary',
      decisions: ['A decision'],
      actionItems: [{ task: 'A task' }],
      openQuestions: ['A question'],
    },
  } as MeetAiSession;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingSessionNotes
        sessions={[session]}
        wsId="workspace"
        meetingId="meeting"
        variant="ended"
      />
    </NextIntlClientProvider>
  );
  expect(screen.queryByText(messages.meet.ai.partial)).toBeNull();
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent)
  ).toEqual([
    messages.meet.ai.decisions,
    messages.meet.ai.actions,
    messages.meet.ai.questions,
  ]);
  const questions = screen.getByRole('heading', {
    name: messages.meet.ai.questions,
  });
  expect(
    questions.compareDocumentPosition(screen.getByText('Suggested actions')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});
