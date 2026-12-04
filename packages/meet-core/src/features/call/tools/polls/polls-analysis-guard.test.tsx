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
import { MeetToolProvider } from '../context';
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
      staleTime: Number.POSITIVE_INFINITY,
    }),
}));

const m = en.meet.call.polls;
type Poll = PollsView['polls'][number];
const pollId = '00000000-0000-4000-8000-000000000031';
const question = (count: number, extra: Partial<Poll> = {}): Poll =>
  ({
    id: pollId,
    kind: 'poll',
    status: 'active',
    type: 'short_answer',
    anonymous: false,
    question: 'What would you use AI for first?',
    resultsVisible: false,
    myResponse: null,
    results: { responseCount: count, tally: [], answers: [] },
    analysisCurrent: false,
    ...extra,
  }) as Poll;

const analysis = {
  answerCount: 1,
  generatedAt: 1,
  shared: false,
  authors: {},
  quotes: {},
  language: 'en',
  data: {
    summary: 'Most answers name revision.',
    clusters: [],
    trends: [],
    misconceptions: [],
    strengths: [],
    gaps: [],
    highlights: [],
    nextSteps: [],
    illustration: null,
  },
} as const;

function panel(client: QueryClient) {
  return (
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <QueryClientProvider client={client}>
        <MeetToolProvider
          value={{
            meetingId: 'meeting',
            accountId: 'host',
            requiresAccount: false,
            canManage: true,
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

function renderPanel(poll: Poll) {
  view.current = { canManage: true, polls: [poll] };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const rendered = render(panel(client));
  return { client, ...rendered };
}

const update = (client: QueryClient, poll: Poll) => {
  view.current = { canManage: true, polls: [poll] };
  client.setQueryData(['polls'], view.current);
};
const analyzeCalls = () =>
  send.mock.calls.filter(([, action]) => action.action === 'mira_analyze');

afterEach(() => {
  cleanup();
  send.mockReset();
});

it('asks once per answer count, across list switches and remounts', async () => {
  send.mockResolvedValue({ analyzed: true });
  const { client, unmount } = renderPanel(question(1));
  await waitFor(() => expect(analyzeCalls()).toHaveLength(1));
  expect(analyzeCalls()[0]![1]).not.toHaveProperty('explicit');

  // Switching lists unmounts and remounts the card.
  fireEvent.click(screen.getByRole('radio', { name: /^Archived/ }));
  fireEvent.click(screen.getByRole('radio', { name: /^Active/ }));
  await screen.findByRole('article', { name: question(1).question });
  // Reopening Polls mounts a new panel over the same cache.
  unmount();
  render(panel(client));
  await screen.findByRole('article', { name: question(1).question });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(analyzeCalls()).toHaveLength(1);
});

it('never analyzes an archived question on its own', async () => {
  renderPanel(
    question(3, { status: 'closed', archivedAt: 10, analysisCurrent: false })
  );
  fireEvent.click(screen.getByRole('radio', { name: /^Archived/ }));
  await screen.findByRole('article', { name: question(1).question });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(analyzeCalls()).toHaveLength(0);
});

it('offers a refresh in the room language instead of re-running', async () => {
  send.mockResolvedValue({ analyzed: true });
  renderPanel(
    question(1, {
      analysis,
      analysisCurrent: true,
      analysisLanguageStale: true,
    })
  );
  const card = await screen.findByRole('article', {
    name: question(1).question,
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(analyzeCalls()).toHaveLength(0);
  fireEvent.click(
    within(card).getByRole('button', { name: m.analysis_room_language })
  );
  await waitFor(() =>
    expect(analyzeCalls()).toEqual([
      [
        'meeting',
        {
          action: 'mira_analyze',
          pollId,
          locale: 'en',
          explicit: true,
        },
      ],
    ])
  );
});

it('does not retry a failed analysis until a manager asks', async () => {
  send.mockRejectedValue(
    Object.assign(new Error('Provider down'), { status: 503 })
  );
  const { client } = renderPanel(question(1));
  await waitFor(() => expect(analyzeCalls()).toHaveLength(1));
  // No transient retry for an automatic run.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(analyzeCalls()).toHaveLength(1);

  // Five more answers would normally refresh it; the failure holds it back.
  update(client, question(1, { analysis, analysisCurrent: false }));
  update(client, question(6, { analysis, analysisCurrent: false }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(analyzeCalls()).toHaveLength(1);

  send.mockResolvedValue({ analyzed: true });
  const card = screen.getByRole('article', { name: question(1).question });
  fireEvent.click(within(card).getByRole('button', { name: m.analysis_rerun }));
  await waitFor(() => expect(analyzeCalls()).toHaveLength(2));
  expect(analyzeCalls()[1]![1]).toMatchObject({ explicit: true });
});
