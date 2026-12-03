// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const api = vi.hoisted(() => ({
  document: vi.fn(async () => ({ documentId: null as string | null })),
  boards: vi.fn(async () => ({
    links: [] as Array<{ boardId: string; title: string }>,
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
  listMeetRecapWhiteboards: api.boards,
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
  api.boards.mockResolvedValue({ links: [] });
  api.recordings.mockResolvedValue({ recordings: [] });
});

const cachedRecording = {
  recordings: [
    {
      sessionId: 'cached-recording',
      startedAt: '2026-12-03T09:00:00Z',
      endedAt: '2026-12-03T09:42:00Z',
      status: 'ready',
    },
  ],
};

function renderActivities({
  canOpenWorkspace = true,
  canReadRecordings = true,
  seed,
  refetchOnMount,
  client: shared,
}: {
  /** A query cache shared with an earlier view in the same tab. */
  client?: QueryClient;
  canOpenWorkspace?: boolean;
  canReadRecordings?: boolean;
  /** A provider default that skips mount refetches. */
  refetchOnMount?: false;
  /** Answers this viewer's tab cached a moment ago, still fresh. */
  seed?: Array<[readonly unknown[], unknown]>;
} = {}) {
  // The apps' defaults keep answers fresh for five minutes.
  const client =
    shared ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 5 * 60_000, refetchOnMount },
      },
    });
  // A list cached for this viewer must not show once access is gone.
  if (!canReadRecordings)
    client.setQueryData(
      ['meet-recordings', 'meeting-id', 'account-id'],
      cachedRecording
    );
  for (const [key, data] of seed ?? []) client.setQueryData(key, data);
  const view = (open: boolean) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <EndedActivities
          accountId="account-id"
          wsId="workspace-id"
          meetingId="meeting-id"
          canOpenWorkspace={open}
          canReadRecordings={canReadRecordings}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const result = render(view(canOpenWorkspace));
  return { ...result, revokeWorkspace: () => result.rerender(view(false)) };
}

it('lists the meeting document, boards and recordings the viewer can open', async () => {
  api.document.mockResolvedValue({ documentId: 'document-id' });
  api.boards.mockResolvedValue({
    links: [{ boardId: 'board-id', title: 'Sprint plan' }],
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

it('never reads or shows boards for viewers outside the workspace', async () => {
  renderActivities({ canOpenWorkspace: false });
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
  expect(api.boards).not.toHaveBeenCalled();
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

it('never reads or shows a cached document link without workspace access', async () => {
  renderActivities({
    canOpenWorkspace: false,
    seed: [
      [
        ['meet-document-link', 'meeting-id', 'account-id'],
        { documentId: 'cached-document' },
      ],
    ],
  });
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
  expect(api.document).not.toHaveBeenCalled();
  expect(document.querySelector('a[href*="/documents/"]')).toBeNull();
});

it('shows a recording only after the room returns it to this page', async () => {
  api.recordings.mockRejectedValue(new Error('403'));
  renderActivities({
    seed: [[['meet-recordings', 'meeting-id', 'account-id'], cachedRecording]],
  });
  expect(screen.queryByRole('button', { name: /Open recording/ })).toBeNull();
  await waitFor(() => expect(api.recordings).toHaveBeenCalled());
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
  expect(screen.queryByRole('button', { name: /Open recording/ })).toBeNull();
});

it('drops a cached board title once the board list is refused', async () => {
  api.boards.mockRejectedValue(new Error('403'));
  renderActivities({
    seed: [
      [
        ['meet-ended-whiteboards', 'meeting-id', 'account-id'],
        { links: [{ boardId: 'board-id', title: 'Old plan' }] },
      ],
    ],
  });
  await waitFor(() => expect(api.boards).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Old plan')).toBeNull());
});

it('keeps each viewer’s answers apart', async () => {
  api.boards.mockReturnValue(new Promise(() => {}));
  renderActivities({
    seed: [
      [
        // Another account's answer, cached without a viewer in its key.
        ['meet-ended-whiteboards', 'meeting-id'],
        { links: [{ boardId: 'board-id', title: 'Their plan' }] },
      ],
    ],
  });
  expect(screen.queryByText('Their plan')).toBeNull();
  await waitFor(() => expect(api.boards).toHaveBeenCalled());
  expect(screen.queryByText('Their plan')).toBeNull();
});

const cachedDocument: [readonly unknown[], unknown] = [
  ['meet-document-link', 'meeting-id', 'account-id'],
  { documentId: 'cached-document' },
];

it('drops a fresh cached document link once the read is refused', async () => {
  api.document.mockRejectedValue(new Error('403'));
  renderActivities({ seed: [cachedDocument] });
  expect(document.querySelector('a[href*="/documents/"]')).toBeNull();
  await waitFor(() => expect(api.document).toHaveBeenCalled());
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
  expect(document.querySelector('a[href*="/documents/"]')).toBeNull();
});

it('holds a fresh cached document link until the current read answers', async () => {
  api.document.mockReturnValue(new Promise(() => {}));
  renderActivities({ seed: [cachedDocument] });
  await waitFor(() => expect(api.document).toHaveBeenCalled());
  expect(document.querySelector('a[href*="/documents/"]')).toBeNull();
});

it('reads a warm recording list again and shows it to an authorized viewer', async () => {
  api.recordings.mockResolvedValue(cachedRecording);
  renderActivities({
    seed: [[['meet-recordings', 'meeting-id', 'account-id'], cachedRecording]],
  });
  expect(
    await screen.findByRole('button', { name: /Open recording/ })
  ).toBeTruthy();
  expect(api.recordings).toHaveBeenCalledTimes(1);
});

it('reads again on mount even where the provider skips mount refetches', async () => {
  api.recordings.mockResolvedValue({ recordings: [] });
  renderActivities({
    refetchOnMount: false,
    seed: [[['meet-recordings', 'meeting-id', 'account-id'], cachedRecording]],
  });
  await waitFor(() => expect(api.recordings).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
});

it('hides boards and the document once workspace access ends', async () => {
  api.document.mockResolvedValue({ documentId: 'document-id' });
  api.boards.mockResolvedValue({
    links: [{ boardId: 'board-id', title: 'Sprint plan' }],
  });
  const { revokeWorkspace } = renderActivities();
  expect(await screen.findByText('Sprint plan')).toBeTruthy();
  revokeWorkspace();
  expect(screen.queryByText('Sprint plan')).toBeNull();
  expect(document.querySelector('a[href*="/documents/"]')).toBeNull();
});

it('never fills a new view from reads started for an earlier one', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } },
  });
  let finishDocument: (value: { documentId: string }) => void = () => undefined;
  let finishRecordings: (value: typeof cachedRecording) => void = () =>
    undefined;
  api.document.mockReturnValueOnce(
    new Promise((resolve) => {
      finishDocument = resolve;
    })
  );
  api.recordings.mockReturnValueOnce(
    new Promise((resolve) => {
      finishRecordings = resolve;
    })
  );
  const earlier = renderActivities({ client });
  earlier.unmount();
  api.document.mockRejectedValue(new Error('403'));
  api.recordings.mockRejectedValue(new Error('403'));
  renderActivities({ client });
  finishDocument({ documentId: 'earlier-document' });
  finishRecordings(cachedRecording);
  await waitFor(() => expect(api.document).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(api.recordings).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(
      screen.getByText(messages.meet.call.ended_activities_empty)
    ).toBeTruthy()
  );
  expect(document.querySelector('a[href*="/documents/"]')).toBeNull();
  expect(screen.queryByRole('button', { name: /Open recording/ })).toBeNull();
});
