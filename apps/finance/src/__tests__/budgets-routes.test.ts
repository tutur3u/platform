import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const budgetList = vi.fn();
  const budgetInsertSingle = vi.fn();
  const budgetDeleteMaybeSingle = vi.fn();
  const budgetStatusRpc = vi.fn();
  const reportCurrencyRpc = vi.fn();
  const getUser = vi.fn();

  const sessionSupabase = {
    auth: {
      getUser,
    },
    from: vi.fn((table: string) => {
      if (table === 'finance_budgets') {
        throw new Error(
          'finance_budgets should be queried with the admin client'
        );
      }

      throw new Error(`Unexpected session table: ${table}`);
    }),
  };

  const adminSupabase = {
    from: vi.fn((table: string) => {
      if (table !== 'finance_budgets') {
        throw new Error(`Unexpected admin table: ${table}`);
      }

      return {
        select: vi.fn(() => ({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: budgetList,
              maybeSingle: budgetDeleteMaybeSingle,
            }),
          }),
        })),
        insert: vi.fn(() => ({
          select: vi.fn().mockReturnValue({
            single: budgetInsertSingle,
          }),
        })),
        delete: vi.fn(() => ({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                maybeSingle: budgetDeleteMaybeSingle,
              }),
            }),
          }),
        })),
      };
    }),
    rpc: budgetStatusRpc,
    schema: vi.fn(() => ({ rpc: reportCurrencyRpc })),
  };

  const permissions = {
    containsPermission: vi.fn(() => true),
    membershipType: 'MEMBER',
    permissions: ['manage_finance'],
    withoutPermission: vi.fn(() => false),
    wsId: 'normalized-ws',
  };

  return {
    adminSupabase,
    budgetDeleteMaybeSingle,
    budgetInsertSingle,
    budgetList,
    budgetStatusRpc,
    getUser,
    permissions,
    reportCurrencyRpc,
    sessionSupabase,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(() => Promise.resolve(mocks.permissions)),
  normalizeWorkspaceId: vi.fn(() => Promise.resolve('normalized-ws')),
}));

describe('budget routes', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          email: 'finance@example.com',
          id: 'user-1',
        },
      },
      error: null,
    });
    mocks.reportCurrencyRpc.mockResolvedValue({ data: 'USD', error: null });
  });

  it('lists budgets through the admin client', async () => {
    mocks.budgetList.mockResolvedValue({
      data: [{ id: 'budget-1', name: 'Operations', spent: 8_000_000 }],
      error: null,
    });
    mocks.budgetStatusRpc.mockResolvedValue({
      data: [{ budget_id: 'budget-1', spent: 4_000_000 }],
      error: null,
    });

    const { GET } =
      await import('@/app/api/v1/workspaces/[wsId]/finance/budgets/route');

    const response = await GET(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/finance/budgets'
      ),
      {
        params: Promise.resolve({ wsId: 'ws-1' }),
      }
    );

    if (!response) {
      throw new Error('GET handler did not return a response');
    }
    expect(response.status).toBe(200);
    expect(mocks.adminSupabase.from).toHaveBeenCalledWith('finance_budgets');
    expect(mocks.reportCurrencyRpc).toHaveBeenCalledWith(
      'finance_report_currency',
      { _wallet_ids: undefined, _ws_id: 'normalized-ws' }
    );
    // The stored total runs since the start date; the list shows this period.
    await expect(response.json()).resolves.toEqual([
      {
        currency: 'USD',
        id: 'budget-1',
        name: 'Operations',
        spent: 4_000_000,
      },
    ]);
  });

  it('fails the list rather than showing spending of the wrong period', async () => {
    mocks.budgetList.mockResolvedValue({
      data: [{ id: 'budget-1', name: 'Operations', spent: 8_000_000 }],
      error: null,
    });
    mocks.budgetStatusRpc.mockResolvedValue({
      data: null,
      error: { message: 'timeout' },
    });

    const { GET } =
      await import('@/app/api/v1/workspaces/[wsId]/finance/budgets/route');
    const response = await GET(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/finance/budgets'
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response?.status).toBe(500);
  });

  it('creates budgets through the admin client', async () => {
    mocks.budgetInsertSingle.mockResolvedValue({
      data: { id: 'budget-1', name: 'Operations' },
      error: null,
    });
    mocks.budgetStatusRpc.mockResolvedValue({ data: [], error: null });

    const { POST } =
      await import('@/app/api/v1/workspaces/[wsId]/finance/budgets/route');

    const response = await POST(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/finance/budgets',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: 'Operations',
            amount: 1000,
            period: 'monthly',
            start_date: '2026-03-18',
          }),
        }
      ),
      {
        params: Promise.resolve({ wsId: 'ws-1' }),
      }
    );

    if (!response) {
      throw new Error('POST handler did not return a response');
    }
    expect(response.status).toBe(200);
    expect(mocks.adminSupabase.from).toHaveBeenCalledWith('finance_budgets');
  });

  it('loads budget status through the admin client RPC', async () => {
    mocks.budgetStatusRpc.mockResolvedValue({
      data: [{ budget_id: 'budget-1', percentage_used: 95 }],
      error: null,
    });

    const { GET } =
      await import('@/app/api/v1/workspaces/[wsId]/finance/budgets/status/route');

    const response = await GET(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/finance/budgets/status'
      ),
      {
        params: Promise.resolve({ wsId: 'ws-1' }),
      }
    );

    if (!response) {
      throw new Error('GET handler did not return a response');
    }
    expect(response.status).toBe(200);
    expect(mocks.budgetStatusRpc).toHaveBeenCalledWith('get_budget_status', {
      _ws_id: 'normalized-ws',
    });
    await expect(response.json()).resolves.toEqual([
      { budget_id: 'budget-1', currency: 'USD', percentage_used: 95 },
    ]);
  });

  it.each([
    ['works before the database can name the currency', 'PGRST202', 200],
    ['fails rather than showing amounts in a guessed currency', '57014', 500],
  ])('%s', async (_name, code, status) => {
    mocks.budgetStatusRpc.mockResolvedValue({
      data: [{ budget_id: 'budget-1', percentage_used: 95 }],
      error: null,
    });
    mocks.reportCurrencyRpc.mockResolvedValue({ data: null, error: { code } });

    const { GET } =
      await import('@/app/api/v1/workspaces/[wsId]/finance/budgets/status/route');
    const response = await GET(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/finance/budgets/status'
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) }
    );

    expect(response?.status).toBe(status);
    if (status === 200)
      await expect(response?.json()).resolves.toEqual([
        { budget_id: 'budget-1', percentage_used: 95 },
      ]);
  });

  it('deletes budgets through the admin client', async () => {
    mocks.budgetDeleteMaybeSingle.mockResolvedValue({
      data: { id: 'budget-1' },
      error: null,
    });

    const { DELETE } =
      await import('@/app/api/v1/workspaces/[wsId]/finance/budgets/[budgetId]/route');

    const response = await DELETE(
      new NextRequest(
        'http://localhost/api/v1/workspaces/ws-1/finance/budgets/11111111-1111-4111-8111-111111111111',
        { method: 'DELETE' }
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
          budgetId: '11111111-1111-4111-8111-111111111111',
        }),
      }
    );

    if (!response) {
      throw new Error('DELETE handler did not return a response');
    }
    expect(response.status).toBe(200);
    expect(mocks.adminSupabase.from).toHaveBeenCalledWith('finance_budgets');
  });
});
