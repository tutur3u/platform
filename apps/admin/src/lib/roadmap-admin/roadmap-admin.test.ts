import type { Track } from '@tuturuuu/roadmap-core/live/status.ts';
import { describe, expect, it } from 'vitest';
import type {
  ProductionStatusSnapshot,
  ProjectStatus,
} from '../production-status/aggregate';
import type { GitHubFacts, PullFact } from './github-facts';
import {
  buildRoadmapAdminView,
  filterRows,
  parseRoadmapFilter,
} from './roadmap-admin';

const MAIN = 'a'.repeat(40);
const PIN = 'b'.repeat(40);
const OLD = 'c'.repeat(40);
const NOW = new Date('2026-11-30T12:00:00.000Z');

const pull = (number: number, extra: Partial<PullFact> = {}): PullFact => ({
  number,
  title: `PR ${number}`,
  state: 'merged',
  draft: false,
  approved: true,
  createdAt: '2026-11-20T00:00:00Z',
  mergedAt: '2026-11-25T00:00:00Z',
  author: 'vhpx',
  url: `https://github.com/tutur3u/platform/pull/${number}`,
  ...extra,
});

const project = (
  id: string,
  drift: ProjectStatus['drift'],
  sha = PIN
): ProjectStatus => ({
  id,
  name: id,
  group: 'satellite',
  href: null,
  held: false,
  probe: { state: 'live', sha, builtAt: null, version: null },
  drift,
});

const production: ProductionStatusSnapshot = {
  generatedAt: NOW.toISOString(),
  github: 'ok',
  main: { sha: MAIN, at: '2026-11-30T11:00:00Z' },
  pin: { sha: PIN, at: '2026-11-28T00:00:00Z' },
  mainAheadOfPin: 3,
  pendingMigrations: [],
  pendingMigrationsTruncated: false,
  pinRuns: null,
  projects: [
    project('tasks', { kind: 'on_pin' }),
    project(
      'calendar',
      {
        kind: 'behind',
        commits: 2000,
        days: 8,
        pin: 'older',
        commitAt: '2026-11-22T00:00:00Z',
      },
      OLD
    ),
    project(
      'colab',
      {
        kind: 'behind',
        commits: 4000,
        days: 17,
        pin: 'older',
        commitAt: '2026-11-12T00:00:00Z',
      },
      OLD
    ),
  ],
  summary: {
    platformTotal: 3,
    platformKnown: 3,
    onPin: 1,
    current: 0,
    behind: 2,
    unreachable: 0,
    allOnPin: false,
    allOnPinAt: null,
    maxDaysBehind: 17,
  },
};

const tracks: Track[] = [
  {
    id: 'work',
    name: 'Work',
    summary: '',
    milestones: [
      {
        id: 'm',
        title: 'Milestone',
        deliverables: [
          {
            id: 'tasks-live',
            title: 'Tasks item',
            prs: [1],
            app: 'tasks',
            fallback: 'planned',
          },
          {
            id: 'calendar-stale',
            title: 'Calendar item',
            prs: [2],
            app: 'calendar',
            fallback: 'planned',
          },
          {
            id: 'colab-held',
            title: 'Colab item',
            prs: [3],
            app: 'colab',
            fallback: 'planned',
          },
          {
            id: 'draft',
            title: 'Draft item',
            prs: [4],
            app: 'tasks',
            fallback: 'planned',
          },
          {
            id: 'review',
            title: 'Review item',
            prs: [5],
            app: 'tasks',
            fallback: 'planned',
          },
          {
            id: 'plan',
            title: 'Planned item',
            prs: [],
            app: null,
            fallback: 'planned',
          },
        ],
      },
    ],
  },
];

const facts: GitHubFacts = {
  state: 'ok',
  pulls: [
    pull(1),
    pull(2),
    pull(3),
    pull(4, { state: 'open', draft: true, mergedAt: null, approved: false }),
    pull(5, { state: 'open', mergedAt: null, approved: false }),
  ],
  commits: [],
};

describe('buildRoadmapAdminView', () => {
  const view = buildRoadmapAdminView({ tracks, facts, production, now: NOW });
  const row = (id: string) =>
    view.tracks[0]?.rows.find((entry) => entry.id === id);

  it('is live when the app build includes the merge', () => {
    expect(row('tasks-live')?.status).toBe('live');
    expect(row('tasks-live')?.blocker).toBeNull();
  });

  it('explains merged work an automatic publisher has not shipped', () => {
    expect(row('calendar-stale')?.status).toBe('waiting_for_prod_sync');
    expect(row('calendar-stale')?.blocker).toEqual({ kind: 'not_deployed' });
  });

  it('names the deploy path that holds merged work', () => {
    expect(row('colab-held')?.blocker).toEqual({
      kind: 'deploy_path',
      path: { category: 'hold', reason: 'dedicated_owner' },
    });
  });

  it('flags drafts and reviews, and carries authors', () => {
    expect(row('draft')?.blocker).toEqual({ kind: 'draft' });
    expect(row('review')?.blocker).toEqual({ kind: 'awaiting_review' });
    expect(row('draft')?.prs[0]?.author).toBe('vhpx');
  });

  it('counts totals, attention and blocked items', () => {
    expect(view.totals).toMatchObject({
      live: 1,
      waiting_for_prod_sync: 2,
      in_progress: 2,
      planned: 1,
    });
    expect(view.attention).toBe(4);
    expect(view.blocked).toBe(2);
    // Two more are merged and not live: finished, not shipped.
    expect(view.shippedLast7Days).toBe(1);
    // Merged-but-not-live sorts first.
    expect(view.tracks[0]?.rows[0]?.status).toBe('waiting_for_prod_sync');
  });

  it('falls back to the curated plan without GitHub facts', () => {
    const offline = buildRoadmapAdminView({
      tracks,
      facts: { state: 'unavailable', reason: 'no_token' },
      production,
      now: NOW,
    });
    expect(offline.factsReason).toBe('no_token');
    expect(offline.totals.planned).toBe(6);
    expect(offline.totals.live).toBe(0);
  });
});

describe('filters', () => {
  it('defaults unknown values to needs attention', () => {
    expect(parseRoadmapFilter(undefined)).toBe('attention');
    expect(parseRoadmapFilter('<script>')).toBe('attention');
    expect(parseRoadmapFilter(['live'])).toBe('live');
  });

  it('filters rows by status group', () => {
    const view = buildRoadmapAdminView({ tracks, facts, production, now: NOW });
    const rows = view.tracks[0]?.rows ?? [];
    expect(filterRows(rows, 'all')).toHaveLength(6);
    expect(filterRows(rows, 'attention')).toHaveLength(4);
    expect(filterRows(rows, 'planned').map((r) => r.id)).toEqual(['plan']);
  });
});
