import type {
  DeploymentFeed,
  DeploymentRow,
} from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  buildTimelinePage,
  hourGroups,
  parseTimelineQuery,
  timelineCommits,
  timelineLanes,
  timelineSummary,
} from './timeline';
import { laneOf } from './timeline-status';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-17T03:00:00.000Z');
const sha = (n: number) => n.toString(16).padStart(40, '0');

let next = 0;
function row(patch: Partial<DeploymentRow>): DeploymentRow {
  next += 1;
  return {
    id: `coordinator:${next}`,
    source: 'coordinator',
    app: 'calendar',
    environment: 'production',
    kind: 'deploy',
    status: 'ready',
    current: false,
    sha: sha(1),
    branch: 'main',
    commitMessage: 'feat: one',
    author: { login: 'dev', avatarUrl: null },
    createdAt: NOW - HOUR,
    triggeredAt: NOW - HOUR,
    startedAt: NOW - HOUR + 60_000,
    finishedAt: NOW - HOUR + 300_000,
    durationMs: 300_000,
    confirmedLiveAt: null,
    wait: null,
    versionId: null,
    runId: null,
    runUrl: null,
    url: null,
    redeployOf: null,
    rollbackTarget: null,
    failureReason: null,
    receipts: {
      lane: null,
      epoch: null,
      reconciled: null,
      closedBy: null,
      plan: null,
      artifact: null,
      workflow: null,
      cloudflareScript: null,
    },
    ...patch,
  };
}

const feed = (rows: DeploymentRow[]): DeploymentFeed => ({
  generatedAt: new Date(NOW).toISOString(),
  sources: { coordinator: 'ok', github: 'ok', cloudflare: 'ok' },
  unrecorded: 0,
  commitsPending: 0,
  sourceErrors: {},
  rows,
});

describe('timeline lanes', () => {
  it('rolls Web route-family Workers into one Web lane', () => {
    expect(laneOf('web-vinext-dashboard')).toEqual({
      app: 'web',
      family: 'dashboard',
    });
    expect(laneOf('web-api-core')).toEqual({ app: 'web', family: 'api-core' });
    expect(laneOf('web')).toEqual({ app: 'web', family: null });
    expect(laneOf('webhooks')).toEqual({ app: 'webhooks', family: null });

    const lanes = timelineLanes(
      feed([
        row({ app: 'web-vinext-dashboard', current: true }),
        row({ app: 'web-vinext-api-core', current: true }),
        row({ app: 'calendar', current: true }),
      ]),
      NOW
    );
    expect(lanes.map((lane) => lane.app)).toEqual(['calendar', 'web']);
    expect(lanes.find((lane) => lane.app === 'web')?.families).toEqual([
      'api-core',
      'dashboard',
    ]);
  });

  it('calls a row live only when it serves and a readback confirmed it', () => {
    const [lane] = timelineLanes(
      feed([
        row({
          sha: sha(2),
          current: true,
          confirmedLiveAt: NOW - HOUR + 400_000,
        }),
        row({
          sha: sha(1),
          createdAt: NOW - 2 * HOUR,
          confirmedLiveAt: NOW - 2 * HOUR + 400_000,
        }),
      ]),
      NOW
    );
    expect(lane?.live?.status.state).toBe('live');
    expect(lane?.live?.sha).toBe(sha(2));

    const [unconfirmed] = timelineLanes(
      feed([row({ current: true, confirmedLiveAt: null })]),
      NOW
    );
    expect(unconfirmed?.live?.status.state).toBe('deployed');
  });

  it('shows what builds, waits and failed after the live deployment', () => {
    const [lane] = timelineLanes(
      feed([
        row({ sha: sha(1), current: true, createdAt: NOW - 3 * HOUR }),
        row({ sha: sha(2), status: 'error', createdAt: NOW - 2 * HOUR }),
        row({
          sha: sha(3),
          status: 'queued',
          createdAt: NOW - HOUR,
          wait: {
            kind: 'dependency',
            reason: 'Waiting for the migration',
            blockedBy: [
              {
                app: 'database',
                environment: 'production',
                deploymentId: null,
                sha: null,
              },
            ],
            since: NOW - HOUR,
          },
        }),
        row({ sha: sha(4), status: 'building', createdAt: NOW - 60_000 }),
      ]),
      NOW
    );
    expect(lane?.live?.sha).toBe(sha(1));
    expect(lane?.inFlight?.sha).toBe(sha(4));
    expect(lane?.waiting?.status).toMatchObject({
      state: 'waiting',
      blockedBy: ['database'],
    });
    expect(lane?.failed?.sha).toBe(sha(2));
  });

  it("never lets one Web family's newer live deploy hide another family's build or failure", () => {
    const [lane] = timelineLanes(
      feed([
        row({
          app: 'web-vinext-dashboard',
          sha: sha(1),
          current: true,
          createdAt: NOW - 3 * HOUR,
        }),
        row({
          app: 'web-vinext-dashboard',
          sha: sha(2),
          status: 'building',
          createdAt: NOW - 2 * HOUR,
        }),
        row({
          app: 'web-vinext-docs',
          sha: sha(3),
          status: 'error',
          createdAt: NOW - 2 * HOUR + 1,
        }),
        row({
          app: 'web-vinext-marketing',
          sha: sha(4),
          current: true,
          createdAt: NOW - HOUR,
        }),
      ]),
      NOW
    );
    expect(lane?.app).toBe('web');
    expect(lane?.live?.sha).toBe(sha(4));
    expect(lane?.inFlight?.sha).toBe(sha(2));
    expect(lane?.failed?.sha).toBe(sha(3));
    expect(lane?.families).toEqual(['dashboard', 'docs', 'marketing']);
  });

  it('names only lanes failing now, not failures a later deploy fixed', () => {
    const snapshot = feed([
      row({
        app: 'calendar',
        sha: sha(1),
        status: 'error',
        createdAt: NOW - 3 * HOUR,
      }),
      row({
        app: 'calendar',
        sha: sha(2),
        current: true,
        createdAt: NOW - 2 * HOUR,
      }),
      row({
        app: 'mail',
        sha: sha(3),
        current: true,
        createdAt: NOW - 3 * HOUR,
      }),
      row({ app: 'mail', sha: sha(4), status: 'error', createdAt: NOW - HOUR }),
    ]);
    const summary = timelineSummary(
      snapshot,
      timelineLanes(snapshot, NOW),
      NOW
    );
    expect(summary.failuresDay).toBe(2);
    expect(summary.failedApps).toEqual(['mail']);
  });

  it('takes trigger-to-live medians over the day and the week', () => {
    const live = (minutes: number, agoHours: number) =>
      row({
        triggeredAt: NOW - agoHours * HOUR,
        confirmedLiveAt: NOW - agoHours * HOUR + minutes * 60_000,
        createdAt: NOW - agoHours * HOUR,
      });
    const snapshot = feed([live(4, 1), live(6, 2), live(20, 3), live(30, 48)]);
    const lanes = timelineLanes(snapshot, NOW);
    expect(lanes[0]?.medianDayMs).toBe(6 * 60_000);
    expect(lanes[0]?.medianWeekMs).toBe(13 * 60_000);
    expect(timelineSummary(snapshot, lanes, NOW)).toMatchObject({
      medianDayMs: 6 * 60_000,
      medianWeekMs: 13 * 60_000,
    });
  });
});

