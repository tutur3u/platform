import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as deleteWarehouse } from '@/app/api/v1/workspaces/[wsId]/inventory/warehouses/[warehouseId]/route';
import { DELETE as deleteUnit } from '@/app/api/v1/workspaces/[wsId]/product-units/[unitId]/route';
import { DELETE as deleteProductWarehouse } from '@/app/api/v1/workspaces/[wsId]/product-warehouses/[warehouseId]/route';

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  authorize: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/inventory-core/commerce/auth', () => ({
  authorizeInventoryWorkspace: mocks.authorize,
}));
vi.mock('@tuturuuu/inventory-core/audit', () => ({
  createInventoryAuditLog: mocks.audit,
  diffInventoryAuditFields: vi.fn(),
}));
vi.mock('@tuturuuu/inventory-core/actor', () => ({
  getInventoryActorContext: vi.fn(async () => ({ userId: 'user-1' })),
}));

type Row = Record<string, string>;
type Failure = { code?: string; message: string };

function database(
  tables: Record<string, Row[]>,
  failures: { remove?: Failure; read?: string } = {}
) {
  const reads: string[] = [];
  const from = (table: string) => {
    const filters: [string, string][] = [];
    let removing = false;
    const run = () => {
      reads.push(table);
      if (removing && failures.remove) {
        return { data: null, error: failures.remove };
      }
      if (!removing && failures.read === table) {
        return { data: null, error: { message: 'read failed' } };
      }
      const rows = (tables[table] ?? []).filter((row) =>
        filters.every(([column, value]) => row[column] === value)
      );
      if (removing) {
        tables[table] = (tables[table] ?? []).filter(
          (row) => !rows.includes(row)
        );
      }
      return { data: rows, error: null };
    };
    const query = {
      delete: () => {
        removing = true;
        return query;
      },
      eq: (column: string, value: string) => {
        filters.push([column, value]);
        return query;
      },
      limit: () => query,
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: data?.[0] ?? null, error };
      },
      select: () => query,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve),
    };
    return query;
  };
  mocks.createAdminClient.mockResolvedValue({ from, schema: () => ({ from }) });
  return { reads, tables };
}

const request = new Request('https://app.example.com/api', {
  method: 'DELETE',
});

const ADDRESSES = [
  {
    column: 'warehouse_id',
    kind: 'WAREHOUSE',
    name: 'inventory/warehouses',
    remove: () =>
      deleteWarehouse(request, {
        params: Promise.resolve({ warehouseId: 'record', wsId: 'personal' }),
      }),
    table: 'inventory_warehouses',
  },
  {
    column: 'warehouse_id',
    kind: 'WAREHOUSE',
    name: 'product-warehouses',
    remove: () =>
      deleteProductWarehouse(request, {
        params: Promise.resolve({ warehouseId: 'record', wsId: 'personal' }),
      }),
    table: 'inventory_warehouses',
  },
  {
    column: 'unit_id',
    kind: 'UNIT',
    name: 'product-units',
    remove: () =>
      deleteUnit(request, {
        params: Promise.resolve({ unitId: 'record', wsId: 'personal' }),
      }),
    table: 'inventory_units',
  },
];

describe.each(ADDRESSES)('DELETE $name', ({ column, kind, remove, table }) => {
  const record = { id: 'record', name: 'Main', ws_id: 'ws-1' };
  const line = { invoice_id: 'invoice', [column]: 'record' };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.authorize.mockResolvedValue({
      ok: true,
      value: {
        permissions: {
          containsPermission: (id: string) => id === 'delete_inventory',
        },
        wsId: 'ws-1',
      },
    });
  });

  it('keeps a record that an invoice uses', async () => {
    const db = database({
      finance_invoice_products: [line],
      [table]: [record],
    });
    const response = await remove();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: `${kind}_HAS_INVOICES`,
    });
    expect(db.tables[table]).toEqual([record]);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('keeps a record that products or stock use', async () => {
    const db = database({
      inventory_products: [{ product_id: 'product', [column]: 'record' }],
      [table]: [record],
    });
    const response = await remove();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: kind === 'UNIT' ? 'UNIT_HAS_PRODUCTS' : 'WAREHOUSE_HAS_STOCK',
    });
    expect(db.tables[table]).toEqual([record]);
  });

  it('deletes an unused record and records who did it', async () => {
    const db = database({
      finance_invoice_products: [{ invoice_id: 'invoice', [column]: 'other' }],
      [table]: [record],
    });
    expect((await remove()).status).toBe(200);
    expect(db.tables[table]).toEqual([]);
    expect(mocks.audit).toHaveBeenCalledOnce();
  });

  it('does not tell that a record of another workspace is in use', async () => {
    const other = { ...record, ws_id: 'ws-2' };
    const db = database({ finance_invoice_products: [line], [table]: [other] });
    expect((await remove()).status).toBe(404);
    expect(db.reads).toEqual([table]);
    expect(db.tables[table]).toEqual([other]);
  });

  it('refuses a member without the right before it reads anything', async () => {
    const db = database({ [table]: [record] });
    mocks.authorize.mockResolvedValue({
      ok: true,
      value: { permissions: { containsPermission: () => false }, wsId: 'ws-1' },
    });
    expect((await remove()).status).toBe(403);
    expect(db.reads).toEqual([]);
  });

  it('keeps the record when the invoices cannot be read', async () => {
    const db = database(
      { [table]: [record] },
      { read: 'finance_invoice_products' }
    );
    expect((await remove()).status).toBe(500);
    expect(db.tables[table]).toEqual([record]);
  });

  it.each([
    [{ code: '23503', message: `${kind}_HAS_INVOICES` }, 409, '_HAS_INVOICES'],
    [{ code: '23503', message: 'foreign key' }, 409, '_IN_USE'],
    [{ code: '23514', message: 'merged' }, 409, '_IN_USE'],
  ])('explains a refusal by the database: %o', async (failure, status, end) => {
    database({ [table]: [record] }, { remove: failure });
    const response = await remove();
    expect(response.status).toBe(status);
    expect((await response.json()).code).toBe(`${kind}${end}`);
  });

  it('answers any other database failure with a fixed message', async () => {
    database(
      { [table]: [record] },
      { remove: { code: '57014', message: 'private detail' } }
    );
    const response = await remove();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('private');
  });
});
