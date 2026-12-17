import { describe, expect, it } from 'vitest';
import { buildRoadmapAnalytics, median, weekStart } from './analytics';
import type { PullFact } from './github-facts';
import type { RoadmapRow } from './roadmap-admin';

// Monday 30 Nov 2026, noon UTC.
const NOW = new Date('2026-11-30T12:00:00.000Z');

const pull = (
  number: number,
  createdAt: string,
  mergedAt: string | null
): PullFact => ({
  number,
  title: `PR ${number}`,
  state: mergedAt ? 'merged' : 'open',
  draft: false,
  approved: true,
  createdAt,
  mergedAt,
  author: 'vhpx',
  url: `https://github.com/tutur3u/platform/pull/${number}`,
});

const row = (
  id: string,
  shippedAt: string | null,
  prs: PullFact[] = []
): RoadmapRow => ({
  id,
  title: id,
  titleVi: null,
  trackId: 't',
  trackName: 'T',
  milestoneTitle: 'M',
  status: shippedAt ? 'live' : 'planned',
  shippedAt,
  prs,
  commits: [],
  app: null,
  project: null,
  blocker: null,
});

describe('weekStart and median', () => {
  it('starts weeks on Monday 00:00 UTC', () => {
    expect(
      new Date(weekStart(Date.parse('2026-11-29T23:59:00Z'))).toISOString()
    ).toBe('2026-11-23T00:00:00.000Z');
    expect(new Date(weekStart(NOW.getTime())).toISOString()).toBe(
      '2026-11-30T00:00:00.000Z'
    );
  });

  it('takes the middle value, averaging an even count', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(2.5);
  });
});

describe('buildRoadmapAnalytics', () => {
  const shared = pull(10, '2026-11-20T00:00:00Z', '2026-11-24T00:00:00Z');
  const rows = [
    row('a', '2026-11-24T00:00:00Z', [shared]),
    // A second deliverable on the same PR does not count the PR twice.
    row('b', '2026-11-25T00:00:00Z', [shared]),
    row('c', '2026-11-30T09:00:00Z', [
      pull(11, '2026-11-29T09:00:00Z', '2026-11-30T09:00:00Z'),
    ]),
    // Merged but not live, outside the window, in the future, or never
    // merged: not shipped.
    {
      ...row('merged', '2026-11-25T00:00:00Z'),
      status: 'waiting_for_prod_sync' as const,
    },
    row('old', '2026-06-01T00:00:00Z'),
    row('future', '2026-12-05T00:00:00Z'),
    row('planned', null, [pull(12, '2026-11-25T00:00:00Z', null)]),
  ];
  const analytics = buildRoadmapAnalytics(rows, NOW, 4);

  it('buckets shipped deliverables by week, oldest first', () => {
    expect(analytics.weeks.map((week) => week.weekStart)).toEqual([
      '2026-11-09T00:00:00.000Z',
      '2026-11-16T00:00:00.000Z',
      '2026-11-23T00:00:00.000Z',
      '2026-11-30T00:00:00.000Z',
    ]);
    expect(analytics.weeks.map((week) => week.shipped)).toEqual([0, 0, 2, 1]);
    expect(analytics.shipped).toBe(3);
  });

  it('measures each merged pull request once, opened to merged', () => {
    expect(analytics.weeks.map((week) => week.medianCycleDays)).toEqual([
      null,
      null,
      4,
      1,
    ]);
    expect(analytics.weeks.map((week) => week.merged)).toEqual([0, 0, 1, 1]);
    expect(analytics.merged).toBe(2);
    expect(analytics.medianCycleDays).toBe(2.5);
  });

  it('reports no cycle time without merges', () => {
    const empty = buildRoadmapAnalytics([row('x', null)], NOW, 2);
    expect(empty.medianCycleDays).toBeNull();
    expect(empty.weeks.every((week) => week.shipped === 0)).toBe(true);
  });
});