describe('timeline history', () => {
  it('groups production commits by hour, newest first, and ignores staging', () => {
    const commits = timelineCommits(
      feed([
        row({ sha: sha(1), createdAt: NOW - 3 * HOUR, triggeredAt: null }),
        row({ sha: sha(2), createdAt: NOW - 30 * 60_000, triggeredAt: null }),
        row({
          sha: sha(3),
          environment: 'staging',
          createdAt: NOW - 10 * 60_000,
          triggeredAt: null,
        }),
      ])
    );
    expect(commits.map((commit) => commit.sha)).toEqual([sha(2), sha(1)]);
    const groups = hourGroups(commits);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.id).toBe(
      `hour:${Math.floor((NOW - 30 * 60_000) / HOUR)}`
    );
  });

  it('keeps the furthest retry per Worker and the worst family per lane', () => {
    const [commit] = timelineCommits(
      feed([
        row({ app: 'calendar', status: 'error', createdAt: NOW - HOUR }),
        row({
          app: 'calendar',
          current: true,
          confirmedLiveAt: NOW - 1_000,
          createdAt: NOW - HOUR + 60_000,
        }),
        row({ app: 'web-vinext-dashboard', status: 'ready' }),
        row({ app: 'web-vinext-api-core', status: 'error' }),
      ])
    );
    const states = Object.fromEntries(
      commit!.apps.map((status) => [status.app, status.state])
    );
    expect(states).toEqual({ calendar: 'live', web: 'failed' });
    expect(commit?.triggerToLiveMs).toBeNull();
  });

  it('keeps the apps of a commit every app skipped', () => {
    const [commit] = timelineCommits(
      feed([
        row({ app: 'calendar', status: 'canceled' }),
        row({ app: 'mail', status: 'superseded' }),
      ])
    );
    expect(commit?.apps.map((status) => [status.app, status.state])).toEqual([
      ['calendar', 'skipped'],
      ['mail', 'skipped'],
    ]);
  });

  it('pages hour groups by cursor and filters before paging', () => {
    const rows = Array.from({ length: 5 }, (_, n) =>
      row({
        sha: sha(n + 1),
        createdAt: NOW - (n + 1) * HOUR,
        triggeredAt: NOW - (n + 1) * HOUR,
        status: n % 2 ? 'error' : 'ready',
      })
    );
    const first = buildTimelinePage(
      feed(rows),
      parseTimelineQuery(new URLSearchParams('limit=2')),
      NOW
    );
    expect(first.groups).toHaveLength(2);
    expect(first.matched).toBe(5);
    expect(first.nextCursor).toBe(first.groups[1]?.id);
    const second = buildTimelinePage(
      feed(rows),
      parseTimelineQuery(
        new URLSearchParams(`limit=2&cursor=${first.nextCursor}`)
      ),
      NOW
    );
    expect(second.groups.map((group) => group.commits[0]?.sha)).toEqual([
      sha(3),
      sha(4),
    ]);
    const last = buildTimelinePage(
      feed(rows),
      parseTimelineQuery(
        new URLSearchParams(`limit=2&cursor=${second.nextCursor}`)
      ),
      NOW
    );
    expect(last.groups).toHaveLength(1);
    expect(last.nextCursor).toBeNull();
    expect(last.retainedFrom).toBe(NOW - 5 * HOUR);

    const failed = buildTimelinePage(
      feed(rows),
      parseTimelineQuery(new URLSearchParams('status=failed')),
      NOW
    );
    expect(failed.matched).toBe(2);
    const search = buildTimelinePage(
      feed(rows),
      parseTimelineQuery(new URLSearchParams(`q=${sha(3)}`)),
      NOW
    );
    expect(search.groups.flatMap((group) => group.commits)).toHaveLength(1);
  });

  it('drops malformed query input', () => {
    expect(
      parseTimelineQuery(
        new URLSearchParams(
          `cursor=hour:abc&limit=999&status=failed,bogus,failed&q=${'x'.repeat(200)}`
        )
      )
    ).toEqual({
      cursor: null,
      limit: 24,
      app: null,
      status: ['failed'],
      author: null,
      q: null,
    });
    expect(parseTimelineQuery(new URLSearchParams('limit=-3')).limit).toBe(8);
  });
});

