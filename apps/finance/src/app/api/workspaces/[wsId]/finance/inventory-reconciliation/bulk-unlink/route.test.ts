import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  linkedAccess: vi.fn(),
}));

vi.mock('@tuturuuu/apis/finance/transfers/linked-transaction-access', () => ({
  validateLinkedTransactionAccess: mocks.linkedAccess,
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
}));

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(async () => ({})),
}));

const ENTRY = '123e4567-e89b-42d3-a456-426614174001';
const FREE_ENTRY = '123e4567-e89b-42d3-a456-426614174002';
let rows: Record<string, Row[]>;
let withoutConfidential: boolean;
const rpc = vi.fn();

function query(table: string) {
  const q: Record<string, unknown> = { data: rows[table] ?? [], error: null };
  for (const step of ['eq', 'in', 'limit', 'or', 'select']) q[step] = () => q;
  q.not = (key: string) => {
    q.data = (q.data as Row[]).filter((row) => row[key]);
    return q;
  };
  return q;
}
const client = { from: query, rpc, schema: (): unknown => client };

async function unlink() {
  const { POST } = await import('./route');
  return POST(
    new Request('http://localhost/reconciliation/bulk-unlink', {
      body: JSON.stringify({ entryIds: [ENTRY, FREE_ENTRY] }),
      method: 'POST',
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );
}
const called = () => rpc.mock.calls.map(([name]) => name);

beforeEach(() => {
  vi.clearAllMocks();
  withoutConfidential = false;
  rows = {
    inventory_finance_entries: [
      { wallet_transaction_id: 'payment' },
      { wallet_transaction_id: null },
    ],
    wallet_transactions: [{ wallet_id: 'cash' }],
  };
  rpc.mockReset().mockResolvedValue({ data: 2, error: null });
  mocks.linkedAccess.mockResolvedValue(null);
  mocks.getFinanceRouteContext.mockImplementation(async () => ({
    context: {
      normalizedWsId: 'ws-1',
      permissions: {
        withoutPermission: (permission: string) =>
          permission === 'delete_confidential_transactions' &&
          withoutConfidential,
      },
      sbAdmin: client,
      user: { id: 'user-1' },
    },
  }));
});

describe('Inventory Finance bulk unlink route', () => {
  it('deletes the checked payments, then clears every link', async () => {
    const response = await unlink();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      count: 2,
      entries: [ENTRY, FREE_ENTRY].map((entryId) => ({
        entryId,
        status: 'pending',
        transactionId: null,
      })),
    });
    expect(rpc.mock.calls).toEqual([
      [
        'delete_wallet_transactions_checked',
        {
          p_allow_confidential: false,
          p_transaction_ids: ['payment'],
          p_wallet_ids: ['cash'],
          p_ws_id: 'ws-1',
        },
      ],
      [
        'bulk_unlink_inventory_finance_entries',
        {
          p_actor_id: 'user-1',
          p_entry_ids: [ENTRY, FREE_ENTRY],
          p_ws_id: 'ws-1',
        },
      ],
    ]);
  });

  it('removes nothing when an entry is not in this workspace', async () => {
    rows.inventory_finance_entries = [{ wallet_transaction_id: 'payment' }];
    expect((await unlink()).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('removes nothing when a payment is part of a transfer out of reach', async () => {
    mocks.linkedAccess.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await unlink()).status).toBe(403);
    expect(mocks.linkedAccess).toHaveBeenCalledWith(
      expect.objectContaining({ normalizedWsId: 'ws-1' }),
      ['payment'],
      'delete'
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it('removes nothing when a payment is confidential', async () => {
    rows.wallet_transactions = [
      { is_amount_confidential: true, wallet_id: 'cash' },
    ];
    withoutConfidential = true;
    expect((await unlink()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the invoice names the payment',
      { finance_invoices: [{ id: 'invoice' }] },
    ],
    [
      'the payment names the invoice',
      { wallet_transactions: [{ invoice_id: 'invoice', wallet_id: 'cash' }] },
    ],
  ])('removes nothing when %s', async (_link, linked) => {
    Object.assign(rows, linked);
    const response = await unlink();
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: 'PAYMENT_HAS_INVOICE',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(['TRANSACTIONS_CHANGED', 'PAYMENT_HAS_INVOICE'])(
    'keeps the links when the database answers %s',
    async (refusal) => {
      rpc.mockResolvedValue({
        data: null,
        error: { code: '23503', message: refusal },
      });
      expect((await unlink()).status).toBe(409);
      expect(called()).toEqual(['delete_wallet_transactions_checked']);
    }
  );

  it('still unlinks while the database lacks the delete function', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } });
    expect((await unlink()).status).toBe(200);
    expect(called()).toEqual([
      'delete_wallet_transactions_checked',
      'bulk_unlink_inventory_finance_entries',
    ]);
  });
});
