// @vitest-environment node
import type { DeploymentFeed } from '@tuturuuu/internal-api/infrastructure';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  builds: 0,
  waitUntil: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/start-bridge/request-context/reader', () => ({
  maybeBridgeRequest: () => ({ waitUntil: mocks.waitUntil }),
}));
// Each scan returns rows that name the scan, so a leak between viewers shows.
vi.mock('./feed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./feed')>()),
  buildDeploymentFeed: async (): Promise<DeploymentFeed> => {
    mocks.builds += 1;
    return {
      generatedAt: new Date().toISOString(),
      rows: [{ id: `scan-${mocks.builds}`, createdAt: mocks.builds } as never],
      sources: { coordinator: 'ok', cloudflare: 'ok', github: 'ok' },
      unrecorded: 0,
      commitsPending: 0,
      sourceErrors: {},
    };
  },
}));

import {
  getDeploymentFeed,
  getInitialFeed,
  resetDeploymentFeedCache,
} from './feed.server';

beforeEach(() => {
  mocks.builds = 0;
  mocks.waitUntil.mockReset();
  resetDeploymentFeedCache();
});

it('never hands one viewer the saved snapshot of another', async () => {
  await getDeploymentFeed('viewer-a');
  const own = await getInitialFeed('viewer-a');
  expect(own?.rows.map((row) => row.id)).toEqual(['scan-1']);
  expect(mocks.builds).toBe(1);

  const other = await getInitialFeed('viewer-b');
  expect(other?.rows.map((row) => row.id)).toEqual(['scan-2']);
  expect(mocks.builds).toBe(2);
});

it('returns nothing for a blank viewer instead of a shared snapshot', async () => {
  await getDeploymentFeed('viewer-a');
  expect(await getInitialFeed('  ')).toBeUndefined();
  expect(mocks.builds).toBe(1);
});
