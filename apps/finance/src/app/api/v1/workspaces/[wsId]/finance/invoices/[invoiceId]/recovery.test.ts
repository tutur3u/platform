import { beforeEach, describe, expect, it, vi } from 'vitest';

// Route behaviour inside an enabled Invoices module; the gate has its own suite.
vi.mock('@/lib/invoice-route-access');

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
  linkedAccess: vi.fn(),
}));
vi.mock('@tuturuuu/apis/finance/transfers/linked-transaction-access', () => ({
  validateLinkedTransactionAccess: mocks.linkedAccess,
}));
vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.access,
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(),
}));

import { DELETE, PUT } from './route';

const invoiceId = '11111111-1111-4111-8111-111111111111';
const params = { params: Promise.resolve({ wsId: 'personal', invoiceId }) };
const [dong, otherDong, dollar] = [1, 2, 3].map(
  (n) => `22222222-2222-4222-8222-22222222222${n}`
) as [string, string, string];
const currencies: Record<string, string> = {
  [dong]: 'VND',
  [otherDong]: 'VND',
  [dollar]: 'USD',
};
const request = (method: string, body?: unknown) =>
  new Request('https://finance.test/invoice', {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
describe('atomic invoice mutations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const builder = {
      select: () => builder,
      eq: () => builder,
      limit: () => builder,
      maybeSingle: mocks.maybeSingle,
    };
    let walletId = '';
    const walletBuilder = {
      select: () => walletBuilder,
      eq: (column: string, value: string) => {
        if (column === 'id') walletId = value;
        return walletBuilder;
      },
      maybeSingle: async () => ({
        data: { id: walletId, currency: currencies[walletId] },
        error: null,
      }),
    };
    mocks.access.mockResolvedValue({
      context: {
        normalizedWsId: 'workspace-id',
        user: { id: 'actor-id' },
        permissions: { withoutPermission: () => false },
        sbAdmin: {
          rpc: mocks.rpc,
          from: () => builder,
          schema: () => ({ from: () => walletBuilder }),
        },
      },
    });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.maybeSingle.mockResolvedValue({
      data: { id: invoiceId, wallet_id: 'wallet-id' },
      error: null,
    });
  });
  it('keeps the invoice when its payment is a transfer out of reach', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        id: invoiceId,
        transaction_id: 'transaction-id',
        wallet_id: 'wallet-id',
      },
      error: null,
    });
    mocks.linkedAccess.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await PUT(request('PUT', { note: 'x' }), params)).status).toBe(403);
    expect(mocks.linkedAccess).toHaveBeenCalledWith(
      expect.objectContaining({ normalizedWsId: 'workspace-id' }),
      ['transaction-id'],
      'update'
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('uses one actor-stamped RPC instead of sequential destructive writes', async () => {
    expect((await DELETE(request('DELETE'), params)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'admin_delete_finance_invoice',
      {
        p_ws_id: 'workspace-id',
        p_invoice_id: invoiceId,
        p_actor_id: 'actor-id',
      }
    );
  });
  it('fails closed if recovery migration is not deployed', async () => {
    mocks.rpc.mockResolvedValue({ error: { code: 'PGRST202' } });
    expect((await DELETE(request('DELETE'), params)).status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('rejects deletion of invoices with unrelated transaction links', async () => {
    mocks.rpc.mockResolvedValue({ error: { code: '23503' } });
    expect((await DELETE(request('DELETE'), params)).status).toBe(409);
  });
  it('reports a raced or missing invoice instead of false success', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect((await DELETE(request('DELETE'), params)).status).toBe(404);
  });
  it('preserves omitted fields and records the update actor', async () => {
    expect(
      (await PUT(request('PUT', { note: 'Changed' }), params)).status
    ).toBe(200);
    const payload = mocks.rpc.mock.calls[0]?.[1];
    expect(payload.p_actor_id).toBe('actor-id');
    expect(JSON.parse(JSON.stringify(payload.p_payload))).toEqual({
      note: 'Changed',
    });
  });
  it('supports deliberately clearing a note', async () => {
    expect((await PUT(request('PUT', { note: null }), params)).status).toBe(
      200
    );
    expect(mocks.rpc.mock.calls[0]?.[1].p_payload.note).toBeNull();
  });
  it.each([
    ['its own wallet', dong, 900, 100, dong, 200],
    ['a wallet in the same currency', dong, 900, 100, otherDong, 200],
    ['a wallet in another currency', dong, 10_400, 600, dollar, 409],
    ['a dollar wallet it already has', dollar, 19.99, 980.01, dollar, 200],
    ['another currency, never rounded', dong, 10_400, 0, dollar, 200],
  ])(
    'saves a rounded invoice with %s',
    async (_, from, price, diff, to, status) => {
      mocks.maybeSingle.mockResolvedValue({
        data: { id: invoiceId, wallet_id: from, price, total_diff: diff },
        error: null,
      });
      const response = await PUT(
        request('PUT', { note: 'Same', wallet_id: to }),
        params
      );
      expect(response.status).toBe(status);
      expect(mocks.rpc).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
      if (status === 409)
        expect((await response.json()).code).toBe(
          'INVOICE_ROUNDING_NOT_ALLOWED'
        );
    }
  );
  it('rejects invalid JSON', async () => {
    expect(
      (
        await PUT(
          new Request('https://finance.test/invoice', {
            method: 'PUT',
            body: '{',
          }),
          params
        )
      ).status
    ).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
