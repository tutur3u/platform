import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = '16810000-0000-4000-8000-000000000010';
const TX_1 = '16810000-0000-4000-8000-000000000501';
const TX_2 = '16810000-0000-4000-8000-000000000502';
const W_1 = '16810000-0000-4000-8000-000000000101';
const W_2 = '16810000-0000-4000-8000-000000000102';
const USER_ID = '16810000-0000-4000-8000-000000000001';

const state = vi.hoisted(() => ({
  rpcResult: { data: null, error: null } as { data: unknown; error: unknown },
  malformedClient: false,
  denied: [] as string[],
  writes: [] as string[],
}));

function makeAdminClient() {
  const from = vi.fn((table: string) => {
    const q: Record<string, unknown> = {
      select: vi.fn(() => q),
      eq: vi.fn(() => q),
      in: vi.fn(() => q),
      update: vi.fn(() => {
        state.writes.push(`update:${table}`);
        return q;
      }),
      delete: vi.fn(() => {
        state.writes.push(`delete:${table}`);
        return q;
      }),
      insert: vi.fn(() => {
        state.writes.push(`insert:${table}`);
        return q;
      }),
      upsert: vi.fn(() => {
        state.writes.push(`upsert:${table}`);
        return q;
      }),
      maybeSingle: vi.fn(async () => {
        if (table === 'workspace_wallets') {
          return { data: { id: W_1, ws_id: WS_ID }, error: null };
        }
        if (table === 'wallet_transactions') {
          return {
            data: {
              id: TX_1,
              wallet_id: W_1,
              invoice_id: null,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      }),
      single: vi.fn(async () => {
        if (table === 'workspace_wallets') {
          return { data: { id: W_1, ws_id: WS_ID }, error: null };
        }
        return {
          data: {
            id: TX_1,
            wallet_id: W_1,
            is_amount_confidential: false,
            is_description_confidential: false,
            is_category_confidential: false,
          },
          error: null,
        };
      }),
    };
    Object.defineProperty(q, 'then', {
      value(resolve: (value: unknown) => unknown) {
        if (table === 'workspace_wallet_transfers') {
          return Promise.resolve({ data: [], error: null }).then(resolve);
        }
        if (table === 'wallet_transactions') {
          return Promise.resolve({
            data: [
              {
                id: TX_1,
                wallet_id: W_1,
                is_amount_confidential: false,
                is_description_confidential: false,
                is_category_confidential: false,
              },
              {
                id: TX_2,
                wallet_id: W_2,
                is_amount_confidential: false,
                is_description_confidential: false,
                is_category_confidential: false,
              },
            ],
            error: null,
          }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      },
    });
    return q;
  });

  if (state.malformedClient) {
    return {
      from,
      schema: vi.fn(() => ({ from })),
    };
  }
  return {
    from,
    schema: vi.fn(() => ({
      from,
      rpc: vi.fn(async () => state.rpcResult),
    })),
  };
}

function makeSessionClient() {
  const from = vi.fn((table: string) => {
    const q: Record<string, unknown> = {
      select: vi.fn(() => q),
      eq: vi.fn(() => q),
      in: vi.fn(() => q),
    };
    Object.defineProperty(q, 'then', {
      value(resolve: (value: unknown) => unknown) {
        if (table === 'workspace_wallet_transfers') {
          return Promise.resolve({
            data: [{ from_transaction_id: TX_1, to_transaction_id: TX_2 }],
            error: null,
          }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      },
    });
    return q;
  });
  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: USER_ID } },
        error: null,
      })),
    },
    from,
    rpc: vi.fn(async () => ({ data: [], error: null })),
  };
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => makeAdminClient()),
  createClient: vi.fn(async () => makeSessionClient()),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceConfig: vi.fn(async () => null),
  verifyWorkspaceMembershipType: vi.fn(async () => ({
    allowed: true,
    isPersonal: false,
  })),
}));

vi.mock('../request-access', () => ({
  getFinanceRouteContext: vi.fn(async () => ({
    context: {
      normalizedWsId: WS_ID,
      permissions: {
        withoutPermission: vi.fn((id: string) => state.denied.includes(id)),
      },
      sbAdmin: makeAdminClient(),
      supabase: makeSessionClient(),
      user: { id: USER_ID },
    },
    response: null,
  })),
  hasAnyFinancePermission: vi.fn(() => true),
  missingFinancePermissionResponse: vi.fn(),
}));

vi.mock('../workspace-references', () => ({
  validateFinanceReferences: vi.fn(async () => null),
  validateFinanceWalletWriteAccess: vi.fn(async () => null),
}));

