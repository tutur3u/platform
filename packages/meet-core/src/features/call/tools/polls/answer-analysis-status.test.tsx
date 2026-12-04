// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ProjectedPoll } from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../../../apps/meet/messages/vi.json';
import { MeetToolProvider } from '../context';
import { AnswerAnalysis } from './answer-analysis';

const m = en.meet.call.polls;
const NOW = 1_700_000_000_000;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const analysis = {
  answerCount: 2,
  generatedAt: 1,
  shared: false,
  authors: {},
  quotes: {},
  data: {
    summary: 'Hai nhóm câu trả lời.',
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

const poll = (count: number, extra: Partial<ProjectedPoll> = {}) =>
  ({
    id: '00000000-0000-4000-8000-000000000021',
    kind: 'poll',
    status: 'active',
    type: 'short_answer',
    question: 'Bạn sẽ dùng AI để làm gì trước?',
    anonymous: false,
    resultsVisible: false,
    myResponse: null,
    results: { responseCount: count, tally: [], answers: [] },
    ...extra,
  }) as ProjectedPoll;

function renderIt(
  value: ProjectedPoll,
  room: { language?: 'en' | 'vi'; clockSkew?: number } = {},
  messages: typeof en = en
) {
  const onAnalyze = vi.fn();
  const view = (next: ProjectedPoll) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MeetToolProvider
        value={{
          meetingId: 'meeting',
          accountId: 'cohost',
          requiresAccount: false,
          canManage: true,
          enabled: true,
          close: vi.fn(),
          ...room,
        }}
      >
        <AnswerAnalysis
          poll={next}
          canManage
          busy={false}
          onAction={vi.fn()}
          onAnalyze={(action) => onAnalyze(action)}
        />
      </MeetToolProvider>
    </NextIntlClientProvider>
  );
  const { rerender } = render(view(value));
  return { onAnalyze, rerender: (next: ProjectedPoll) => rerender(view(next)) };
}

it('shows another manager running analysis and waits for it', () => {
  const { onAnalyze } = renderIt(
    poll(1, { analysisRunningUntil: NOW + 60_000 })
  );
  expect(screen.getByRole('status').textContent).toBe(m.analysis_running);
  expect(
    screen
      .getByRole('button', { name: m.analysis_refresh })
      .getAttribute('aria-busy')
  ).toBe('true');
  // The first answer is due, but the running analysis already covers it.
  expect(onAnalyze).not.toHaveBeenCalled();
});

it('stops showing a lease that ended without a save, then asks itself', () => {
  const { onAnalyze } = renderIt(
    poll(1, { analysisRunningUntil: NOW + 90_000 })
  );
  expect(screen.getByRole('status').textContent).toBe(m.analysis_running);
  act(() => {
    vi.advanceTimersByTime(90_100);
  });
  expect(screen.queryByText(m.analysis_running)).toBeNull();
  expect(onAnalyze).toHaveBeenCalledTimes(1);
});

it('reads the lease on the room clock', () => {
  // The room's clock runs 30 s ahead, so a lease ending 20 s from this
  // device's now has already ended.
  renderIt(poll(1, { analysisRunningUntil: NOW + 20_000 }), {
    clockSkew: 30_000,
  });
  expect(screen.queryByText(m.analysis_running)).toBeNull();
});

it('never offers Analyze now once the analysis is up to date', () => {
  const { rerender } = renderIt(
    poll(2, { analysis: analysis as never, analysisCurrent: true })
  );
  const current = screen.getByRole('button', { name: m.analysis_up_to_date });
  expect(current.hasAttribute('disabled')).toBe(true);
  expect(screen.queryByRole('button', { name: m.analysis_refresh })).toBeNull();
  // A new answer offers a rerun, never "Analyze now".
  rerender(poll(3, { analysis: analysis as never, analysisCurrent: false }));
  const rerun = screen.getByRole('button', { name: m.analysis_rerun });
  expect(rerun.hasAttribute('disabled')).toBe(false);
  expect(screen.queryByRole('button', { name: m.analysis_refresh })).toBeNull();
});

it('labels each state in Vietnamese', () => {
  const v = vi_.meet.call.polls;
  renderIt(
    poll(2, { analysis: analysis as never, analysisCurrent: true }),
    {},
    vi_ as typeof en
  );
  expect(
    screen.getByRole('button', { name: v.analysis_up_to_date })
  ).toBeTruthy();
  expect(v.analysis_up_to_date).toBe('Đã phân tích mới nhất');
  expect(v.analysis_rerun).toBe('Phân tích lại');
});

it('asks for the room language whatever this manager UI uses', () => {
  const { onAnalyze } = renderIt(poll(1), { language: 'vi' });
  expect(onAnalyze).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'mira_analyze', locale: 'vi' })
  );
});
