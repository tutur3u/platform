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
import type { AnchorHTMLAttributes } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

vi.mock('next/link', () => ({
  default: ({
    onClick,
    href,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    />
  ),
}));
const aiState = vi.hoisted(() => ({
  value: { data: undefined, error: null } as {
    data: unknown;
    error: unknown;
  },
}));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/use-meeting-ai', () => ({
  useMeetingAi: () => ({
    ...aiState.value,
    wsId: 'workspace-id',
    meetingId: 'meeting-id',
    busy: false,
    finish: vi.fn(),
  }),
}));
vi.mock('../../meeting-ai/meeting-session-notes', () => ({
  MeetingSessionNotes: () => <div data-testid="session-notes" />,
}));
vi.mock('../../meeting-ai/meeting-transcript', async (original) => ({
  ...(await original<typeof import('../../meeting-ai/meeting-transcript')>()),
  MeetingTranscript: ({
    showGaps,
    noisePreferenceKey,
  }: {
    showGaps?: boolean;
    noisePreferenceKey?: string;
  }) => (
    <div
      data-testid="transcript"
      data-show-gaps={showGaps}
      data-noise-key={noisePreferenceKey}
    />
  ),
}));
const layout = vi.hoisted(() => ({ wide: false }));
vi.mock('./ended-layout', () => ({ useWideEndedLayout: () => layout.wide }));
vi.mock(
  '@tuturuuu/meet-core/features/meeting-ai/notes-sharing-control',
  () => ({
    NotesSharingControl: () => null,
  })
);
vi.mock('./ended-meeting-settings', () => ({
  EndedMeetingSettings: () => null,
}));
vi.mock('./ended-meeting-facts-row', () => ({
  EndedMeetingFactsRow: ({ canSeeNotes }: { canSeeNotes: boolean }) =>
    canSeeNotes ? <div data-testid="facts-row" /> : null,
}));
vi.mock('./ended-meeting-rating', () => ({
  EndedMeetingRating: () => <div data-testid="rating" />,
}));
vi.mock('./ended-manual-task', () => ({ EndedManualTask: () => null }));
const documentLink = vi.hoisted(() => ({
  read: vi.fn(async () => ({ documentId: null as string | null })),
}));
vi.mock('../../../constants/common', () => ({
  TTR_URL: 'https://web.example.test',
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  readMeetDocumentLink: documentLink.read,
}));
vi.mock('./new-meeting-button', () => ({
  NewMeetingButton: () => <button type="button">New meeting</button>,
}));

import { CallEnded } from './call-ended';
import { EndedNotesPanel, useEndedNotes } from './ended-notes-panel';

afterEach(() => {
  cleanup();
  documentLink.read.mockReset();
  documentLink.read.mockResolvedValue({ documentId: null });
  aiState.value = { data: undefined, error: null };
  layout.wide = false;
});

const notes = { summary: 'Reviewed merge sort' };
const spoken = { status: 'completed', transcript: 'Hello room' };
function withAi(kind: 'none' | 'notes' | 'transcript' | 'both') {
  aiState.value = {
    error: null,
    data: {
      canManage: false,
      configured: true,
      sessions:
        kind === 'notes' || kind === 'both'
          ? [{ id: 's1', ended_at: 'x', notes_status: 'completed', notes }]
          : [],
      chunks: kind === 'transcript' || kind === 'both' ? [spoken] : [],
    },
  };
}

it('refreshes stale personal and workspace meeting caches when returning from a call', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  let meetings = ['old meeting'];
  const keys = [
    ['meetings', 'personal', 1],
    ['meetings', 'workspace-id', 1],
  ];
  for (const queryKey of keys)
    await client.fetchQuery({ queryKey, queryFn: async () => meetings });
  client.setQueryData(['meet-room-state', 'meeting-id'], { ended: false });
  meetings = ['new meeting', 'old meeting'];
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <CallEnded
          accountId="test-account"
          canManage={false}
          canReadNotes={false}
          wsId="workspace-id"
          meetingId="meeting-id"
          meetingName="Test"
          backHref="/personal/meetings"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('link', { name: 'Back to Meet' }));
  await waitFor(() => {
    for (const key of keys)
      expect(client.getQueryData(key)).toEqual(['new meeting', 'old meeting']);
  });
  expect(
    client.getQueryState(['meet-room-state', 'meeting-id'])?.isInvalidated
  ).toBe(true);
  client.clear();
});

