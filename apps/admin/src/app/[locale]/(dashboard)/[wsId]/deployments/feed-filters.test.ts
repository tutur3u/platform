import type {
  DeploymentFeed,
  DeploymentRow,
} from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  EMPTY_FILTERS,
  feedFacets,
  feedRefetchInterval,
  feedView,
  filterRows,
  formatDuration,
  IDLE_POLL_MS,
  LIVE_POLL_MS,
} from './feed-filters';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const HOUR = 3_600_000;

const row = (patch: Partial<DeploymentRow>): DeploymentRow => ({
  id: 'coordinator:1',
  source: 'coordinator',
  app: 'calendar',
  environment: 'production',
  kind: 'deploy',
  status: 'ready',
  current: false,
  sha: 'a'.repeat(40),
  branch: 'main',
  commitMessage: 'feat: calendar sync',
  author: { login: 'octo', avatarUrl: null },
  createdAt: NOW - HOUR,
  triggeredAt: NOW - HOUR,
  startedAt: null,
  finishedAt: null,
  durationMs: null,
  confirmedLiveAt: null,
  wait: null,
  versionId: null,
  runId: 11,
  runUrl: null,
  url: null,
  redeployOf: null,
  rollbackTarget: null,
  failureReason: null,
  receipts: {
    lane: 'default',
    epoch: 1,
    reconciled: true,
    closedBy: null,
    plan: null,
    artifact: null,
    workflow: null,
    cloudflareScript: null,
  },
  ...patch,
});

const rows = [
  row({ id: 'a' }),
  row({
    id: 'b',
    app: 'mail',
    environment: 'staging',
    status: 'error',
    author: { login: 'kim', avatarUrl: null },
    createdAt: NOW - 3 * 24 * HOUR,
    versionId: 'ver-123',
  }),
  row({
    id: 'c',
    app: 'mail',
    status: 'building',
    commitMessage: null,
    sha: 'b'.repeat(40),
    createdAt: NOW - 40 * 24 * HOUR,
  }),
];
const ids = (list: DeploymentRow[]) => list.map((entry) => entry.id);

describe('filterRows', () => {
  it('returns everything without filters', () => {
    expect(ids(filterRows(rows, EMPTY_FILTERS, NOW))).toEqual(['a', 'b', 'c']);
  });

  it('filters by app, environment, status, author and time together', () => {
    expect(
      ids(filterRows(rows, { ...EMPTY_FILTERS, app: 'mail' }, NOW))
    ).toEqual(['b', 'c']);
    expect(
      ids(filterRows(rows, { ...EMPTY_FILTERS, environment: 'staging' }, NOW))
    ).toEqual(['b']);
    expect(
      ids(
        filterRows(
          rows,
          { ...EMPTY_FILTERS, statuses: ['error', 'building'] },
          NOW
        )
      )
    ).toEqual(['b', 'c']);
    expect(
      ids(filterRows(rows, { ...EMPTY_FILTERS, author: 'kim' }, NOW))
    ).toEqual(['b']);
    expect(
      ids(filterRows(rows, { ...EMPTY_FILTERS, range: '24h' }, NOW))
    ).toEqual(['a']);
    expect(
      ids(filterRows(rows, { ...EMPTY_FILTERS, range: '7d' }, NOW))
    ).toEqual(['a', 'b']);
    expect(
      ids(
        filterRows(
          rows,
          { ...EMPTY_FILTERS, app: 'mail', range: '7d', statuses: ['ready'] },
          NOW
        )
      )
    ).toEqual([]);
  });

  it('searches messages, SHAs, versions, run ids and authors case-insensitively', () => {
    const search = (q: string) =>
      ids(filterRows(rows, { ...EMPTY_FILTERS, q }, NOW));
    expect(search('CALENDAR SYNC')).toEqual(['a', 'b']);
    expect(search('bbbbbbb')).toEqual(['c']);
    expect(search('ver-1')).toEqual(['b']);
    expect(search('kim')).toEqual(['b']);
    expect(search('11')).toEqual(['a', 'b', 'c']);
    expect(search('   ')).toEqual(['a', 'b', 'c']);
  });
});

