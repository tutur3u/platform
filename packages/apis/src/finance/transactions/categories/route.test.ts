import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  categoriesEq: vi.fn(),
  categoriesOrder: vi.fn(),
  categoriesSelect: vi.fn(),
  order: vi.fn(),
  privateRpc: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('../../request-access', () => {
  return {
    getFinanceRouteContext: (
      ...args: Parameters<typeof mocks.getFinanceRouteContext>
    ) => mocks.getFinanceRouteContext(...args),
    hasAnyFinancePermission: (
      permissions: { withoutPermission: (permission: string) => boolean },
      permissionIds: string[]
    ) =>
      permissionIds.some(
        (permissionId) => !permissions.withoutPermission(permissionId)
      ),
  };
});

describe('transaction categories route', () => {
  const withPermissions = (granted: string[]) => ({
    withoutPermission: vi.fn(
      (permission: string) => !granted.includes(permission)
    ),
  });

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.categoriesOrder.mockResolvedValue({
      data: [
        {
          color: null,
          description: 'School payments',
          icon: null,
          id: 'category-1',
          is_expense: true,
          name: 'Tuition',
        },
      ],
      error: null,
    });
    mocks.categoriesEq.mockReturnValue({
      order: mocks.categoriesOrder,
    });
    mocks.categoriesSelect.mockReturnValue({
      eq: mocks.categoriesEq,
    });
    mocks.order.mockResolvedValue({
      data: [
        {
          amount: 1200,
          description: 'School payments',
          id: 'category-1',
          name: 'Tuition',
          transaction_count: 4,
        },
      ],
      error: null,
    });
    mocks.rpc.mockReturnValue({
      order: mocks.order,
    });
  });

  it.each(['POST', 'PUT'])(
    'requires finance management for a category default via %s',
    async (method) => {
      const query = {
        insert: vi.fn().mockReturnThis(),
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: { id: 'category' } }),
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'category' } }),
      };
      const from = vi.fn(() => query);
      const { POST } = await import('./route.js');
      const { PUT } = await import('./categoryId/route.js');
      const write = async (manage: boolean) => {
        mocks.getFinanceRouteContext.mockResolvedValue({
          context: {
            normalizedWsId: 'canonical',
            permissions: withPermissions([
              'create_transactions',
              'update_transactions',
              ...(manage ? ['manage_finance'] : []),
            ]),
            sbAdmin: { from },
          },
        });
        const params = Promise.resolve({
          wsId: 'personal',
          categoryId: 'category',
        });
        const request = new Request('http://localhost/categories', {
          method,
          body: JSON.stringify({
            name: 'Home',
            is_expense: false,
            exclude_from_everyday: method === 'POST',
          }),
        });
        return method === 'POST'
          ? POST(request, { params })
          : PUT(request, { params });
      };
      expect((await write(false)).status).toBe(403);
      expect(from).not.toHaveBeenCalled();
      expect((await write(true)).status).toBe(200);
      expect(from).toHaveBeenCalledWith('transaction_categories');
      if (method === 'POST') {
        expect(query.insert).toHaveBeenCalledWith(
          expect.objectContaining({
            ws_id: 'canonical',
            exclude_from_everyday: true,
          })
        );
      } else {
        expect(query.update).toHaveBeenCalledWith(
          expect.objectContaining({ exclude_from_everyday: false })
        );
        expect(query.eq.mock.calls).toEqual([
          ['id', 'category'],
          ['ws_id', 'canonical'],
        ]);
      }
    }
  );

  it('lets invoice creators read transaction categories for invoice payment settings', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_invoices']),
        sbAdmin: {
          from: vi.fn((table: string) => {
            if (table !== 'transaction_categories') {
              throw new Error(`Unexpected table: ${table}`);
            }

            return {
              select: mocks.categoriesSelect,
            };
          }),
          rpc: mocks.rpc,
        },
      },
    });

    const { GET } = await import('./route.js');
    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/categories'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      {
        color: null,
        description: 'School payments',
        icon: null,
        id: 'category-1',
        is_expense: true,
        name: 'Tuition',
      },
    ]);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.categoriesSelect).toHaveBeenCalledWith(
      'id,name,description,is_expense,icon,color'
    );
    expect(mocks.categoriesEq).toHaveBeenCalledWith('ws_id', 'ws-1');
  });

  describe('totals', () => {
    const totals = [
      {
        amount: 1200,
        description: 'School payments',
        id: 'category-1',
        name: 'Tuition',
        transaction_count: 4,
      },
    ];
    const missingFunction = {
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    };

    async function getCategories(granted: string[]) {
      mocks.getFinanceRouteContext.mockResolvedValue({
        context: {
          normalizedWsId: 'ws-1',
          permissions: withPermissions(['view_transactions', ...granted]),
          sbAdmin: {
            from: vi.fn(() => ({ select: mocks.categoriesSelect })),
            rpc: mocks.rpc,
            schema: vi.fn((schema: string) => {
              if (schema !== 'private') throw new Error(`Schema ${schema}`);
              return { rpc: mocks.privateRpc };
            }),
          },
          user: { id: 'member-1' },
        },
      });

      const { GET } = await import('./route.js');
      return GET(
        new Request(
          'http://localhost/api/workspaces/ws-1/transactions/categories'
        ),
        { params: Promise.resolve({ wsId: 'ws-1' }) }
      );
    }

    it('come from the transactions the signed-in member may see', async () => {
      mocks.privateRpc.mockResolvedValue({ data: totals, error: null });

      const response = await getCategories([]);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual(totals);
      expect(mocks.privateRpc).toHaveBeenCalledWith(
        'get_transaction_categories_with_amount',
        { _actor_id: 'member-1', _ws_id: 'ws-1' }
      );
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it.each([
      ['a member without finance management', []],
      [
        'a manager without confidential amounts',
        ['manage_finance', 'view_confidential_category'],
      ],
      [
        'a manager without confidential categories',
        ['manage_finance', 'view_confidential_amount'],
      ],
      [
        'a manager limited to expenses',
        [
          'manage_finance',
          'view_confidential_amount',
          'view_confidential_category',
          'view_expenses',
        ],
      ],
    ])('are left out before the migration for %s', async (_, granted) => {
      mocks.privateRpc.mockResolvedValue(missingFunction);

      const response = await getCategories(granted);

      expect(response.status).toBe(200);
      const [category] = await response.json();
      expect(category.name).toBe('Tuition');
      expect(category).not.toHaveProperty('amount');
      expect(category).not.toHaveProperty('transaction_count');
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('stay complete before the migration for a member who sees everything', async () => {
      mocks.privateRpc.mockResolvedValue(missingFunction);

      const response = await getCategories([
        'manage_finance',
        'view_confidential_amount',
        'view_confidential_category',
      ]);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual(totals);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'get_transaction_categories_with_amount_by_workspace',
        { p_ws_id: 'ws-1' }
      );
    });

    it('are left out when the database refuses the caller, as for a guest', async () => {
      mocks.privateRpc.mockResolvedValue({
        data: null,
        error: { code: '42501', message: 'Permission denied' },
      });

      const response = await getCategories([
        'manage_finance',
        'view_confidential_amount',
        'view_confidential_category',
      ]);

      expect(response.status).toBe(200);
      const [category] = await response.json();
      expect(category.name).toBe('Tuition');
      expect(category).not.toHaveProperty('amount');
      expect(category).not.toHaveProperty('transaction_count');
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('fail on any other database error', async () => {
      mocks.privateRpc.mockResolvedValue({
        data: null,
        error: { code: 'XX000', message: 'Internal error' },
      });

      const response = await getCategories(['manage_finance']);

      expect(response.status).toBe(500);
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.categoriesSelect).not.toHaveBeenCalled();
    });
  });

  it('rejects users without transaction view or invoice creation access', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions([]),
        sbAdmin: {
          rpc: mocks.rpc,
        },
      },
    });

    const { GET } = await import('./route.js');
    const response = await GET(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/categories'
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('creates transaction categories with descriptions', async () => {
    const insert = vi.fn((payload) => ({
      select: vi.fn(() => ({
        single: vi.fn().mockResolvedValue({
          data: {
            id: 'category-2',
            ...payload,
          },
          error: null,
        }),
      })),
    }));
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['create_transactions']),
        sbAdmin: {
          from: vi.fn((table: string) => {
            if (table !== 'transaction_categories') {
              throw new Error(`Unexpected table: ${table}`);
            }

            return { insert };
          }),
        },
      },
    });

    const { POST } = await import('./route.js');
    const response = await POST(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/categories',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Travel',
            description: 'Trips and commuting',
            is_expense: true,
            icon: 'plane',
            color: 'blue',
          }),
        }
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalledWith({
      ws_id: 'ws-1',
      name: 'Travel',
      description: 'Trips and commuting',
      is_expense: true,
      icon: 'plane',
      color: 'blue',
    });
    await expect(response.json()).resolves.toEqual({
      message: 'success',
      data: {
        ws_id: 'ws-1',
        id: 'category-2',
        name: 'Travel',
        description: 'Trips and commuting',
        is_expense: true,
        icon: 'plane',
        color: 'blue',
      },
    });
  });

  it('updates transaction category descriptions', async () => {
    const secondEq = vi.fn().mockResolvedValue({ error: null });
    const firstEq = vi.fn(() => ({ eq: secondEq }));
    const update = vi.fn(() => ({ eq: firstEq }));
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: 'ws-1',
        permissions: withPermissions(['update_transactions']),
        sbAdmin: {
          from: vi.fn((table: string) => {
            if (table !== 'transaction_categories') {
              throw new Error(`Unexpected table: ${table}`);
            }

            return { update };
          }),
        },
      },
    });

    const { PUT } = await import('./categoryId/route.js');
    const response = await PUT(
      new Request(
        'http://localhost/api/workspaces/ws-1/transactions/categories/category-2',
        {
          method: 'PUT',
          body: JSON.stringify({
            description: 'Updated description',
          }),
        }
      ),
      {
        params: Promise.resolve({
          categoryId: 'category-2',
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({
      description: 'Updated description',
    });
    expect(firstEq).toHaveBeenCalledWith('id', 'category-2');
    expect(secondEq).toHaveBeenCalledWith('ws_id', 'ws-1');
  });
});
