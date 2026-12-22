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
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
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
const aiFinish = vi.hoisted(() => ({
  fn: (_id: string): Promise<unknown> => Promise.resolve(),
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
    finish: (id: string) => aiFinish.fn(id),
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
vi.mock(
  '@tuturuuu/meet-core/features/meeting-ai/notes-sharing-control',
  () => ({
    NotesSharingControl: () => null,
  })
);
vi.mock('./ended-meeting-facts-row', () => ({
  EndedMeetingFactsRow: ({
    canSeeNotes,
    canReadRecordings,
  }: {
    canSeeNotes: boolean;
    canReadRecordings: boolean;
  }) =>
    canSeeNotes ? (
      <div
        data-testid="facts-row"
        data-recordings={String(canReadRecordings)}
      />
    ) : null,
}));
vi.mock('./ended-meeting-rating', () => ({
  EndedMeetingRating: () => <div data-testid="rating" />,
}));
vi.mock('./ended-manual-task', () => ({ EndedManualTask: () => null }));
vi.mock('./ended-activities', () => ({
  EndedActivities: (props: {
    canOpenWorkspace: boolean;
    canReadRecordings: boolean;
  }) => (
    <div
      data-testid="activities"
      data-workspace={String(props.canOpenWorkspace)}
      data-recordings={String(props.canReadRecordings)}
    />
  ),
}));
vi.mock('./new-meeting-button', () => ({
  NewMeetingButton: () => <button type="button">New meeting</button>,
}));

import { CallEnded } from './call-ended';
import { EndedNotesPanel, useEndedNotes } from './ended-notes-panel';

afterEach(() => {
  cleanup();
  aiState.value = { data: undefined, error: null };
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
        <NuqsTestingAdapter hasMemory>
          <CallEnded
            accountId="test-account"
            canManage={false}
            canReadNotes={false}
            wsId="workspace-id"
            meetingId="meeting-id"
            meetingName="Test"
            backHref="/personal/meetings"
          />
        </NuqsTestingAdapter>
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
        <NuqsTestingAdapter hasMemory>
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
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const recapHeader = () =>
  screen
    .getByRole('heading', { name: 'Test', level: 1 })
    .closest('header') as HTMLElement;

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
  renderEnded({ notes: <div data-testid="notes-reader" /> });
  expect(screen.getByTestId('notes-reader')).toBeTruthy();
  expect(screen.queryByTestId('session-notes')).toBeNull();
});

it('shows notes and transcript in tabs only when both exist', () => {
  withAi('both');
  renderEnded();
  expect(screen.getByRole('tablist')).toBeTruthy();
  expect(
    screen.getByRole('heading', { name: messages.meet.call.ended_reader_both })
  ).toBeTruthy();
  cleanup();
  withAi('notes');
  renderEnded();
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByTestId('session-notes')).toBeTruthy();
  expect(screen.queryByTestId('transcript')).toBeNull();
});

it('opens the recap with the notes already showing and no reader toggles', () => {
  withAi('both');
  renderEnded();
  expect(screen.getByTestId('session-notes')).toBeTruthy();
  for (const label of [
    'Show notes',
    'Show transcript',
    'View notes & transcript',
    'Hide notes & transcript',
  ]) {
    expect(screen.queryByRole('button', { name: label })).toBeNull();
    openMore();
    expect(item(label)).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    });
  }
});

it('offers one Generate missing notes action for every session without notes', async () => {
  const finish = vi.fn(async () => undefined);
  aiState.value = {
    error: null,
    data: {
      canManage: true,
      configured: true,
      sessions: [
        { id: 's1', ended_at: 'x', notes_status: 'completed', notes },
        { id: 's2', ended_at: 'x', notes_status: 'failed', notes: null },
        { id: 's3', ended_at: 'x', notes_status: 'pending', notes: null },
      ],
      chunks: [spoken],
    },
  };
  aiFinish.fn = finish;
  renderEnded({ canManage: true });
  const actions = screen.getAllByRole('button', {
    name: messages.meet.ai.retry_notes,
  });
  expect(actions).toHaveLength(1);
  fireEvent.click(actions[0] as HTMLElement);
  await waitFor(() => expect(finish).toHaveBeenCalledTimes(2));
  expect(finish.mock.calls.map(([id]) => id)).toEqual(['s2', 's3']);
});

