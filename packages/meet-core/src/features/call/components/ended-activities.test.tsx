// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const api = vi.hoisted(() => ({
  document: vi.fn(async () => ({ documentId: null as string | null })),
  boards: vi.fn(async () => ({
    canManage: false,
    links: [] as Array<{ boardId: string; title: string; role: string }>,
    available: [],
  })),
  recordings: vi.fn(async () => ({
    recordings: [] as Array<{
      sessionId: string;
      startedAt: string;
      endedAt?: string;
      status: string;
    }>,
  })),
  recording: vi.fn(async () => ({ url: 'https://signed.example.test/r' })),
}));
vi.mock('../../../constants/common', () => ({
  TTR_URL: 'https://web.example.test',
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  readMeetDocumentLink: api.document,
}));
vi.mock('@tuturuuu/internal-api/meet-whiteboard', () => ({
  listMeetWhiteboards: api.boards,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  readMeetRecordings: api.recordings,
  readMeetRecording: api.recording,
}));
vi.mock('../lib/room-read-retry', () => ({
  retryRoomRead: false,
  roomReadRetryDelay: 0,
}));

import { EndedActivities } from './ended-activities';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  api.document.mockResolvedValue({ documentId: null });
  api.boards.mockResolvedValue({ canManage: false, links: [], available: [] });
  api.recordings.mockResolvedValue({ recordings: [] });
});

function renderActivities({
  canOpenWorkspace = true,
  canReadRecordings = true,
}: { canOpenWorkspace?: boolean; canReadRecordings?: boolean } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // A list another viewer left in the cache must not leak to this one.
  if (!canReadRecordings)
    client.setQueryData(['meet-recordings', 'meeting-id'], {
      recordings: [
        {
          sessionId: 'cached-recording',
          startedAt: '2026-12-03T09:00:00Z',
          endedAt: '2026-12-03T09:42:00Z',
          status: 'ready',
        },
      ],
    });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <EndedActivities
          wsId="workspace-id"
          meetingId="meeting-id"
          canOpenWorkspace={canOpenWorkspace}
          canReadRecordings={canReadRecordings}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('lists the meeting document, boards and recordings the viewer can open', async () => {
  api.document.mockResolvedValue({ documentId: 'document-id' });
  api.boards.mockResolvedValue({
    canManage: false,
    links: [{ boardId: 'board-id', title: 'Sprint plan', role: 'viewer' }],
    available: [],
  });
  api.recordings.mockResolvedValue({
    recordings: [
      {
        sessionId: 'rec-1',
        startedAt: '2026-12-03T09:00:00Z',
        endedAt: '2026-12-03T09:42:00Z',
        status: 'ready',
      },
    ],
  });
  renderActivities();
  const document = await screen.findByRole('link', {
    name: /Open the meeting document/,
  });
  expect(document.getAttribute('href')).toBe(
    'https://web.example.test/workspace-id/documents/document-id'
  );
  expect(
    screen.getByRole('link', { name: /Sprint plan/ }).getAttribute('href')
  ).toBe('https://web.example.test/workspace-id/whiteboards/board-id');
  expect(
    screen.getByRole('button', { name: /Open recording: Recording · 42 min/ })
  ).toBeTruthy();
  expect(api.document).toHaveBeenCalledWith('meeting-id');
  expect(
    screen.getByRole('heading', {
      name: messages.meet.call.ended_activities_title,
    })
  ).toBeTruthy();
});

it('shows one empty state when every source is empty or refused', async () => {
  api.document.mockRejectedValue(new Error('403'));
  api.recordings.mockRejectedValue(new Error('403'));
  renderActivities();
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
  expect(screen.queryByRole('link')).toBeNull();
});

it('lists boards without a workspace link for viewers outside the workspace', async () => {
  api.boards.mockResolvedValue({
    canManage: false,
    links: [{ boardId: 'board-id', title: 'Sprint plan', role: 'viewer' }],
    available: [],
  });
  renderActivities({ canOpenWorkspace: false });
  expect(await screen.findByText('Sprint plan')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Sprint plan/ })).toBeNull();
  expect(document.querySelector('a[href*="/whiteboards/"]')).toBeNull();
});

it('never reads or shows recordings for viewers who cannot read them', async () => {
  renderActivities({ canReadRecordings: false });
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
  expect(api.recordings).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Open recording/ })).toBeNull();
});
