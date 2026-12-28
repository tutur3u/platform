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
  plan: vi.fn(),
  credits: vi.fn(),
  cap: vi.fn(),
  streamText: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => createApiKeyTable(mocks.rows),
}));
vi.mock('@tuturuuu/ai/credits/resolve-plan-model', () => ({
  resolvePlanModel: mocks.plan,
  PlanModelResolutionError: class extends Error {},
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: mocks.credits,
  deductAiCredits: vi.fn(),
}));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: mocks.cap,
}));
vi.mock('ai', () => ({ streamText: mocks.streamText }));
vi.mock('../memory', () => ({ withAiMemory: vi.fn() }));

import { createPOST } from './route';

const SECRET = 'synthetic-access-secret';
let keyHash = '';

beforeAll(async () => {
  keyHash = await hashApiKey(SECRET);
});

function keyRow(expiresAt: string | null): ApiKeyRow {
  return {
    id: 'key-1',
    ws_id: 'ws-a',
    created_by: 'user-1',
    scopes: ['gemini-2.5-flash'],
    key_hash: keyHash,
    expires_at: expiresAt,
  };
}

function request({ id = 'key-1', secret = SECRET, wsId = 'ws-a' } = {}) {
  return new Request('https://example.test/api/ai/generate', {
    method: 'POST',
    body: JSON.stringify({
      prompt: 'Synthetic prompt',
      accessKey: { id, value: secret },
      configs: { wsId, model: 'gemini-2.5-flash' },
    }),
  }) as NextRequest;
}

async function snapshot(response: Response) {
  return {
    status: response.status,
    body: await response.text(),
    headers: [...response.headers.entries()],
  };
}

function expectNoBillingOrProvider() {
  expect(mocks.plan).not.toHaveBeenCalled();
  expect(mocks.credits).not.toHaveBeenCalled();
  expect(mocks.cap).not.toHaveBeenCalled();
  expect(mocks.streamText).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.plan.mockResolvedValue({ modelId: 'google/gemini-3.5-flash-lite' });
  mocks.credits.mockResolvedValue({ allowed: false, errorCode: 'SYNTHETIC' });
});

describe('POST /api/ai/generate key expiry', () => {
  it.each([
    ['an expired key', '2026-12-06T01:59:59.999Z'],
    ['a key expiring exactly at the database clock', DB_NOW],
  ])(
    'rejects %s before plan, credit or provider work',
    async (_, expiresAt) => {
      mocks.rows = [keyRow(expiresAt)];
      const response = await createPOST()(request());
      expect(await snapshot(response)).toMatchObject({
        status: 400,
        body: 'Invalid accessId or accessKey',
      });
      expectNoBillingOrProvider();
    }
  );

  it.each([
    ['a key that never expires', null],
    ['an unexpired key', '2026-12-06T02:00:00.001Z'],
  ])('admits %s and checks the key before credits', async (_, expiresAt) => {
    mocks.rows = [keyRow(expiresAt)];
    const response = await createPOST()(request());
    expect(response.status).toBe(403);
    expect(mocks.plan).toHaveBeenCalledTimes(1);
    expect(mocks.credits).toHaveBeenCalledTimes(1);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it('rejects a valid key presented for another workspace', async () => {
    mocks.rows = [keyRow(null)];
    const response = await createPOST()(request({ wsId: 'ws-b' }));
    expect(response.status).toBe(400);
    expectNoBillingOrProvider();
  });

  it('answers expired, wrong-secret and unknown keys identically', async () => {
    mocks.rows = [keyRow('2026-12-06T01:00:00.000Z')];
    const expired = await snapshot(await createPOST()(request()));
    mocks.rows = [keyRow(null)];
    const wrongSecret = await snapshot(
      await createPOST()(request({ secret: 'synthetic-wrong-secret' }))
    );
    const unknown = await snapshot(
      await createPOST()(request({ id: 'missing' }))
    );
    expect(expired).toEqual(wrongSecret);
    expect(expired).toEqual(unknown);
    expect(expired).toEqual({
      status: 400,
      body: 'Invalid accessId or accessKey',
      headers: [['content-type', 'text/plain;charset=UTF-8']],
    });
    expectNoBillingOrProvider();
  });
});
