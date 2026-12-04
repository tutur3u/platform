// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ProjectedPoll } from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import { AnswerAnalysis } from './answer-analysis';
import { PollResults } from './poll-results';

const m = en.meet.call.polls;
afterEach(cleanup);

const wrap = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={en}>
      {node}
    </NextIntlClientProvider>
  );

const opinion = {
  answerCount: 6,
  generatedAt: 1,
  shared: false,
  authors: {},
  quotes: {},
  data: {
    summary: 'Teachers want help with study and admin.',
    clusters: [
      {
        label: 'Study support',
        description: 'Revision tools',
        verdict: 'other',
        responseIds: ['a1', 'a2', 'a3'],
      },
      {
        label: 'Scheduling',
        description: 'Timetables',
        verdict: 'other',
        responseIds: ['a4', 'a5'],
      },
      {
        label: 'Feedback',
        description: 'Lesson feedback',
        verdict: 'other',
        responseIds: ['a6'],
      },
    ],
    trends: ['Most answers aim at saving time.'],
    misconceptions: [],
    strengths: ['Concrete examples of tools'],
    gaps: ['Few answers say how to measure impact'],
    highlights: [],
    nextSteps: [],
    illustration: null,
  },
} as const;

const poll = (extra: Partial<ProjectedPoll> = {}) =>
  ({
    id: '00000000-0000-4000-8000-000000000022',
    kind: 'poll',
    status: 'active',
    type: 'short_answer',
    question: 'What would you build first?',
    anonymous: false,
    resultsVisible: false,
    myResponse: null,
    results: { responseCount: 6, tally: [], answers: [] },
    analysis: opinion as never,
    analysisCurrent: true,
    ...extra,
  }) as ProjectedPoll;

const renderAnalysis = (value: ProjectedPoll) =>
  wrap(
    <AnswerAnalysis
      poll={value}
      canManage
      busy={false}
      onAction={vi.fn()}
      onAnalyze={vi.fn()}
    />
  );

const indicator = (bar: HTMLElement) =>
  bar.querySelector('[data-slot="progress-indicator"]')?.className ?? '';

it('colours each theme from the categorical chart palette with its share', () => {
  renderAnalysis(poll());
  const themes = screen.getByRole('list', { name: m.analysis_themes });
  const bars = within(themes).getAllByRole('progressbar');
  expect(
    bars.map(indicator).map((name) => name.match(/bg-chart-\d/)?.[0])
  ).toEqual(['bg-chart-1', 'bg-chart-2', 'bg-chart-3']);
  expect(themes.textContent).toContain('50% · 3');
  expect(themes.textContent).toContain('33% · 2');
  expect(themes.textContent).toContain('17% · 1');
});

it('marks the single largest theme as Top and lists key themes largest first', () => {
  renderAnalysis(poll());
  const themes = screen.getByRole('list', { name: m.analysis_themes });
  const top = within(themes).getByText(m.top_badge);
  expect(top.closest('li')?.textContent).toContain('Study support');
  const chips = screen.getByRole('list', { name: m.analysis_key_themes });
  expect(
    within(chips)
      .getAllByRole('listitem')
      .map((chip) => chip.textContent)
  ).toEqual(['Study support3', 'Scheduling2', 'Feedback1']);
});

it('never marks a tie as Top', () => {
  const tied = {
    ...opinion,
    answerCount: 4,
    data: {
      ...opinion.data,
      clusters: [
        { ...opinion.data.clusters[0], responseIds: ['a1', 'a2'] },
        { ...opinion.data.clusters[1], responseIds: ['a3', 'a4'] },
      ],
    },
  };
  renderAnalysis(poll({ analysis: tied as never }));
  expect(screen.queryByText(m.top_badge)).toBeNull();
});

it('shows strengths, gaps and trends in full as status-tinted cards', () => {
  renderAnalysis(poll());
  const strengths = screen.getByText(m.analysis_strengths).closest('section');
  const gaps = screen.getByText(m.analysis_gaps).closest('section');
  const trends = screen.getByText(m.analysis_trends).closest('section');
  expect(strengths?.className).toMatch(/\bbg-success\/10\b/);
  expect(gaps?.className).toMatch(/\bbg-warning\/10\b/);
  expect(trends?.className).toMatch(/\bbg-info\/10\b/);
  expect(gaps?.textContent).toContain('Few answers say how to measure impact');
  // No section of the report clips: no element inside it bounds its height.
  const report = screen.getByRole('region', { name: m.analysis_report });
  expect(report.querySelector('[class*="max-h-"]')).toBeNull();
});

it('gives up to date, stale and running analyses their own status tone', () => {
  renderAnalysis(poll());
  expect(screen.getByRole('status').className).toMatch(/\bbg-success\/10\b/);
  cleanup();
  renderAnalysis(
    poll({
      results: { responseCount: 8, tally: [], answers: [] },
      analysisCurrent: false,
    })
  );
  expect(screen.getByRole('status').className).toMatch(/\bbg-warning\/10\b/);
  cleanup();
  wrap(
    <AnswerAnalysis
      poll={poll({ analysisCurrent: false })}
      canManage
      busy={false}
      analyzing
      onAction={vi.fn()}
      onAnalyze={vi.fn()}
    />
  );
  const running = screen.getByRole('status');
  expect(running.textContent).toBe(m.analysis_running);
  expect(running.className).toMatch(/\bbg-info\/10\b/);
});

it('draws choice results in categorical colours and marks the leader', () => {
  wrap(
    <PollResults
      results={{
        responseCount: 10,
        tally: [
          { label: 'Morning', count: 6 },
          { label: 'Evening', count: 3 },
          { label: 'Night', count: 1 },
        ],
      }}
    />
  );
  const bars = screen.getAllByRole('progressbar');
  expect(
    bars.map(indicator).map((name) => name.match(/bg-chart-\d/)?.[0])
  ).toEqual(['bg-chart-1', 'bg-chart-2', 'bg-chart-3']);
  const top = screen.getByText(m.top_badge);
  expect(top.closest('li')?.textContent).toContain('Morning');
  expect(top.closest('li')?.textContent).toContain('60%');
  expect(screen.getAllByText(m.top_badge)).toHaveLength(1);
});