function renderEnded(props: Partial<Parameters<typeof CallEnded>[0]> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <CallEnded
          accountId="test-account"
          canManage={false}
          canReadNotes
          wsId="workspace-id"
          meetingId="meeting-id"
          meetingName="Test"
          backHref="/personal/meetings"
          {...props}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function openMore() {
  fireEvent.keyDown(
    screen.getByRole('button', { name: 'More', hidden: true }),
    {
      key: 'Enter',
    }
  );
}
const item = (name: string | RegExp) =>
  screen.queryByRole('menuitem', { name });

it('renders the supplied notes reader instead of the default reader', () => {
  withAi('both');
  renderEnded({
    initialShowNotes: true,
    notes: <div data-testid="notes-reader" />,
  });
  expect(screen.getByTestId('notes-reader')).toBeTruthy();
  expect(screen.queryByTestId('session-notes')).toBeNull();
  openMore();
  fireEvent.click(item('Hide notes & transcript') as HTMLElement);
  expect(screen.queryByTestId('notes-reader')).toBeNull();
});

it('shows notes and transcript in tabs only when both exist', () => {
  withAi('both');
  renderEnded({ initialShowNotes: true });
  expect(screen.getByRole('tablist')).toBeTruthy();
  expect(
    screen.getByRole('heading', { name: messages.meet.call.ended_reader_both })
  ).toBeTruthy();
  cleanup();
  withAi('notes');
  renderEnded({ initialShowNotes: true });
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByTestId('session-notes')).toBeTruthy();
  expect(screen.queryByTestId('transcript')).toBeNull();
});

it('opens available notes and transcript directly from the ended screen', () => {
  withAi('both');
  renderEnded();
  expect(screen.queryByTestId('session-notes')).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: 'View notes & transcript' })
  );
  expect(screen.getByTestId('session-notes')).toBeTruthy();
});

it.each([
  ['notes', 'Show notes'],
  ['transcript', 'Show transcript'],
  ['both', 'View notes & transcript'],
] as const)(
  'names the ended-screen reader when %s is available',
  (available, label) => {
    withAi(available);
    renderEnded();
    expect(screen.getByRole('button', { name: label })).toBeTruthy();
    openMore();
    expect(item(label)).toBeNull();
  }
);

it('keeps the host task action in the overflow when there is no reader', () => {
  withAi('none');
  renderEnded({ canManage: true });
  openMore();
  expect(item('Create a follow-up task')).toBeTruthy();
  cleanup();
  withAi('notes');
  renderEnded({ canManage: true });
  openMore();
  expect(item('Create a follow-up task')).toBeNull();
  cleanup();
  withAi('none');
  renderEnded();
  openMore();
  expect(item('Create a follow-up task')).toBeNull();
});

it('offers no reader item when there is nothing to read or the read failed', () => {
  withAi('none');
  renderEnded({ initialShowNotes: true });
  expect(
    screen.getByRole('link', { name: 'Back to Meet' }).dataset.variant
  ).toBe('default');
  openMore();
  expect(item(/notes|transcript/i)).toBeNull();
  cleanup();
  aiState.value = { data: undefined, error: new Error('503') };
  renderEnded({ initialShowNotes: true });
  openMore();
  expect(item(/notes|transcript/i)).toBeNull();
  expect(screen.queryByText(messages.meet.ai.workspace_unavailable)).toBeNull();
});

it('places the open reader beside the summary on wide screens', () => {
  withAi('notes');
  layout.wide = true;
  renderEnded({ initialShowNotes: true });
  const summary = screen.getByRole('heading', {
    name: messages.meet.call.call_ended_title,
  });
  const reader = screen.getByTestId('session-notes');
  expect(summary.closest('section')?.contains(reader)).toBe(false);
});

