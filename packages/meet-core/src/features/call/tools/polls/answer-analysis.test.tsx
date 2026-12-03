// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ProjectedPoll } from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../../../apps/meet/messages/vi.json';
import { AnswerAnalysis } from './answer-analysis';

const m = en.meet.call.polls;
afterEach(cleanup);

const poll = (count: number, extra: Partial<ProjectedPoll> = {}) =>
  ({
    id: '00000000-0000-4000-8000-000000000020',
    kind: 'poll',
    status: 'active',
    type: 'long_answer',
    question: 'Why does a plant cell not burst?',
    anonymous: false,
    resultsVisible: false,
    myResponse: null,
    results: { responseCount: count, tally: [], answers: [] },
    ...extra,
  }) as ProjectedPoll;

const analysis = {
  answerCount: 5,
  generatedAt: 1,
  shared: false,
  authors: {},
  quotes: { r1: 'The wall pushes back as the vacuole swells.' },
  data: {
    summary: 'Most answers name the wall.',
    clusters: [
      {
        label: 'Cell wall',
        description: 'Wall resists',
        verdict: 'correct',
        responseIds: ['r1', 'r2', 'r3'],
      },
      {
        label: 'Stops entering',
        description: 'Water stops',
        verdict: 'incorrect',
        responseIds: ['r4', 'r5'],
      },
    ],
    trends: [],
    misconceptions: [
      { text: 'Water stops entering when full', responseIds: ['r4', 'r5'] },
    ],
    strengths: ['Direction of water movement'],
    gaps: [],
    highlights: [{ responseId: 'r1', reason: 'Explains turgor' }],
    nextSteps: ['Try salt water next'],
    illustration: {
      title: 'Turgor',
      kind: 'flow',
      nodes: ['Water enters', 'Vacuole swells', 'Wall pushes back'],
    },
  },
} as const;

const renderIt = (
  props: Partial<Parameters<typeof AnswerAnalysis>[0]>,
  messages: typeof en = en
) => {
  const onAction = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AnswerAnalysis
        poll={poll(0)}
        canManage
        busy={false}
        onAction={onAction}
        onAnalyze={(action) => onAction(action)}
        {...props}
      />
    </NextIntlClientProvider>
  );
  return onAction;
};

it('asks Mira from the first answer without a minimum', () => {
  expect(renderIt({ poll: poll(0) })).not.toHaveBeenCalled();
  cleanup();
  const onAction = renderIt({ poll: poll(1) });
  expect(onAction).toHaveBeenCalledWith({
    action: 'mira_analyze',
    pollId: poll(1).id,
    locale: 'en',
  });
  expect(screen.getByRole('status').textContent).toBe(m.analysis_running);
});

it('lets a host analyze one new answer on demand', () => {
  const onAction = renderIt({
    poll: poll(6, { analysis: analysis as never }),
  });
  // Automatic refreshes wait for five new answers; the host need not.
  expect(onAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: m.analysis_refresh }));
  expect(onAction).toHaveBeenCalledWith({
    action: 'mira_analyze',
    pollId: poll(6).id,
    locale: 'en',
  });
});

it('never asks Mira from a participant device', () => {
  const onAction = renderIt({ poll: poll(1), canManage: false });
  expect(onAction).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: m.analysis_refresh })).toBeNull();
});

it('runs a final analysis when the question closes with new answers', () => {
  const onAction = renderIt({
    poll: poll(7, { status: 'closed', analysis: { ...analysis } as never }),
  });
  expect(onAction).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'mira_analyze' })
  );
});

it('shows the report with anonymous highlights and a host reveal', () => {
  const onAction = renderIt({ poll: poll(5, { analysis: analysis as never }) });
  expect(screen.getByTestId('meet-quiz-analysis')).toBeTruthy();
  expect(screen.getByText('Water stops entering when full')).toBeTruthy();
  expect(screen.getByText('Student 1')).toBeTruthy();
  expect(screen.getByText('Wall pushes back')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: m.analysis_reveal }));
  expect(onAction).toHaveBeenCalledWith({
    action: 'analysis_reveal',
    pollId: poll(5).id,
    responseId: 'r1',
  });
  fireEvent.click(screen.getByRole('switch', { name: m.analysis_share }));
  expect(onAction).toHaveBeenCalledWith({
    action: 'analysis_share',
    pollId: poll(5).id,
    shared: true,
  });
});

it('draws the verdict bar and group bars with design-system tones', () => {
  renderIt({ poll: poll(5, { analysis: analysis as never }) });
  const bar = screen.getByRole('img', { name: /Correct 3/ });
  const rects = [...bar.querySelectorAll('rect')];
  expect(
    rects.map((r) => [
      r.getAttribute('class'),
      r.getAttribute('x'),
      r.getAttribute('width'),
    ])
  ).toEqual([
    ['fill-dynamic-green', '0', '3'],
    ['fill-dynamic-red', '3', '2'],
  ]);
  expect(bar.querySelector('[style]')).toBeNull();
  // The legend gives each verdict's share and answer count.
  expect(screen.getByText(/Correct · 60% · 3/)).toBeTruthy();
  expect(screen.getByText(/Incorrect · 40% · 2/)).toBeTruthy();
  const wall = screen.getByRole('progressbar', { name: 'Cell wall' });
  expect(
    wall.querySelector('[data-slot="progress-indicator"]')?.className
  ).toContain('bg-dynamic-green');
});

it('shows nothing to participants until a host shares it', () => {
  renderIt({ poll: poll(5), canManage: false });
  expect(screen.queryByTestId('meet-quiz-analysis')).toBeNull();
});

it('ships Vietnamese strings for every analysis label', () => {
  const vm = vi_.meet.call.polls as Record<string, unknown>;
  for (const key of Object.keys(m).filter((k) => k.startsWith('analysis_')))
    expect(vm[key], key).toBeTruthy();
});
