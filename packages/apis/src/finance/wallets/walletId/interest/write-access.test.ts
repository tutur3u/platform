import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getAccessibleWallet = vi.hoisted(() => vi.fn());

vi.mock('../../wallet-access', () => ({ getAccessibleWallet }));

import { DELETE as deleteConfig, PUT as updateConfig } from './config/route';
import { GET as listRates, POST as createRate } from './rates/route';
import { POST as createConfig } from './route';

type Call = { table: string; method: string; args: unknown[] };
type Result = { data: unknown; error: unknown };

/** Records every call and answers each `from()` chain with the next result. */
function createDatabase(results: Result[]) {
  const calls: Call[] = [];
  const from = vi.fn((table: string) => {
    const result = results.shift() ?? { data: null, error: null };
    const chain: Record<string, unknown> = {
      then: (resolve: (value: Result) => unknown) =>
        Promise.resolve(result).then(resolve),
    };
    for (const method of [
      'select',
      'insert',
      'update',
      'delete',
      'eq',
      'order',
      'single',
    ]) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return chain;
      };
    }
    return chain;
  });
  return { calls, client: { from } };
}

// Signed-in users cannot read private.workspace_wallets, which the row
// policies of both interest tables depend on.
const userClient = {
  from: vi.fn(() => {
    throw new Error('permission denied for table workspace_wallets');
  }),
};

const params = {
  params: Promise.resolve({ wsId: 'ws-1', walletId: 'wallet-1' }),
};

function request(method: string, body?: unknown) {
  return new Request('http://localhost/interest', {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function allow(results: Result[]) {
  const database = createDatabase(results);
  getAccessibleWallet.mockResolvedValue({
    context: {
      normalizedWsId: 'ws-1',
      sbAdmin: database.client,
      supabase: userClient,
    },
    wallet: { id: 'wallet-1' },
  });
  return database;
}

const ok = (data: unknown): Result => ({ data, error: null });

const routes = [
  {
    name: 'enable interest',
    permission: 'update_wallets',
    run: () =>
      createConfig(
        request('POST', { provider: 'zalopay', zalopay_tier: 'gold' }),
        params
      ),
    results: () => [ok(null), ok({ id: 'config-1' }), ok(null)],
    status: 201,
  },
  {
    name: 'change interest settings',
    permission: 'update_wallets',
    run: () => updateConfig(request('PUT', { enabled: false }), params),
    results: () => [
      ok({ id: 'config-1', provider: 'zalopay' }),
      ok({ id: 'config-1', enabled: false }),
    ],
    status: 200,
  },
  {
    name: 'remove interest',
    permission: 'update_wallets',
    run: () => deleteConfig(request('DELETE'), params),
    results: () => [ok(null)],
    status: 200,
  },
  {
    name: 'list rates',
    permission: 'view_transactions',
    run: () => listRates(request('GET'), params),
    results: () => [ok({ id: 'config-1' }), ok([{ id: 'rate-1' }])],
    status: 200,
  },
  {
    name: 'add a rate',
    permission: 'update_wallets',
    run: () =>
      createRate(
        request('POST', { annual_rate: 4, effective_from: '2026-12-31' }),
        params
      ),
    results: () => [ok({ id: 'config-1' }), ok({ id: 'rate-1' })],
    status: 201,
  },
];

describe('wallet interest storage access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(routes)('$name works after the wallet check', async (route) => {
    const database = allow(route.results());

    const response = await route.run();

    expect(response.status).toBe(route.status);
    expect(getAccessibleWallet).toHaveBeenCalledWith(
      expect.objectContaining({
        requiredPermission: route.permission,
        walletId: 'wallet-1',
        wsId: 'ws-1',
      })
    );
    expect(userClient.from).not.toHaveBeenCalled();
    expect(database.calls).not.toHaveLength(0);
  });

  it.each(routes)(
    '$name stops when the wallet check refuses',
    async (route) => {
      const database = createDatabase([]);
      getAccessibleWallet.mockResolvedValue({
        response: NextResponse.json(
          { message: 'Wallet not found' },
          { status: 404 }
        ),
        context: { sbAdmin: database.client, supabase: userClient },
      });

      const response = await route.run();

      expect(response.status).toBe(404);
      expect(database.client.from).not.toHaveBeenCalled();
      expect(userClient.from).not.toHaveBeenCalled();
    }
  );

  it('limits every write to the checked wallet or its own config', async () => {
    const created = allow([ok(null), ok({ id: 'config-1' }), ok(null)]);
    await createConfig(request('POST', { provider: 'zalopay' }), params);
    const inserts = created.calls.filter((call) => call.method === 'insert');
    expect(inserts).toEqual([
      expect.objectContaining({
        table: 'wallet_interest_configs',
        args: [expect.objectContaining({ wallet_id: 'wallet-1' })],
      }),
      expect.objectContaining({
        table: 'wallet_interest_rates',
        args: [expect.objectContaining({ config_id: 'config-1' })],
      }),
    ]);

    const updated = allow([
      ok({ id: 'config-1', provider: 'zalopay' }),
      ok({ id: 'config-1' }),
    ]);
    await updateConfig(request('PUT', { enabled: true }), params);
    expect(
      updated.calls.filter((call) => call.method === 'eq').map((c) => c.args)
    ).toEqual([
      ['wallet_id', 'wallet-1'],
      ['id', 'config-1'],
    ]);

    const removed = allow([ok(null)]);
    await deleteConfig(request('DELETE'), params);
    expect(removed.calls).toEqual([
      expect.objectContaining({ method: 'delete' }),
      expect.objectContaining({
        method: 'eq',
        args: ['wallet_id', 'wallet-1'],
      }),
    ]);
  });
});
