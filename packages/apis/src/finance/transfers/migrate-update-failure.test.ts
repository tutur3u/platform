import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinanceRouteAuthContext } from '../request-access';

// Migrating an existing pair into a transfer (PATCH) links the pair, then
// updates both rows. If the update fails, the route must leave every row in
// place: no delete on any table, the link kept, an integrity incident
// recorded and a 500. The context models finance app sessions and CLI
// tokens, where the request client is the service-role client too.

const WS_ID = '00000000-0000-0000-0000-000000000000';
const ORIGIN_TX = '11111111-1111-4111-8111-111111111111';
const DESTINATION_TX = '22222222-2222-4222-8222-222222222222';
const ORIGIN_WALLET = '11111111-1111-1111-1111-111111111111';
const DESTINATION_WALLET = '22222222-2222-2222-2222-222222222222';

type Call = {
  table: string;
  op: 'select' | 'insert' | 'upsert' | 'update' | 'delete';
  columns?: string;
  payload?: unknown;
};

const mocks = vi.hoisted(() => {
  const calls: Call[] = [];
  const state = {
    linkError: null as { code: string; message: string } | null,
    upsertError: null as { message: string } | null,
  };
  const notify = vi.fn();
  const getPermissions = vi.fn();

  const respond = (call: Call) => {
    if (call.table === 'workspace_wallet_transfers') {
      return call.op === 'select'
        ? { data: [], error: null }
        : { data: null, error: state.linkError };
    }
    if (call.table === 'wallet_transactions') {
      if (call.op === 'upsert') return { data: null, error: state.upsertError };
      if (call.op === 'select') {
        return {
          data: [
            { id: ORIGIN_TX, wallet_id: ORIGIN_WALLET },
            { id: DESTINATION_TX, wallet_id: DESTINATION_WALLET },
          ],
          error: null,
        };
      }
    }
    if (call.table === 'private.workspace_wallets' && call.op === 'select') {
      return {
        data: [
          { id: ORIGIN_WALLET, currency: 'VND' },
          { id: DESTINATION_WALLET, currency: 'VND' },
        ],
        error: null,
      };
    }
    throw new Error(`Unexpected ${call.op} on ${call.table}`);
  };

  // A query builder that records each awaited operation.
  const builder = (table: string) => {
    const call: Call = { table, op: 'select' };
    const query = {
      select: (columns?: string) => {
        call.columns = columns;
        return query;
      },
      insert: (payload: unknown) => {
        Object.assign(call, { op: 'insert', payload });
        return query;
      },
      upsert: (payload: unknown) => {
        Object.assign(call, { op: 'upsert', payload });
        return query;
      },
      update: (payload: unknown) => {
        Object.assign(call, { op: 'update', payload });
        return query;
      },
      delete: () => {
        call.op = 'delete';
        return query;
      },
      eq: () => query,
      in: () => query,
      or: () => query,
      then: (
        resolve: (value: unknown) => unknown,
        reject?: (reason: unknown) => unknown
      ) => {
        calls.push({ ...call });
        return Promise.resolve()
          .then(() => respond(call))
          .then(resolve, reject);
      },
    };
    return query;
  };

  const serviceClient = {
    from: (table: string) => builder(table),
    schema: (schema: string) => ({
      from: (table: string) => builder(`${schema}.${table}`),
      rpc: vi.fn(async (fn: string) => {
        if (
          schema === 'private' &&
          fn === 'lookup_finance_instrument_transaction_link'
        ) {
          return { data: null, error: null };
        }
        throw new Error(`Unexpected ${schema} rpc: ${fn}`);
      }),
    }),
  };

  return { calls, getPermissions, notify, serviceClient, state };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock('./integrity', () => ({
  notifyTransferIntegrityIncident: mocks.notify,
}));

// Role whitelist enforcement is covered by finance-write-boundaries.test.ts.
vi.mock('../workspace-references', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workspace-references')>()),
  validateFinanceWalletWriteAccess: vi.fn().mockResolvedValue(null),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  getWorkspaceConfig: vi.fn(),
  normalizeWorkspaceId: vi.fn(async () => WS_ID),
  verifyWorkspaceMembershipType: vi.fn(),
}));

const appSessionContext = {
  sbAdmin: mocks.serviceClient,
  supabase: mocks.serviceClient,
  user: { aud: 'authenticated', id: 'user-1' },
} as unknown as FinanceRouteAuthContext;

const migrateRequest = () =>
  new Request('http://localhost/api/workspaces/ws-1/transfers', {
    method: 'PATCH',
    body: JSON.stringify({
      origin_transaction_id: ORIGIN_TX,
      destination_transaction_id: DESTINATION_TX,
      origin_wallet_id: ORIGIN_WALLET,
      destination_wallet_id: DESTINATION_WALLET,
      amount: 25,
      taken_at: '2026-03-30T08:00:00.000Z',
      description: 'Migrated transfer',
    }),
    headers: { 'Content-Type': 'application/json' },
  });

const routeParams = () => ({ params: Promise.resolve({ wsId: WS_ID }) });

describe('transfer migration when the row update fails', () => {
  beforeEach(() => {
    mocks.calls.length = 0;
    mocks.state.linkError = null;
    mocks.state.upsertError = null;
    mocks.notify.mockReset();
    mocks.getPermissions.mockResolvedValue({
      wsId: WS_ID,
      withoutPermission: () => false,
    });
  });

  it('keeps every row, records an incident and returns 500', async () => {
    mocks.state.upsertError = { message: 'synthetic update failure' };
    const { PATCH } = await import('./route.js');

    const response = await PATCH(
      migrateRequest(),
      routeParams(),
      appSessionContext
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      message: 'Error updating transfer transactions',
    });
    expect(mocks.calls.filter((call) => call.op === 'delete')).toEqual([]);
    expect(
      mocks.calls.filter(
        (call) =>
          call.table === 'workspace_wallet_transfers' && call.op === 'insert'
      )
    ).toHaveLength(1);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith({
      wsId: WS_ID,
      fromTransactionId: ORIGIN_TX,
      toTransactionId: DESTINATION_TX,
      updateError: 'synthetic update failure',
    });
  });

  it('changes nothing when another request links a row first', async () => {
    mocks.state.linkError = {
      code: '23505',
      message: 'A transaction can belong to one transfer only',
    };
    const { PATCH } = await import('./route.js');

    const response = await PATCH(
      migrateRequest(),
      routeParams(),
      appSessionContext
    );

    expect(response.status).toBe(409);
    expect(
      mocks.calls.filter((call) => call.table === 'wallet_transactions')
    ).toEqual([expect.objectContaining({ op: 'select' })]);
  });

  it('still links and updates the pair when the update succeeds', async () => {
    const { PATCH } = await import('./route.js');

    const response = await PATCH(
      migrateRequest(),
      routeParams(),
      appSessionContext
    );

    expect(response.status).toBe(200);
    expect(mocks.calls.filter((call) => call.op === 'delete')).toEqual([]);
    expect(
      mocks.calls.filter(
        (call) => call.table === 'wallet_transactions' && call.op === 'upsert'
      )
    ).toHaveLength(1);
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