vi.mock('../transactions/tag-enrichment', () => ({
  enrichTransactionsWithTags: vi.fn(async (rows: unknown) => rows),
  validateTransactionTagIdsForWorkspace: vi.fn(async () => ({ tagIds: [] })),
}));

vi.mock('../transactions/transactionId/inventory-source', () => ({
  loadInventoryTransactionSource: vi.fn(async () => null),
}));

vi.mock('../transfers/wallet-validation', () => ({
  loadTransferWallets: vi.fn(async () => ({
    originWallet: { id: W_1, ws_id: WS_ID, currency: 'VND' },
    destinationWallet: { id: W_2, ws_id: WS_ID, currency: 'VND' },
  })),
}));

vi.mock('../transfers/transfer-replay', () => ({
  checkTransferReplay: vi.fn(async () => null),
}));

vi.mock('../transfers/integrity', () => ({
  notifyTransferIntegrityIncident: vi.fn(async () => {}),
}));

/** Transaction PUT and DELETE, then transfer PUT and PATCH. */
async function callAllHandlers(onBeforeDeleteFiles: () => Promise<void>) {
  const txMod = await import('../transactions/transactionId/route.js');
  const trMod = await import('../transfers/route.js');

  const putTxRes = await txMod.PUT(
    new Request('http://test/tx', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        amount: -200,
        description: 'edited',
        taken_at: '2026-01-01T00:00:00Z',
        wallet_id: W_1,
      }),
    }),
    { params: Promise.resolve({ wsId: WS_ID, transactionId: TX_1 }) }
  );

  const delTxRes = await txMod.deleteTransaction(
    new Request('http://test/tx', { method: 'DELETE' }),
    { params: Promise.resolve({ wsId: WS_ID, transactionId: TX_1 }) },
    { onBeforeDeleteFiles }
  );

  const putTrRes = await trMod.PUT(
    new Request('http://test/transfers', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        origin_transaction_id: TX_1,
        destination_transaction_id: TX_2,
        origin_wallet_id: W_1,
        destination_wallet_id: W_2,
        amount: 100,
        taken_at: '2026-01-01T00:00:00Z',
      }),
    }),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );

  const migrateTrRes = await trMod.PATCH(
    new Request('http://test/transfers', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        origin_transaction_id: TX_1,
        destination_transaction_id: TX_2,
        origin_wallet_id: W_1,
        destination_wallet_id: W_2,
        amount: 100,
        taken_at: '2026-01-01T00:00:00Z',
      }),
    }),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );
  return [putTxRes, delTxRes, putTrRes, migrateTrRes];
}

describe('Finding 18: all 4 finance mutation handlers fail closed with zero writes or file hooks', () => {
  beforeEach(() => {
    state.writes.length = 0;
    state.malformedClient = false;
    state.denied = [];
    state.rpcResult = { data: null, error: null };
  });

  it.each([
    [
      'PGRST202',
      {
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function' },
      },
      false,
    ],
    [
      '42883',
      {
        data: null,
        error: { code: '42883', message: 'function does not exist' },
      },
      false,
    ],
    [
      'does not exist',
      {
        data: null,
        error: { code: 'XX000', message: 'relation does not exist' },
      },
      false,
    ],
    ['undefined data', { data: undefined, error: null }, false],
    ['malformed client', { data: null, error: null }, true],
  ] as const)(
    'returns 500 with zero writes and zero file hooks across all 4 handlers under %s',
    async (_label, rpcResult, malformed) => {
      state.rpcResult = rpcResult;
      state.malformedClient = malformed;

      const onBeforeDeleteFiles = vi.fn(async () => {});
      const responses = await callAllHandlers(onBeforeDeleteFiles);
      expect(responses.map((res) => res.status)).toEqual([500, 500, 500, 500]);
      expect(onBeforeDeleteFiles).not.toHaveBeenCalled();
      expect(state.writes).toEqual([]);
    }
  );

  it('refuses linked edits with 409 and hides the lot without manage_finance', async () => {
    const lotId = '16810000-0000-4000-8000-000000000301';
    state.rpcResult = {
      data: { link_id: 'link-1', lot_id: lotId, role: 'purchase_out' },
      error: null,
    };
    state.denied = ['manage_finance'];
    const onBeforeDeleteFiles = vi.fn(async () => {});

    for (const res of await callAllHandlers(onBeforeDeleteFiles)) {
      expect(res.status).toBe(409);
      expect(Object.keys(await res.json())).toEqual(['message']);
    }
    expect(onBeforeDeleteFiles).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);

    state.denied = [];
    for (const res of await callAllHandlers(onBeforeDeleteFiles)) {
      expect(await res.json()).toMatchObject({ lotId });
    }
  });
});
