// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { PollsView } from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../../../apps/meet/messages/vi.json';
import { MeetToolProvider } from '../context';
import {
  endedUnarchived,
  filterPollList,
  pollListCounts,
} from './poll-list-filter';
import { PollsToolPanel } from './polls-tool-panel';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const send = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));
const view = vi.hoisted(() => ({ current: null as PollsView | null }));
vi.mock('../../lib/polls-client', () => ({
  sendPollAction: send,
  fetchPolls: async () => view.current,
  pollFenceSeq: () => 0,
  fencePollRead: (_meeting: string, _started: number, read: unknown) => read,
  pollsKey: () => ['polls'],
  notifyPollMutation: () => {},
  pollExportUrl: (_meeting: string, _poll: string, format: string) =>
    `/polls?format=${format}`,
  useCallPolls: () =>
    useQuery({
      queryKey: ['polls'],
      queryFn: async () => view.current!,
      initialData: view.current ?? undefined,
    }),
}));

type Poll = PollsView['polls'][number];
const poll = (id: string, extra: Partial<Poll> = {}): Poll =>
  ({
    id,
    kind: 'poll',
    status: 'closed',
    type: 'open_text',
    anonymous: true,
    question: `Question ${id}`,
    resultsVisible: false,
    myResponse: null,
    results: { responseCount: 0, tally: [], answers: [] },
    ...extra,
  }) as Poll;

const polls = [
  poll('live', { status: 'active' }),
  poll('ended'),
  poll('ended-2'),
  poll('old', { archivedAt: 10 }),
];

function renderPanel(data: PollsView, locale: 'en' | 'vi' = 'en') {
  view.current = data;
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vi_}
      timeZone="UTC"
    >
      <QueryClientProvider client={new QueryClient()}>
        <MeetToolProvider
          value={{
            meetingId: 'meeting',
            accountId: 'person',
            requiresAccount: false,
            canManage: data.canManage,
            enabled: true,
            close: vi.fn(),
          }}
        >
          <PollsToolPanel />
        </MeetToolProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  cleanup();
  send.mockReset();
});

it('filters and counts the Active, All and Archived lists', () => {
  const draft = poll('draft', { status: 'draft' });
  // Active holds the polls still in play: not ended and not archived.
  expect(
    filterPollList([...polls, draft], 'active').map(({ id }) => id)
  ).toEqual(['live', 'draft']);
  expect(filterPollList(polls, 'archived').map(({ id }) => id)).toEqual([
    'old',
  ]);
  expect(filterPollList(polls, 'all')).toHaveLength(4);
  expect(pollListCounts(polls)).toEqual({ active: 1, all: 4, archived: 1 });
  expect(endedUnarchived(polls)).toBe(2);
});

it('opens on the Active list and switches lists with counts', async () => {
  renderPanel({ canManage: false, polls });
  const lists = screen.getByRole('radiogroup', { name: 'Poll lists' });
  // A single-choice toggle over one list region: no tab panels to point at.
  expect(within(lists).queryAllByRole('tab')).toHaveLength(0);
  const active = within(lists).getByRole('radio', { name: 'Active, 1 poll' });
  expect(active.getAttribute('aria-checked')).toBe('true');
  expect(active.hasAttribute('aria-controls')).toBe(false);
  // The header counts what the Active list shows.
  expect(screen.getByText('1 active')).toBeTruthy();
  expect(screen.queryByRole('article', { name: 'Question old' })).toBeNull();
  expect(screen.getAllByRole('article')).toHaveLength(1);

  const archived = within(lists).getByRole('radio', {
    name: 'Archived, 1 poll',
  });
  fireEvent.click(archived);
  await waitFor(() =>
    expect(
      screen.getAllByRole('article').map((item) => item.ariaLabel)
    ).toEqual(['Question old'])
  );

  fireEvent.click(within(lists).getByRole('radio', { name: 'All, 4 polls' }));
  await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(4));
  // Participants get no host archive actions.
  expect(
    screen.queryByRole('button', { name: /Archive all ended/ })
  ).toBeNull();
});

it('lets a host archive every ended poll at once', async () => {
  send.mockResolvedValue({ archived: 2 });
  renderPanel({ canManage: true, polls });
  fireEvent.click(
    screen.getByRole('button', { name: 'Archive all ended (2)' })
  );
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', { action: 'archive_ended' })
  );
});

it('asks before archiving a live poll, and unarchives in one step', async () => {
  send.mockResolvedValue({ ok: true });
  renderPanel({ canManage: true, polls });
  const live = screen.getByRole('article', { name: 'Question live' });
  fireEvent.pointerDown(
    within(live).getByRole('button', { name: /More actions/ }),
    { button: 0, ctrlKey: false }
  );
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Close and archive' })
  );
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'archive',
      pollId: 'live',
    })
  );

  send.mockClear();
  fireEvent.click(screen.getByRole('radio', { name: 'Archived, 1 poll' }));
  const old = await screen.findByRole('article', { name: 'Question old' });
  fireEvent.click(within(old).getByRole('button', { name: 'Unarchive' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'unarchive',
      pollId: 'old',
    })
  );
});

it('shows an archived withheld poll to the room without unarchiving it', async () => {
  send.mockResolvedValue({ ok: true });
  renderPanel({
    canManage: true,
    polls: [poll('hidden', { archivedAt: 10, resultsWithheld: true })],
  });
  fireEvent.click(screen.getByRole('radio', { name: 'Archived, 1 poll' }));
  const hidden = await screen.findByRole('article', {
    name: 'Question hidden',
  });
  fireEvent.click(
    within(hidden).getByRole('button', { name: 'Show results to room' })
  );
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'visibility',
      pollId: 'hidden',
      resultsVisible: true,
    })
  );
  expect(send).not.toHaveBeenCalledWith('meeting', {
    action: 'unarchive',
    pollId: 'hidden',
  });
  expect(
    within(hidden).getByRole('button', { name: 'Unarchive' })
  ).toBeTruthy();
});

it('renders the Vietnamese list names', () => {
  renderPanel({ canManage: false, polls }, 'vi');
  for (const name of ['Đang hoạt động', 'Tất cả', 'Đã lưu trữ'])
    expect(
      screen.getByRole('radio', { name: new RegExp(`^${name}`) })
    ).toBeTruthy();
});
