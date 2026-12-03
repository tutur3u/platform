import { expect, it } from 'vitest';
import { conservePollAnalysis } from '../../server/poll-analysis-conserve';
import {
  analysisBuckets,
  analysisFraming,
  analysisSampled,
} from './answer-analysis-buckets';

type Verdict = 'correct' | 'partial' | 'incorrect' | 'other';
const VERDICTS: Verdict[] = ['correct', 'partial', 'incorrect', 'other'];

/** Small deterministic generator, so a failure always reproduces. */
function random(seed: number) {
  let state = seed >>> 0;
  return (max: number) => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state % max;
  };
}

function generated(seed: number) {
  const next = random(seed);
  const answerIds = Array.from(
    { length: 1 + next(80) },
    (_, index) => `r${index}`
  );
  // Clusters may repeat answers, invent IDs and leave answers out.
  const clusters = Array.from({ length: next(9) }, (_, index) => ({
    label: `Group ${index}`,
    description: 'Answers like this',
    verdict: VERDICTS[next(4)]!,
    responseIds: Array.from({ length: next(30) }, () =>
      next(10) === 0 ? `ghost${next(5)}` : `r${next(answerIds.length + 5)}`
    ),
  }));
  return {
    answerIds,
    data: {
      summary: 'A reading',
      clusters,
      trends: [],
      misconceptions: [],
      strengths: [],
      gaps: [],
      highlights: [],
      nextSteps: [],
      illustration: null,
    },
  };
}

it('conserves answer counts for any model output (property)', () => {
  for (let seed = 1; seed <= 500; seed++) {
    const { answerIds, data } = generated(seed);
    const hasKey = seed % 2 === 0;
    const conserved = conservePollAnalysis(data, answerIds, hasKey);
    const ids = conserved.clusters.flatMap(({ responseIds }) => responseIds);
    expect(new Set(ids).size, `seed ${seed}`).toBe(ids.length);
    expect(ids.every((id) => answerIds.includes(id))).toBe(true);
    const { groups, unclassified } = analysisBuckets(
      conserved.clusters,
      answerIds.length
    );
    expect(unclassified).toBeGreaterThanOrEqual(0);
    expect(
      groups.reduce((sum, group) => sum + group.count, 0) + unclassified
    ).toBe(answerIds.length);
    // Even an unconserved analysis, such as participants' count-only view,
    // never shows more answers than were analysed.
    const raw = analysisBuckets(data.clusters, answerIds.length);
    expect(
      raw.groups.reduce((sum, group) => sum + group.count, 0) + raw.unclassified
    ).toBe(answerIds.length);
    expect(raw.unclassified).toBeGreaterThanOrEqual(0);
    // Each group's tooltip lists exactly the answers it counts, once.
    for (const group of [...groups, ...raw.groups])
      expect(group.ids).toHaveLength(group.count);
    const counted = groups.flatMap((group) => group.ids);
    expect(new Set(counted).size).toBe(counted.length);
  }
});

it('frames a poll without an answer key as themes (property)', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { answerIds, data } = generated(seed);
    const themes = conservePollAnalysis(data, answerIds, false);
    expect(themes.clusters.every(({ verdict }) => verdict === 'other')).toBe(
      true
    );
    expect(analysisFraming(themes.clusters)).toBe('themes');
    const keyed = conservePollAnalysis(data, answerIds, true);
    expect(analysisFraming(keyed.clusters)).toBe(
      keyed.clusters.some(({ verdict }) => verdict !== 'other')
        ? 'correctness'
        : 'themes'
    );
  }
});

it('shows the 61-answer opinion poll as 47 grouped and 14 unclassified', () => {
  const ids = (from: number, n: number) =>
    Array.from({ length: n }, (_, index) => `r${from + index}`);
  const clusters = [
    {
      label: 'Ôn tập',
      description: '',
      verdict: 'correct' as const,
      responseIds: ids(0, 36),
    },
    {
      label: 'Làm hộ',
      description: '',
      verdict: 'incorrect' as const,
      responseIds: ids(36, 11),
    },
  ];
  const { groups, unclassified } = analysisBuckets(clusters, 61);
  expect(groups.map(({ count }) => count)).toEqual([36, 11]);
  expect(unclassified).toBe(14);
});

it('splits answers the model never read from unclassified ones (property)', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const { answerIds, data } = generated(seed);
    const next = random(seed * 7);
    const total = answerIds.length + next(60);
    const read = answerIds.length;
    const conserved = conservePollAnalysis(data, answerIds, true);
    const { groups, unclassified, notInSample } = analysisBuckets(
      conserved.clusters,
      total,
      read
    );
    const grouped = groups.reduce((sum, group) => sum + group.count, 0);
    expect(grouped + unclassified, `seed ${seed}`).toBe(read);
    expect(notInSample).toBe(total - read);
    expect(unclassified).toBeGreaterThanOrEqual(0);
  }
});

it('takes an analysis without a sampled count to cover every answer', () => {
  expect(analysisSampled({ answerCount: 100 })).toBe(100);
  expect(analysisSampled({ answerCount: 100, sampledCount: 68 })).toBe(68);
  expect(analysisSampled({ answerCount: 5, sampledCount: 9 })).toBe(5);
  expect(analysisBuckets([], 5).notInSample).toBe(0);
});
