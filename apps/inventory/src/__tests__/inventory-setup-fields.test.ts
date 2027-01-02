import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@tuturuuu/inventory-core/commerce/auth', () => ({
  authorizeInventoryWorkspace: mocks.authorize,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const client = {
      from: () => ({ insert: mocks.insert, update: mocks.update }),
      schema: () => client,
    };
    return client;
  },
}));

import { POST as createCategory } from '@/app/api/v1/workspaces/[wsId]/product-categories/route';
import { PUT as updateSupplier } from '@/app/api/v1/workspaces/[wsId]/product-suppliers/[supplierId]/route';
import { POST as createSupplier } from '@/app/api/v1/workspaces/[wsId]/product-suppliers/route';
import { POST as createWarehouse } from '@/app/api/v1/workspaces/[wsId]/product-warehouses/route';

const request = (method: string, body: unknown) =>
  new Request('https://example.invalid/api', {
    body: JSON.stringify(body),
    method,
  });
const params = { params: Promise.resolve({ wsId: 'personal' }) };
const extra = {
  created_at: '2020-01-01T00:00:00Z',
  id: 'chosen-id',
  ws_id: 'workspace-b',
};

describe('inventory setup records', () => {
  const filters: [string, unknown][] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    filters.length = 0;
    mocks.authorize.mockResolvedValue({
      ok: true,
      value: {
        permissions: { containsPermission: () => true },
        wsId: 'workspace-a',
      },
    });
    mocks.insert.mockResolvedValue({ error: null });
    mocks.update.mockImplementation(() => {
      const query = {
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        error: null,
      };
      return query;
    });
  });

  it.each([
    ['category', createCategory],
    ['supplier', createSupplier],
    ['warehouse', createWarehouse],
  ])(
    'creates a %s from its name and the route workspace',
    async (_, create) => {
      const response = await create(
        request('POST', { name: ' Main ', ...extra }),
        params
      );

      expect(response.status).toBe(200);
      expect(mocks.insert).toHaveBeenCalledWith({
        name: 'Main',
        ws_id: 'workspace-a',
      });
    }
  );

  it('updates only the name of a supplier', async () => {
    const response = await updateSupplier(
      request('PUT', { name: 'Main', ...extra }),
      {
        params: Promise.resolve({ supplierId: 'supplier-1', wsId: 'personal' }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ name: 'Main' });
    expect(filters).toEqual([
      ['id', 'supplier-1'],
      ['ws_id', 'workspace-a'],
    ]);
  });

  it('refuses a supplier update without a name', async () => {
    const response = await updateSupplier(request('PUT', extra), {
      params: Promise.resolve({ supplierId: 'supplier-1', wsId: 'personal' }),
    });

    expect(response.status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
