import { afterEach, expect, it, vi } from 'vitest';
import type {
  DeploymentFeed,
  DeploymentRow,
} from '@tuturuuu/internal-api/infrastructure';
import {
  type FeedProgress,
  initialFeed,
  providerTimings,
} from './initial-feed';
import { retainFuller } from './snapshot';

afterEach(() => vi.useRealTimers());

const row = (id: string, createdAt: number) =>
  ({ id, createdAt, status: 'ready' }) as DeploymentRow;
const snapshot = (rows: DeploymentRow[]): DeploymentFeed => ({
  generatedAt: new Date().toISOString(),
  rows,
  sources: { coordinator: 'ok', cloudflare: 'ok', github: 'unconfigured' },
  unrecorded: 0,
  commitsPending: 0,
  sourceErrors: {},
});

it('serves recent rows immediately without starting a second provider sweep', async () => {
  const saved = snapshot(
    Array.from({ length: 60 }, (_, n) => row(String(n), 60 - n))
  );
  const load = vi.fn();
  const result = await initialFeed(saved, load, vi.fn());
  expect(result?.rows).toHaveLength(12);
  expect(result?.rows[0]?.id).toBe('0');
  expect(load).not.toHaveBeenCalled();
  expect(saved.rows).toHaveLength(60);
});

it('shows partial real rows while the same complete refresh continues', async () => {
  vi.useFakeTimers();
  const deferred: Promise<unknown>[] = [];
  let finish!: (feed: DeploymentFeed) => void;
  const work = new Promise<DeploymentFeed>((resolve) => {
    finish = resolve;
  });
  const result = initialFeed(
    undefined,
    (progress) => {
      progress('coordinator', [row('old', 1), row('new', 2)]);
      return work;
    },
    (promise) => deferred.push(promise)
  );
  await vi.advanceTimersByTimeAsync(1000);
  expect((await result)?.rows.map((r) => r.id)).toEqual(['new', 'old']);
  expect(deferred).toHaveLength(1);
  finish(snapshot([row('newer', 3)]));
  await Promise.all(deferred);
});

it('returns no invented rows when the bounded wait expires', async () => {
  vi.useFakeTimers();
  const result = initialFeed(undefined, () => new Promise(() => {}), vi.fn());
  await vi.advanceTimersByTimeAsync(1000);
  expect(await result).toBeUndefined();
});

it('retains only provider names and elapsed milliseconds even when reads fail', async () => {
  vi.useFakeTimers();
  const timing = providerTimings();
  const call = timing.measure('cloudflare', async () => {
    vi.advanceTimersByTime(25);
    throw new Error('private');
  });
  await expect(call).rejects.toThrow();
  expect(timing.header()).toBe('cloudflare;dur=25');
});

const sourced = (
  id: string,
  createdAt: number,
  source: DeploymentRow['source'],
  status = 'ready'
) => ({ id, createdAt, source, status }) as DeploymentRow;

it('keeps rows a partly read provider missed, while every row it did read wins', () => {
  const saved = snapshot([
    sourced('cf:a', 3, 'cloudflare', 'building'),
    sourced('cf:b', 2, 'cloudflare'),
    sourced('co:c', 1, 'coordinator'),
  ]);
  const next = snapshot([
    sourced('cf:a', 3, 'cloudflare', 'ready'),
    sourced('co:d', 4, 'coordinator'),
  ]);
  next.sources.cloudflare = 'partial';
  const result = retainFuller(saved, next);
  expect(result.rows.map((row) => [row.id, row.status])).toEqual([
    ['co:d', 'ready'],
    ['cf:a', 'ready'],
    ['cf:b', 'ready'],
  ]);
  // A complete provider's missing row really is gone.
  expect(result.rows.some((row) => row.id === 'co:c')).toBe(false);
  expect(result.generatedAt).toBe(next.generatedAt);
  expect(result.sources.cloudflare).toBe('partial');
  expect(result.refreshFailed).toBeUndefined();
});

it('never borrows a row the new scan merged into another, or GitHub run rows', () => {
  const run = {
    ...sourced('gh:7', 5, 'github', 'building'),
    app: 'web',
    runId: 7,
    versionId: null,
  } as DeploymentRow;
  const worker = {
    ...sourced('cf:v1', 4, 'cloudflare'),
    app: 'web',
    runId: null,
    versionId: 'v1',
  } as DeploymentRow;
  const recorded = {
    ...sourced('co:1', 5, 'coordinator'),
    app: 'web',
    runId: 7,
    versionId: 'v1',
  } as DeploymentRow;
  const next = snapshot([recorded]);
  next.sources.github = 'partial';
  next.sources.cloudflare = 'partial';
  expect(retainFuller(snapshot([run, worker]), next).rows).toEqual([recorded]);
  // GitHub partial alone lends nothing: failed commit lookups lose no rows.
  const enrichOnly = snapshot([recorded]);
  enrichOnly.sources.github = 'partial';
  expect(retainFuller(snapshot([run]), enrichOnly)).toBe(enrichOnly);
});

it('uses a complete scan as is and passes a first partial scan through', () => {
  const saved = snapshot([sourced('cf:a', 1, 'cloudflare')]);
  const complete = snapshot([sourced('cf:b', 2, 'cloudflare')]);
  expect(retainFuller(saved, complete)).toBe(complete);
  const partial = snapshot([]);
  partial.sources.coordinator = 'unavailable';
  expect(retainFuller(undefined, partial)).toBe(partial);
});

it('bounds five paired cold and warm previews while slow readers finish only once', async () => {
  vi.useFakeTimers();
  for (const delay of [120, 250, 520, 620, 750]) {
    const deferred: Promise<unknown>[] = [];
    const rows = Array.from({ length: 12 }, (_, i) =>
      row('real-' + i, 100 - i)
    );
    const load = vi.fn(async (progress: FeedProgress) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      progress('coordinator', rows);
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      return snapshot(rows);
    });
    let cold: DeploymentFeed | undefined;
    const work = initialFeed(undefined, load, (promise) =>
      deferred.push(promise)
    ).then((result) => {
      cold = result;
    });
    await vi.advanceTimersByTimeAsync(delay);
    // Preview rows pass through the feed merge, which adds empty receipts.
    expect(cold?.rows.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    await work;
    expect(deferred).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    await Promise.all(deferred);
    const warm = await initialFeed(snapshot(rows), load, vi.fn());
    expect(warm?.rows).toEqual(rows);
    expect(load).toHaveBeenCalledTimes(1);
  }
});

it('prevents late provider requests after the scan budget expires', async () => {
  vi.useFakeTimers();
  const timing = providerTimings(22_000);
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  try {
    await vi.advanceTimersByTimeAsync(23_000);
    await expect(
      timing.fetcher('coordinator')('https://example.invalid')
    ).rejects.toMatchObject({ message: 'Deployment scan expired' });
    expect(mock).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('leaves an API refresh without a scan deadline', async () => {
  vi.useFakeTimers();
  const timing = providerTimings();
  const mock = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', mock);
  try {
    await vi.advanceTimersByTimeAsync(60_000);
    await timing.fetcher('github')('https://example.invalid');
    expect(mock).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
