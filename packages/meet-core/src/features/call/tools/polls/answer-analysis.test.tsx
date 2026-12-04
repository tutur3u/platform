// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ProjectedPoll } from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../../../apps/meet/messages/vi.json';
import { AnswerAnalysis } from './answer-analysis';

const print = vi.hoisted(() => vi.fn());
vi.mock('./answer-analysis-print', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./answer-analysis-print')>()),
  printDocument: print,
}));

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
  // The parent marks the request as running; until then nothing claims
  // Mira is analyzing.
  expect(screen.queryByText(m.analysis_running)).toBeNull();
});

it('says Analyzing only while a request for the question runs', () => {
  renderIt({ poll: poll(2), analyzing: true });
  expect(screen.getByRole('status').textContent).toBe(m.analysis_running);
  cleanup();
  // Idle with answers and no analysis: no status line, Analyze now offered.
  renderIt({ poll: poll(2), busy: true });
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByText(m.analysis_running)).toBeNull();
  expect(screen.getByRole('button', { name: m.analysis_refresh })).toBeTruthy();
  cleanup();
  renderIt({ poll: poll(0) });
  expect(screen.getByRole('status').textContent).toBe(m.analysis_empty);
  cleanup();
  renderIt({ poll: poll(5, { analysis: analysis as never }) });
  expect(screen.getByRole('status').textContent).toBe(
    '5 of 5 answers analyzed'
  );
});

it('reads an opinion question as themes with every answer counted', () => {
  const opinion = {
    ...analysis,
    answerCount: 7,
    data: {
      ...analysis.data,
      clusters: [
        {
          label: 'For',
          description: 'Agree',
          verdict: 'other',
          responseIds: ['a1', 'a2', 'a3', 'a3'],
        },
        {
          label: 'Against',
          description: 'Disagree',
          verdict: 'other',
          responseIds: ['a4', 'a5'],
        },
      ],
      misconceptions: [],
      strengths: [],
      gaps: [],
    },
  };
  renderIt({ poll: poll(7, { analysis: opinion as never }) });
  // No correctness bar or verdict legend without an answer key.
  expect(screen.queryByRole('img', { name: /Correct|Other/ })).toBeNull();
  const themes = screen.getByRole('list', { name: m.analysis_themes });
  expect(themes.textContent).toContain('For');
  // 3 + 2 grouped answers plus 2 unclassified equal the 7 analysed.
  expect(themes.textContent).toContain(`${m.analysis_unclassified}`);
  expect(themes.textContent).toContain('29% · 2');
  expect(themes.textContent).toContain('43% · 3');
  // Empty sections leave no heading behind.
  expect(screen.queryByText(m.analysis_gaps)).toBeNull();
  expect(screen.queryByText(m.analysis_misconceptions)).toBeNull();
});

it('counts only the sampled answers as analysed, the rest as not in sample', () => {
  // The server sent the model the latest 68 of 100 long answers.
  const ids = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, index) => `${prefix}${index}`);
  const sampled = {
    ...analysis,
    answerCount: 100,
    sampledCount: 68,
    data: {
      ...analysis.data,
      clusters: [
        { ...analysis.data.clusters[0], responseIds: ids('a', 40) },
        { ...analysis.data.clusters[1], responseIds: ids('b', 20) },
      ],
    },
  };
  renderIt({ poll: poll(100, { analysis: sampled as never }) });
  expect(screen.getByRole('status').textContent).toBe(
    '68 of 100 answers analyzed'
  );
  const groups = screen.getByRole('list', { name: m.analysis_groups });
  // 40 + 20 grouped and 8 unclassified make the 68 read; 32 were not read.
  expect(
    screen.getByRole('progressbar', { name: m.analysis_unclassified })
  ).toBeTruthy();
  expect(
    screen.getByRole('progressbar', { name: m.analysis_not_in_sample })
  ).toBeTruthy();
  expect(groups.textContent).toContain('8% · 8');
  expect(groups.textContent).toContain('32% · 32');
  fireEvent.click(screen.getByRole('button', { name: m.analysis_export }));
  const html = String(print.mock.calls.at(-1)?.[0]);
  expect(html).toContain('68 of 100 answers analyzed');
  expect(html).toContain(`<tr><th>${m.analysis_unclassified}</th><td>8</td>`);
  expect(html).toContain(`<tr><th>${m.analysis_not_in_sample}</th><td>32</td>`);
});

it('reads an analysis stored without a sampled count as covering every answer', () => {
  renderIt({ poll: poll(5, { analysis: analysis as never }) });
  expect(screen.getByRole('status').textContent).toBe(
    '5 of 5 answers analyzed'
  );
  expect(screen.queryByText(m.analysis_not_in_sample)).toBeNull();
});

it('keys answer groups apart when the model repeats a label', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const repeated = {
    ...analysis,
    answerCount: 6,
    data: {
      ...analysis.data,
      clusters: [
        { ...analysis.data.clusters[0], label: m.analysis_unclassified },
        { ...analysis.data.clusters[1], label: m.analysis_unclassified },
      ],
    },
  };
  renderIt({ poll: poll(6, { analysis: repeated as never }) });
  expect(
    screen.getAllByRole('progressbar', { name: m.analysis_unclassified })
  ).toHaveLength(3);
  expect(
    errors.mock.calls.some((call) => String(call[0]).includes('same key'))
  ).toBe(false);
  errors.mockRestore();
});

it('keeps the report in a bounded box that scrolls by itself', () => {
  renderIt({ poll: poll(5, { analysis: analysis as never }) });
  const card = screen.getByTestId('meet-quiz-analysis');
  const box = screen.getByRole('region', { name: m.analysis_report });
  expect(card.contains(box)).toBe(true);
  expect(box.getAttribute('tabindex')).toBe('0');
  expect(box.className).toMatch(/\bmax-h-64\b/);
  expect(box.className).toMatch(/\boverflow-y-auto\b/);
  // The report scrolls inside the box; the actions and share switch stay
  // outside it.
  expect(box.textContent).toContain('Most answers name the wall.');
  expect(
    box.contains(screen.getByRole('button', { name: m.analysis_export }))
  ).toBe(false);
  expect(
    box.contains(screen.getByRole('switch', { name: m.analysis_share }))
  ).toBe(false);
  expect(box.getAttribute('style')).toBeNull();
});

it('offers Export PDF to hosts only, once an analysis exists', () => {
  renderIt({ poll: poll(5) });
  expect(screen.queryByRole('button', { name: m.analysis_export })).toBeNull();
  cleanup();
  renderIt({ poll: poll(5, { analysis: analysis as never }) });
  expect(screen.getByRole('button', { name: m.analysis_export })).toBeTruthy();
  cleanup();
  renderIt({
    poll: poll(5, { analysis: { ...analysis, shared: true } as never }),
    canManage: false,
  });
  expect(screen.queryByRole('button', { name: m.analysis_export })).toBeNull();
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
