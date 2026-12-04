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
} from '@testing-library/react';
import type {
  PollsView,
  ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import { MeetToolProvider } from '../context';
import { PollsToolPanel } from './polls-tool-panel';
import { PollsClosingError } from './use-polls-stop';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const m = en.meet.call.polls;
const send = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    custom: vi.fn(),
    dismiss: vi.fn(),
  })
);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
const view = vi.hoisted(() => ({ current: null as PollsView | null }));
vi.mock('../../lib/polls-client', () => ({
  sendPollAction: send,
  pollsKey: () => ['polls'],
  notifyPollMutation: () => {},
  pollExportUrl: () => '/polls',
  useCallPolls: () =>
    useQuery({
      queryKey: ['polls'],
      queryFn: async () => view.current!,
      initialData: view.current ?? undefined,
    }),
}));

const pollId = '00000000-0000-4000-8000-000000000020';
const analysis = {
  answerCount: 2,
  generatedAt: 1,
  shared: false,
  authors: {},
  quotes: {},
  names: { r1: 'An Nguyen', r2: 'Binh Tran' },
  data: {
    summary: 'Most answers name the wall.',
    clusters: [
      {
        label: 'Cell wall',
        description: 'Wall resists',
        verdict: 'correct',
        responseIds: ['r1', 'r2'],
      },
    ],
    trends: [],
    misconceptions: [],
    strengths: [],
    gaps: [],
    highlights: [],
    nextSteps: [],
    illustration: null,
  },
} as const;

const poll = (extra: Partial<ProjectedPoll> = {}) =>
  ({
    id: pollId,
    kind: 'poll',
    status: 'active',
    type: 'short_answer',
    question: 'Why does a plant cell not burst?',
    anonymous: false,
    resultsVisible: false,
    myResponse: null,
    results: { responseCount: 3, tally: [], answers: [] },
    analysis,
    analysisCurrent: false,
    ...extra,
  }) as ProjectedPoll;

function renderPanel(polls: ProjectedPoll[], canManage = true) {
  view.current = { canManage, polls };
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>
        <MeetToolProvider
          value={{
            meetingId: 'meeting',
            accountId: 'person',
            requiresAccount: false,
            canManage,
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

// Every poll here holds an analysis with new answers since.
const analyzeNow = () =>
  fireEvent.click(screen.getByRole('button', { name: m.analysis_rerun }));

afterEach(() => {
  cleanup();
  send.mockReset();
  for (const fn of [
    toast,
    toast.error,
    toast.success,
    toast.info,
    toast.warning,
    toast.custom,
    toast.dismiss,
  ])
    fn.mockReset();
});

it('rests Analyze now once the analysis covers every answer', () => {
  renderPanel([poll({ analysisCurrent: true })]);
  // An up-to-date analysis never offers "Analyze now".
  expect(screen.queryByRole('button', { name: m.analysis_refresh })).toBeNull();
  expect(screen.queryByRole('button', { name: m.analysis_rerun })).toBeNull();
  expect(
    screen
      .getByRole('button', { name: m.analysis_up_to_date })
      .hasAttribute('disabled')
  ).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

it('confirms a fresh analysis', async () => {
  send.mockResolvedValueOnce({ analyzed: true });
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith(m.analysis_updated)
  );
  // A press is explicit, so the room never holds it back.
  expect(send).toHaveBeenCalledWith('meeting', {
    action: 'mira_analyze',
    pollId,
    locale: 'en',
    explicit: true,
  });
});

it('says why there is nothing new to analyze', async () => {
  send.mockResolvedValueOnce({ analyzed: false });
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(() =>
    expect(toast.info).toHaveBeenCalledWith(m.analysis_current)
  );
});

const busy = (retryAfter?: number) =>
  // As the polls route delivers the room's refusal: a fixed code, never
  // the room's own message.
  Object.assign(new Error('Room action is unavailable'), {
    status: 409,
    code: 'POLL_ANALYSIS_BUSY',
    ...(retryAfter === undefined ? {} : { retryAfter }),
  });

it.each([
  [42, 'Mira is still analyzing. Try again in 42 seconds.'],
  [1, 'Mira is still analyzing. Try again in 1 second.'],
  // A hint past the 90-second lease reads as the lease.
  [1e308, 'Mira is still analyzing. Try again in 90 seconds.'],
  [Number.POSITIVE_INFINITY, m.analysis_in_progress],
  [undefined, m.analysis_in_progress],
])(
  'says Mira is still analyzing with a bounded wait (%s)',
  async (retryAfter, message) => {
    send.mockRejectedValueOnce(busy(retryAfter));
    renderPanel([poll()]);
    analyzeNow();
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(message));
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByText(m.action_error)).toBeNull();
    // Nothing retries on its own.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(send).toHaveBeenCalledTimes(1);
  }
);

it('leaves a busy refusal to the person past the outage retry window', async () => {
  send.mockRejectedValueOnce(busy(42));
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(() => expect(toast.info).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 1600));
  expect(send).toHaveBeenCalledTimes(1);
});

it('treats a 409 without the busy code as a failure', async () => {
  send.mockRejectedValueOnce(
    Object.assign(new Error('Room action is unavailable'), {
      status: 409,
      retryAfter: 12,
    })
  );
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      m.analysis_failed,
      expect.anything()
    )
  );
  expect(toast.info).not.toHaveBeenCalled();
});

