import type { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashApiKey } from '../api-key-hash';
import {
  type ApiKeyRow,
  createApiKeyTable,
  DB_NOW,
} from '../test-fixtures/workspace-api-key-table';

const mocks = vi.hoisted(() => ({
  rows: [] as ApiKeyRow[],
  executions: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () =>
    createApiKeyTable(mocks.rows, {
      workspace_ai_executions: () => {
        mocks.executions();
        const builder = {
          select: () => builder,
          eq: () => builder,
          order: () => builder,
          range: () => builder,
          limit: () => builder,
          then: (resolve: (value: unknown) => void) =>
            resolve({ data: [], error: null, count: 0 }),
        };
        return builder;
      },
    }),
}));

import { createPOST } from './route';

const SECRET = 'synthetic-access-secret';
let keyHash = '';
const stats = { summary: {}, dailyStats: [], modelStats: [] };
const getLast30DaysStats = vi.fn();
const getAllTimeStats = vi.fn();

beforeAll(async () => {
  keyHash = await hashApiKey(SECRET);
});

function keyRow(expiresAt: string | null): ApiKeyRow {
  return {
    id: 'key-1',
    ws_id: 'ws-a',
    created_by: 'user-1',
    scopes: [],
    key_hash: keyHash,
    expires_at: expiresAt,
  };
}

function call({ id = 'key-1', secret = SECRET, wsId = 'ws-a' } = {}) {
  return createPOST({ getLast30DaysStats, getAllTimeStats })(
    new Request('https://example.test/api/ai/executions', {
      method: 'POST',
      body: JSON.stringify({
        accessKey: { id, value: secret },
        configs: { wsId },
      }),
    }) as NextRequest
  );
}

async function snapshot(response: Response) {
  return {
    status: response.status,
    body: await response.text(),
    headers: [...response.headers.entries()],
  };
}

function expectNoAnalyticsRead() {
  expect(mocks.executions).not.toHaveBeenCalled();
  expect(getLast30DaysStats).not.toHaveBeenCalled();
  expect(getAllTimeStats).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  getLast30DaysStats.mockResolvedValue(stats);
  getAllTimeStats.mockResolvedValue(stats);
});

describe('POST /api/ai/executions key expiry', () => {
  it.each([
    ['an expired key', '2026-12-06T01:59:59.999Z'],
    ['a key expiring exactly at the database clock', DB_NOW],
  ])('rejects %s before reading analytics', async (_, expiresAt) => {
    mocks.rows = [keyRow(expiresAt)];
    expect(await snapshot(await call())).toMatchObject({
      status: 400,
      body: 'Invalid accessId or accessKey',
    });
    expectNoAnalyticsRead();
  });

  it.each([
    ['a key that never expires', null],
    ['an unexpired key', '2026-12-06T02:00:00.001Z'],
  ])('serves analytics for %s', async (_, expiresAt) => {
    mocks.rows = [keyRow(expiresAt)];
    const response = await call();
    expect(response.status).toBe(200);
    expect(getLast30DaysStats).toHaveBeenCalledWith('ws-a');
    expect(getAllTimeStats).toHaveBeenCalledWith('ws-a');
    expect(mocks.executions).toHaveBeenCalledTimes(1);
  });

  it('rejects a valid key presented for another workspace', async () => {
    mocks.rows = [keyRow(null)];
    expect((await call({ wsId: 'ws-b' })).status).toBe(400);
    expectNoAnalyticsRead();
  });

  it('answers expired, wrong-secret and unknown keys identically', async () => {
    mocks.rows = [keyRow('2026-12-06T01:00:00.000Z')];
    const expired = await snapshot(await call());
    mocks.rows = [keyRow(null)];
    const wrongSecret = await snapshot(
      await call({ secret: 'synthetic-wrong-secret' })
    );
    const unknown = await snapshot(await call({ id: 'missing' }));
    expect(expired).toEqual(wrongSecret);
    expect(expired).toEqual(unknown);
    expect(expired).toEqual({
      status: 400,
      body: 'Invalid accessId or accessKey',
      headers: [['content-type', 'text/plain;charset=UTF-8']],
    });
    expectNoAnalyticsRead();
  });
});
