// @vitest-environment node
import type {
  DeploymentFeed,
  DeploymentRow,
} from '@tuturuuu/internal-api/infrastructure';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  builds: 0,
  next: null as null | ((build: number) => DeploymentFeed),
  waitUntil: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/start-bridge/request-context/reader', () => ({
  maybeBridgeRequest: () => ({ waitUntil: mocks.waitUntil }),
}));

const feed = (
  rows: DeploymentRow[],
  cloudflare: DeploymentFeed['sources']['cloudflare'] = 'ok'
): DeploymentFeed => ({
  generatedAt: new Date().toISOString(),
  rows,
  sources: { coordinator: 'ok', cloudflare, github: 'ok' },
  unrecorded: 0,
  commitsPending: 0,
  sourceErrors: {},
});
const row = (id: string, createdAt: number) =>
  ({ id, createdAt, source: 'cloudflare', status: 'ready' }) as DeploymentRow;

// Each scan returns rows that name the scan, so a leak between viewers shows.
vi.mock('./feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./feed')>()),
  buildDeploymentFeed: async (): Promise<DeploymentFeed> => {
    mocks.builds += 1;
    return (
      mocks.next?.(mocks.builds) ??
      feed([row(`scan-${mocks.builds}`, mocks.builds)])
    );
  },
}));

import {
  getDeploymentFeed,
  getInitialFeed,
  resetDeploymentFeedCache,
} from './feed.server';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
  mocks.builds = 0;
  mocks.next = null;
  mocks.waitUntil.mockReset();
  resetDeploymentFeedCache();
});
afterEach(() => vi.useRealTimers());

it('never hands one viewer the saved snapshot of another', async () => {
  await getDeploymentFeed('viewer-a');
  const own = await getInitialFeed('viewer-a');
  expect(own?.rows.map((r) => r.id)).toEqual(['scan-1']);
  expect(mocks.builds).toBe(1);

  const other = await getInitialFeed('viewer-b');
  expect(other?.rows.map((r) => r.id)).toEqual(['scan-2']);
  expect(mocks.builds).toBe(2);
});

it('returns nothing for a blank viewer instead of a shared snapshot', async () => {
  await getDeploymentFeed('viewer-a');
  expect(await getInitialFeed('  ')).toBeUndefined();
  expect(mocks.builds).toBe(1);
});

it('lends rows to partial scans only until the complete snapshot ages out', async () => {
  mocks.next = (build) =>
    build === 1
      ? feed([row('kept', 1), row('both', 2)])
      : feed([row('both', 2), row(`new-${build}`, 10 + build)], 'partial');
  await getDeploymentFeed('viewer-a');

  vi.advanceTimersByTime(60_000);
  const partial = await getDeploymentFeed('viewer-a');
  expect(partial.rows.map((r) => r.id)).toEqual(['new-2', 'both', 'kept']);

  // Borrowing does not renew the snapshot: five minutes after the complete
  // scan, a partial scan shows only what it read.
  vi.advanceTimersByTime(241_000);
  const later = await getDeploymentFeed('viewer-a');
  expect(later.rows.map((r) => r.id)).toEqual(['both', 'new-3']);
  expect(later.sources.cloudflare).toBe('partial');
});

it('keeps the short cache while scans stay partial, so polls do not rescan', async () => {
  mocks.next = (build) =>
    feed([row(`scan-${build}`, build)], build === 1 ? 'ok' : 'partial');
  await getDeploymentFeed('viewer-a');
  vi.advanceTimersByTime(10_000);
  await getDeploymentFeed('viewer-a');
  expect(mocks.builds).toBe(2);
  vi.advanceTimersByTime(1_000);
  await getDeploymentFeed('viewer-a');
  await getDeploymentFeed('viewer-a');
  expect(mocks.builds).toBe(2);
});
