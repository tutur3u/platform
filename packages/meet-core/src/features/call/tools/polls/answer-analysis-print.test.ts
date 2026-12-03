import type { ProjectedPollAnalysis } from '@tuturuuu/realtime/meet/room-polls';
import { describe, expect, it } from 'vitest';
import { analysisPrintDocument } from './answer-analysis-print';

const labels = {
  title: 'Mira analysis',
  responses: '3 of 4 answers analyzed',
  generated: 'Generated',
  groups: 'Answer groups',
  unclassified: 'Unclassified',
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
    responseCount: 4,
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