it('opens the reader inside the summary card on phones', () => {
  withAi('notes');
  renderEnded({ initialShowNotes: true });
  const summary = screen.getByRole('heading', {
    name: messages.meet.call.call_ended_title,
  });
  expect(
    summary.closest('section')?.contains(screen.getByTestId('session-notes'))
  ).toBe(true);
});

it('never renders the notes reader for viewers without notes access', () => {
  withAi('both');
  renderEnded({
    canReadNotes: false,
    initialShowNotes: true,
    notes: <div data-testid="notes-reader" />,
  });
  expect(screen.queryByTestId('notes-reader')).toBeNull();
  expect(screen.queryByRole('button', { name: 'More' })).not.toBeNull();
  openMore();
  expect(item(/notes|transcript/i)).toBeNull();
});

it('makes the available notes reader the sole primary action', () => {
  withAi('both');
  renderEnded({ canReadNotes: true, canStartMeeting: true });
  const section = screen
    .getByRole('heading', { name: messages.meet.call.call_ended_title })
    .closest('section') as HTMLElement;
  const primaries = [...section.querySelectorAll('a,button')].filter(
    (el) => (el as HTMLElement).dataset.variant === 'default'
  );
  expect(primaries).toHaveLength(1);
  expect(primaries[0]?.textContent).toBe('View notes & transcript');
  expect(screen.getByRole('button', { name: 'New meeting' })).toBeTruthy();
});

it('moves Restore, follow-up task and Meeting settings into one More menu with permissions respected', () => {
  withAi('none');
  renderEnded({ canManage: true });
  expect(screen.queryByRole('button', { name: 'Restore meeting' })).toBeNull();
  openMore();
  expect(item('Restore meeting')).toBeTruthy();
  expect(item('Create a follow-up task')).toBeTruthy();
  expect(item('Meeting settings')).toBeTruthy();
  cleanup();
  withAi('none');
  renderEnded({ canManage: false });
  openMore();
  expect(item('Restore meeting')).toBeNull();
  expect(item('Create a follow-up task')).toBeNull();
  expect(item('Meeting settings')).toBeTruthy();
});

it('never mentions choosing who can see the notes', () => {
  renderEnded({ canManage: true });
  expect(screen.queryByText(/who can see the notes/i)).toBeNull();
  const json = JSON.stringify(messages);
  expect(json).not.toMatch(/who can see the notes/i);
});

it('makes Back to Meet the primary action when the viewer cannot read notes', () => {
  renderEnded({ canReadNotes: false });
  expect(
    screen.getByRole('link', { name: 'Back to Meet' }).dataset.variant
  ).toBe('default');
  expect(screen.getAllByRole('link', { name: 'Back to Meet' })).toHaveLength(1);
});

it('shows a left screen with Rejoin and Back, never the connection error, after leaving a live call', () => {
  renderEnded({ lifecycle: 'live', canReadNotes: false });
  expect(
    screen.getByRole('heading', { name: messages.meet.call.call_left_title })
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: messages.meet.call.rejoin_call })
  ).toBeTruthy();
  expect(
    screen.getByRole('link', { name: messages.meet.call.back_to_meet })
  ).toBeTruthy();
  expect(screen.queryByText(messages.meet.call.join_error_title)).toBeNull();
  expect(
    screen.queryByRole('button', {
      name: messages.meet.call.connection_refresh,
    })
  ).toBeNull();
});