it('never offers Generate missing notes to viewers who cannot manage notes', () => {
  aiState.value = {
    error: null,
    data: {
      canManage: false,
      configured: true,
      available: true,
      sessions: [
        { id: 's1', ended_at: 'x', notes_status: 'completed', notes },
        { id: 's2', ended_at: 'x', notes_status: 'failed', notes: null },
      ],
      chunks: [spoken],
    },
  };
  for (const canManage of [false, true]) {
    renderEnded({ canManage });
    expect(screen.getByTestId('session-notes')).toBeTruthy();
    expect(
      screen.queryAllByRole('button', { name: messages.meet.ai.retry_notes })
    ).toHaveLength(0);
    cleanup();
  }
});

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
  renderEnded();
  expect(
    screen.getByRole('link', { name: 'Back to Meet' }).dataset.variant
  ).toBe('default');
  openMore();
  expect(item(/notes|transcript/i)).toBeNull();
  cleanup();
  aiState.value = { data: undefined, error: new Error('503') };
  renderEnded();
  openMore();
  expect(item(/notes|transcript/i)).toBeNull();
  expect(screen.queryByText(messages.meet.ai.workspace_unavailable)).toBeNull();
});

it('puts the notes in the main column and activities and rating beside them', () => {
  withAi('notes');
  renderEnded();
  expect(recapHeader().contains(screen.getByTestId('session-notes'))).toBe(
    false
  );
  const aside = screen.getByTestId('rating').closest('aside') as HTMLElement;
  expect(aside.contains(screen.getByTestId('activities'))).toBe(true);
  expect(aside.contains(screen.getByTestId('session-notes'))).toBe(false);
});

it('titles the recap with the meeting name and its ended status', () => {
  renderEnded({ startedAt: '2026-12-03T09:00:00Z' });
  const title = screen.getByRole('heading', { name: 'Test', level: 1 });
  expect(title.getAttribute('aria-describedby')).toBe('meet-ended-status');
  expect(screen.getByText(messages.meet.call.call_ended_title)).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(recapHeader().querySelector('time')?.getAttribute('datetime')).toBe(
    '2026-12-03T09:00:00Z'
  );
});

it('never renders the notes reader for viewers without notes access', () => {
  withAi('both');
  renderEnded({
    canReadNotes: false,
    notes: <div data-testid="notes-reader" />,
  });
  expect(screen.queryByTestId('notes-reader')).toBeNull();
  expect(screen.queryByRole('button', { name: 'More' })).not.toBeNull();
  openMore();
  expect(item(/notes|transcript/i)).toBeNull();
});

it('keeps Back to Meet as the sole primary action', () => {
  withAi('both');
  renderEnded({ canReadNotes: true, canStartMeeting: true });
  const header = recapHeader();
  const primaries = [...header.querySelectorAll('a,button')].filter(
    (el) => (el as HTMLElement).dataset.variant === 'default'
  );
  expect(primaries).toHaveLength(1);
  expect(primaries[0]?.textContent).toBe('Back to Meet');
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
  expect(screen.getByText(messages.meet.call.call_left_title)).toBeTruthy();
  expect(screen.queryByTestId('activities')).toBeNull();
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

it('keeps the private rating outside the header on both screens', () => {
  renderEnded();
  expect(recapHeader().contains(screen.getByTestId('rating'))).toBe(false);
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
  renderEnded();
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
      <NuqsTestingAdapter hasMemory>
        <Panel accountId={accountId} />
      </NuqsTestingAdapter>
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
    renderEnded();
    expect(screen.getByRole('note').textContent).toContain(
      messages.meet.ai.partial_notice_body
    );
    expect(screen.getAllByRole('note')).toHaveLength(1);
  }
);

it('lists shared recordings for an approved attendee while notes stay private', () => {
  withAi('none');
  const view = (canReadRecordings?: boolean) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={messages}>
          <NuqsTestingAdapter hasMemory>
            <CallEnded
              accountId="attendee"
              canManage={false}
              canReadNotes={false}
              canReadRecordings={canReadRecordings}
              wsId="workspace-id"
              meetingId="meeting-id"
              meetingName="Test"
              backHref="/"
            />
          </NuqsTestingAdapter>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
  view(true);
  expect(screen.getByTestId('activities').getAttribute('data-recordings')).toBe(
    'true'
  );
  expect(screen.getByTestId('activities').getAttribute('data-workspace')).toBe(
    'false'
  );
  cleanup();
  view();
  expect(screen.getByTestId('activities').getAttribute('data-recordings')).toBe(
    'false'
  );
});

it('keeps recordings out of the header for a notes reader without recording access', () => {
  withAi('none');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <NuqsTestingAdapter hasMemory>
          <CallEnded
            accountId="attendee"
            canManage={false}
            canReadNotes
            canReadRecordings={false}
            wsId="workspace-id"
            meetingId="meeting-id"
            meetingName="Test"
            backHref="/"
          />
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  expect(screen.getByTestId('facts-row').getAttribute('data-recordings')).toBe(
    'false'
  );
});

it('offers no rating to a guest whose session ended with their visit', () => {
  renderEnded({ lifecycle: 'live', canReadNotes: false, canRate: false });
  expect(screen.queryByTestId('rating')).toBeNull();
  cleanup();
  renderEnded({ lifecycle: 'live', canReadNotes: false });
  expect(screen.getByTestId('rating')).toBeTruthy();
});