it('says a press during Polls closing did not run', async () => {
  send.mockRejectedValueOnce(new PollsClosingError());
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      m.analysis_failed,
      expect.anything()
    )
  );
});

it('shows a failed analysis with a Retry action that runs it again', async () => {
  const unavailable = () =>
    Object.assign(new Error('Mira could not analyze the answers. Try again.'), {
      status: 503,
      code: 'POLL_ANALYSIS_UNAVAILABLE',
    });
  // The first outage is retried once inside the request; the second fails.
  send
    .mockRejectedValueOnce(unavailable())
    .mockRejectedValueOnce(unavailable())
    .mockResolvedValueOnce({ analyzed: true });
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(() => expect(toast.error).toHaveBeenCalled(), {
    timeout: 3000,
  });
  expect(send).toHaveBeenCalledTimes(2);
  const [title, options] = toast.error.mock.calls[0]!;
  expect(title).toBe(m.analysis_failed);
  expect(options.description).toBe(
    'Mira could not analyze the answers. Try again.'
  );
  expect(options.action.label).toBe(m.retry);
  // The toast replaces the panel's error line for analysis.
  expect(screen.queryByText(m.action_error)).toBeNull();
  options.action.onClick();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith(m.analysis_updated)
  );
});

it('retries a brief outage once without a failure toast', async () => {
  send
    .mockRejectedValueOnce(
      Object.assign(new Error('Bad gateway'), { status: 502 })
    )
    .mockResolvedValueOnce({ analyzed: true });
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(
    () => expect(toast.success).toHaveBeenCalledWith(m.analysis_updated),
    { timeout: 3000 }
  );
  expect(send).toHaveBeenCalledTimes(2);
  expect(toast.error).not.toHaveBeenCalled();
});

it('shows a Mira refusal with its own state', async () => {
  send.mockRejectedValueOnce(
    Object.assign(new Error('Out of credits'), {
      status: 402,
      meetAiRefusal: { code: 'out_of_credits' },
    })
  );
  renderPanel([poll()]);
  analyzeNow();
  await waitFor(() => expect(toast.custom).toHaveBeenCalled());
  expect(toast.error).not.toHaveBeenCalled();
});

it('names the authors behind a group on focus for managers', async () => {
  renderPanel([poll()]);
  const trigger = screen.getByRole('button', { name: /^Correct/ });
  fireEvent.focus(trigger);
  await waitFor(() =>
    expect(screen.getAllByText('Binh Tran').length).toBeGreaterThan(0)
  );
  expect(screen.getAllByText('An Nguyen').length).toBeGreaterThan(0);
});

it('lists at most five names and counts the rest', async () => {
  const ids = Array.from({ length: 7 }, (_, index) => `r${index}`);
  renderPanel([
    poll({
      results: { responseCount: 7, tally: [], answers: [] },
      analysisCurrent: true,
      analysis: {
        ...analysis,
        answerCount: 7,
        names: Object.fromEntries(ids.map((id) => [id, `Person ${id}`])),
        data: {
          ...analysis.data,
          clusters: [{ ...analysis.data.clusters[0], responseIds: ids }],
        },
      } as never,
    }),
  ]);
  fireEvent.focus(screen.getByRole('button', { name: /^Correct/ }));
  await waitFor(() =>
    expect(screen.getAllByText('+2 more').length).toBeGreaterThan(0)
  );
  expect(screen.queryAllByText('Person r5')).toHaveLength(0);
});

it('keeps counts as plain text without names', () => {
  const { names: _names, ...unnamed } = analysis;
  renderPanel([poll({ analysis: unnamed as never })]);
  expect(screen.queryByRole('button', { name: /^Correct/ })).toBeNull();
});