it('offers New meeting as the single secondary action only to viewers allowed to start one', () => {
  renderEnded({ canStartMeeting: true });
  expect(screen.getByRole('button', { name: 'New meeting' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
  cleanup();
  renderEnded();
  expect(screen.queryByRole('button', { name: 'New meeting' })).toBeNull();
});

it('shows meeting facts only to viewers who may read notes', () => {
  renderEnded({ canReadNotes: true });
  expect(screen.getByTestId('facts-row')).toBeTruthy();
  cleanup();
  renderEnded({ canReadNotes: false });
  expect(screen.queryByTestId('facts-row')).toBeNull();
});

it('keeps the private rating outside the summary card on both screens', () => {
  renderEnded();
  const summary = screen.getByRole('heading', {
    name: messages.meet.call.call_ended_title,
  });
  expect(
    summary.closest('section')?.contains(screen.getByTestId('rating'))
  ).toBe(false);
  cleanup();
  renderEnded({ lifecycle: 'live', canReadNotes: false });
  expect(screen.getByTestId('rating')).toBeTruthy();
});

it('shows one calm coverage notice with the recorded missing interval', () => {
  aiState.value = {
    error: null,
    data: {
      canManage: false,
      configured: true,
      sessions: [
        {
          id: 's1',
          ended_at: 'x',
          notes_status: 'completed',
          notes: { ...notes, incomplete: true },
        },
      ],
      chunks: [
        spoken,
        {
          id: 'gap',
          status: 'failed',
          start_seconds: 406,
          duration_seconds: 78,
        },
      ],
    },
  };
  renderEnded({ initialShowNotes: true });
  expect(screen.getAllByRole('note')).toHaveLength(1);
  expect(screen.getByRole('note').textContent).toContain('Partial notes');
  expect(screen.getByRole('note').textContent).toContain(
    'Audio from 6:46 to 8:04 is missing.'
  );
});

it('remounts the gap-enabled transcript with the next account’s preference', () => {
  withAi('transcript');
  function Panel({ accountId }: { accountId: string }) {
    const { ai } = useEndedNotes('workspace', 'meeting', true);
    return (
      <EndedNotesPanel ai={ai} reader="transcript" accountId={accountId} />
    );
  }
  const tree = (accountId: string) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <Panel accountId={accountId} />
    </NextIntlClientProvider>
  );
  const view = render(tree('first'));
  const first = screen.getByTestId('transcript');
  expect(first.getAttribute('data-show-gaps')).toBe('true');
  expect(first.getAttribute('data-noise-key')).toBe(
    'meet:ended-transcript:hide-noise:first'
  );
  view.rerender(tree('second'));
  const second = screen.getByTestId('transcript');
  expect(second).not.toBe(first);
  expect(second.getAttribute('data-noise-key')).toBe(
    'meet:ended-transcript:hide-noise:second'
  );
});

it.each([
  [2, 78],
  [1, 0.2],
])(
  'uses a generic notice when timestamps are ambiguous (%s sessions, %s seconds)',
  (sessionCount, duration) => {
    aiState.value = {
      error: null,
      data: {
        canManage: false,
        configured: true,
        sessions: Array.from({ length: sessionCount }, (_, index) => ({
          id: String(index),
          ended_at: 'x',
          notes_status: 'completed',
          notes: { ...notes, incomplete: true },
        })),
        chunks: [
          spoken,
          {
            id: 'gap',
            status: 'failed',
            start_seconds: 406,
            duration_seconds: duration,
          },
        ],
      },
    };
    renderEnded({ initialShowNotes: true });
    expect(screen.getByRole('note').textContent).toContain(
      messages.meet.ai.partial_notice_body
    );
    expect(screen.getAllByRole('note')).toHaveLength(1);
  }
);

it('links the meeting document on the ended screen for Documents members', async () => {
  documentLink.read.mockResolvedValue({ documentId: 'document-id' });
  renderEnded({ canReadNotes: false });
  const link = await screen.findByRole('link', {
    name: 'Open the meeting document',
  });
  expect(link.getAttribute('href')).toBe(
    'https://web.example.test/workspace-id/documents/document-id'
  );
  expect(documentLink.read).toHaveBeenCalledWith('meeting-id');
});

it('offers no meeting document link without Documents access or before the room ends', async () => {
  renderEnded({ canReadNotes: false });
  await waitFor(() => expect(documentLink.read).toHaveBeenCalled());
  expect(
    screen.queryByRole('link', { name: 'Open the meeting document' })
  ).toBeNull();
  cleanup();
  documentLink.read.mockReset();
  documentLink.read.mockResolvedValue({ documentId: 'document-id' });
  renderEnded({ lifecycle: 'live', canReadNotes: false });
  expect(documentLink.read).not.toHaveBeenCalled();
  expect(
    screen.queryByRole('link', { name: 'Open the meeting document' })
  ).toBeNull();
});