it('pages tied feed timestamps and applies search before selecting the page', async () => {
  const { feedPage } = await import('./feed-page');
  const data = feed(
    Array.from({ length: 405 }, (_, n) =>
      row({
        id: 'record-' + String(n).padStart(4, '0'),
        commitMessage: n >= 400 ? 'rare' : 'common',
      })
    )
  );
  const params = new URLSearchParams('q=rare&limit=3');
  const first = feedPage(data, params, NOW);
  expect(first.rows).toHaveLength(3);
  expect(first.matched).toBe(5);
  params.set('cursor', first.nextCursor!);
  const second = feedPage(data, params, NOW);
  expect(second.nextCursor).toBeNull();
  expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(
    5
  );
});
it('returns stable previous and next cursors with filters and tied timestamps', async () => {
  const { feedPage } = await import('./feed-page');
  const data = feed(
    Array.from({ length: 10 }, (_, n) =>
      row({ id: 'id-' + n, commitMessage: n === 0 ? 'skip' : 'hit' })
    )
  );
  const p = new URLSearchParams('q=hit&limit=3');
  const first = feedPage(data, p, NOW);
  expect(first.offset).toBe(0);
  expect(first.previousCursor).toBeNull();
  p.set('cursor', first.nextCursor!);
  const second = feedPage(data, p, NOW);
  expect(second.offset).toBe(3);
  expect(second.previousCursor).toBeNull();
  p.set('cursor', second.nextCursor!);
  const third = feedPage(data, p, NOW);
  expect(third.offset).toBe(6);
  expect(third.nextCursor).toBeNull();
  p.set('cursor', third.previousCursor!);
  expect(feedPage(data, p, NOW).rows).toEqual(second.rows);
});

it('survives invalid or stale cursors and a removed page boundary', async () => {
  const { feedPage } = await import('./feed-page');
  const rows = ['a', 'b', 'c', 'd'].map((id) => row({ id }));
  const params = new URLSearchParams('limit=2');
  const first = feedPage(feed(rows), params, NOW);
  for (const cursor of ['?', 'a'.repeat(1025), btoa('[]')]) {
    params.set('cursor', cursor);
    expect(feedPage(feed(rows), params, NOW).rows).toEqual(first.rows);
  }
  params.set('cursor', first.nextCursor!);
  expect(
    feedPage(feed(rows.filter((r) => r.id !== 'b')), params, NOW).rows
  ).toEqual(rows.slice(2));
  expect(feedPage(feed(rows.slice(0, 2)), params, NOW).offset).toBe(0);
});
