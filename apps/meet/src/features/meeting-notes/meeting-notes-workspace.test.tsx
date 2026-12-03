// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const ai = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('@/features/meeting-ai/use-meeting-ai', () => ({
  useMeetingAi: () => ({
    data: ai.data,
    isLoading: false,
    error: null,
    busy: false,
    finish: vi.fn(),
  }),
}));
vi.mock('./meeting-notes-view', () => ({
  MeetingNotesView: ({ hostActions }: { hostActions: ReactNode }) => (
    <div>{hostActions}</div>
  ),
}));
vi.mock('./notes-visibility', () => ({ NotesVisibility: () => null }));
vi.mock('./manual-meeting-task', () => ({ ManualMeetingTask: () => null }));

import { MeetingNotesWorkspace } from './meeting-notes-workspace';

afterEach(cleanup);

const sessions = [
  { id: 's1', ended_at: '2026-12-03T10:00:00Z', notes_status: 'failed' },
];

function renderWorkspace(canManage: boolean) {
  ai.data = { canManage, configured: true, sessions, chunks: [] };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingNotesWorkspace
        wsId="workspace-id"
        meetingId="meeting-id"
        title="Weekly sync"
        access="host"
        shareNotesAfterMeeting={false}
        sharingControl={false}
      />
    </NextIntlClientProvider>
  );
}

const retry = () =>
  screen.queryAllByRole('button', { name: messages.meet.ai.retry_notes });

it('offers Generate missing notes only to viewers who can manage notes', () => {
  renderWorkspace(false);
  expect(retry()).toHaveLength(0);
  cleanup();
  renderWorkspace(true);
  expect(retry()).toHaveLength(1);
});