describe('feedView', () => {
  const feed = (list: DeploymentRow[]): DeploymentFeed => ({
    generatedAt: '',
    sources: { coordinator: 'ok', github: 'ok', cloudflare: 'ok' },
    sourceErrors: {},
    unrecorded: 0,
    commitsPending: 0,
    rows: list,
  });
  const query = (data: DeploymentFeed | undefined, patch = {}) => ({
    data,
    error: null,
    isPending: data === undefined,
    isFetching: false,
    ...patch,
  });

  it('separates loading, error, empty, no match and ready', () => {
    expect(feedView(query(undefined), EMPTY_FILTERS, NOW).kind).toBe('loading');
    expect(
      feedView(
        query(undefined, { error: new Error('x'), isPending: false }),
        EMPTY_FILTERS,
        NOW
      ).kind
    ).toBe('error');
    expect(feedView(query(feed([])), EMPTY_FILTERS, NOW).kind).toBe('empty');
    expect(
      feedView(query(feed(rows)), { ...EMPTY_FILTERS, q: 'zzz' }, NOW).kind
    ).toBe('no_match');
    const ready = feedView(
      query(feed(rows), { isFetching: true }),
      EMPTY_FILTERS,
      NOW
    );
    expect(ready).toMatchObject({ kind: 'ready', refreshing: true });
  });

  it('keeps the last data while a refetch fails', () => {
    expect(
      feedView(query(feed(rows), { error: new Error('x') }), EMPTY_FILTERS, NOW)
        .kind
    ).toBe('ready');
  });
});

describe('helpers', () => {
  it('counts active filters without the project switcher', () => {
    expect(activeFilterCount({ ...EMPTY_FILTERS, app: 'mail' })).toBe(0);
    expect(
      activeFilterCount({
        ...EMPTY_FILTERS,
        q: 'x',
        statuses: ['error'],
        range: '7d',
      })
    ).toBe(3);
  });

  it('lists facets sorted and unique', () => {
    expect(feedFacets(rows)).toEqual({
      apps: ['calendar', 'mail'],
      authors: ['kim', 'octo'],
    });
  });

  it('formats durations', () => {
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(42_400)).toBe('42s');
    expect(formatDuration(65_000)).toBe('1m 05s');
    expect(formatDuration(2 * HOUR + 3 * 60_000)).toBe('2h 03m');
  });
});

describe('feedRefetchInterval', () => {
  const feedOf = (rows: DeploymentRow[]): DeploymentFeed => ({
    generatedAt: new Date(NOW).toISOString(),
    sources: { coordinator: 'ok', github: 'ok', cloudflare: 'ok' },
    sourceErrors: {},
    unrecorded: 0,
    commitsPending: 0,
    rows,
  });

  it('keeps polling when filters hide an in-flight deployment', async () => {
    const { feedPage } = await import('@/lib/deployments-feed/feed-page');
    const all = feedOf([
      row({ status: 'building' }),
      row({ id: 'other', status: 'error' }),
    ]);
    const page = feedPage(all, new URLSearchParams('status=error'), NOW);
    expect(page.rows.map((r) => r.id)).toEqual(['other']);
    expect(feedRefetchInterval(page, NOW)).toBe(LIVE_POLL_MS);
  });

  it('polls every 5 s while a deployment is in flight or awaiting its readback', () => {
    expect(
      feedRefetchInterval(feedOf([row({ status: 'building' })]), NOW)
    ).toBe(LIVE_POLL_MS);
    expect(
      feedRefetchInterval(
        feedOf([row({ status: 'ready', createdAt: NOW - 60_000 })]),
        NOW
      )
    ).toBe(LIVE_POLL_MS);
  });

  it('slows down once everything is confirmed live or old', () => {
    expect(
      feedRefetchInterval(
        feedOf([
          row({
            status: 'ready',
            createdAt: NOW - 60_000,
            confirmedLiveAt: NOW - 30_000,
          }),
          row({ id: 'old', status: 'ready', createdAt: NOW - HOUR }),
        ]),
        NOW
      )
    ).toBe(IDLE_POLL_MS);
    expect(feedRefetchInterval(undefined, NOW)).toBe(IDLE_POLL_MS);
  });
});
