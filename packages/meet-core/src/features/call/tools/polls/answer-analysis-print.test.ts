import type { ProjectedPollAnalysis } from '@tuturuuu/realtime/meet/room-polls';
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analysisPrintDocument,
  PRINT_FRAME_SANDBOX,
  printDocument,
} from './answer-analysis-print';

const labels = {
  title: 'Mira analysis',
  responses: '3 of 4 answers analyzed',
  generated: 'Generated',
  groups: 'Answer groups',
  unclassified: 'Unclassified',
  notInSample: 'Not in sample',
  misconceptions: 'Misconceptions',
  strengths: 'Strengths',
  gaps: 'Gaps',
  trends: 'Trends',
  highlights: 'Outstanding answers',
  next: 'Next directions',
  student: (number: number) => `Student ${number}`,
};

const analysis = (authors: Record<string, string> = {}) =>
  ({
    answerCount: 3,
    generatedAt: 1,
    shared: false,
    authors,
    quotes: { r1: 'Wall <b>pushes</b> back', r2: 'Pressure' },
    data: {
      summary: 'Most & more',
      clusters: [
        {
          label: 'Wall',
          description: 'Resists',
          verdict: 'other',
          responseIds: ['r1', 'r2'],
        },
      ],
      trends: [],
      misconceptions: [],
      strengths: ['Water direction'],
      gaps: [],
      highlights: [
        { responseId: 'r1', reason: 'Clear' },
        { responseId: 'r2', reason: 'Short' },
      ],
      nextSteps: [],
      illustration: { title: 't', kind: 'flow', nodes: [] },
    },
  }) as unknown as ProjectedPollAnalysis;

const render = (value: ProjectedPollAnalysis) =>
  analysisPrintDocument({
    question: 'Why <not> burst?',
    analysis: value,
    generatedAt: '3 Dec 2026, 22:40',
    locale: 'en',
    labels,
  });

describe('analysisPrintDocument', () => {
  it('prints the question, count, time and sections, escaped', () => {
    const html = render(analysis());
    expect(html).toContain('Why &lt;not&gt; burst?');
    expect(html).toContain('3 of 4 answers analyzed');
    expect(html).toContain('Generated 3 Dec 2026, 22:40');
    expect(html).toContain('Most &amp; more');
    expect(html).toContain('Wall &lt;b&gt;pushes&lt;/b&gt; back');
    expect(html).not.toContain('<b>pushes');
    expect(html).toContain('<h2>Strengths</h2>');
    expect(html).toContain('<tr><th>Unclassified</th><td>1</td>');
    // Empty sections are left out.
    expect(html).not.toContain('<h2>Gaps</h2>');
    expect(html).not.toContain('<h2>Misconceptions</h2>');
    // Every answer was read, so none is outside the sample.
    expect(html).not.toContain('Not in sample');
  });

  it('counts answers the model never read as not in sample', () => {
    const html = render({
      ...analysis(),
      answerCount: 6,
      sampledCount: 3,
    } as ProjectedPollAnalysis);
    expect(html).toContain('<tr><th>Wall</th><td>2</td>');
    expect(html).toContain('<tr><th>Unclassified</th><td>1</td>');
    expect(html).toContain('<tr><th>Not in sample</th><td>3</td>');
  });

  it('names only answers a host revealed', () => {
    const hidden = render(analysis());
    expect(hidden).toContain('Student 1');
    expect(hidden).toContain('Student 2');
    const revealed = render(analysis({ r2: 'Lan' }));
    expect(revealed).toContain('Student 1');
    expect(revealed).toContain('<strong>Lan</strong>');
    expect(revealed).not.toContain('Student 2');
  });
});

describe('printDocument', () => {
  afterEach(() => {
    for (const frame of document.querySelectorAll('iframe')) frame.remove();
  });

  it('prints from a sandboxed frame that runs no script', () => {
    printDocument('<p>Report</p><script>parent.hacked = 1</script>');
    const frame = document.querySelector('iframe')!;
    const tokens = frame.getAttribute('sandbox')!.split(' ');
    expect(frame.getAttribute('sandbox')).toBe(PRINT_FRAME_SANDBOX);
    // print() needs the frame's own origin and permission to open dialogs.
    expect(tokens).toEqual(
      expect.arrayContaining(['allow-modals', 'allow-same-origin'])
    );
    expect(tokens).not.toContain('allow-scripts');
    const view = frame.contentWindow!;
    const print = vi.spyOn(view, 'print').mockImplementation(() => {});
    frame.dispatchEvent(new Event('load'));
    expect(print).toHaveBeenCalledOnce();
    view.dispatchEvent(new Event('afterprint'));
    expect(frame.isConnected).toBe(false);
  });
});
