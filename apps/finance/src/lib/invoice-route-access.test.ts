import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getWorkspaceFinanceRouteContext: vi.fn(),
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.getWorkspaceFinanceRouteContext,
}));

import {
  FINANCE_INVOICES_DISABLED_CODE,
  getFinanceRouteContext,
} from './invoice-route-access';

type ConfigRead = { data: { value: string } | null; error: unknown };

function createAdmin(read: ConfigRead) {
  const filters: Array<[string, string]> = [];
  const builder = {
    select: () => builder,
    eq: (column: string, value: string) => {
      filters.push([column, value]);
      return builder;
    },
    maybeSingle: async () => read,
  };
  return {
    filters,
    client: { from: vi.fn(() => builder) },
  };
}

function grant(read: ConfigRead) {
  const admin = createAdmin(read);
  const access = {
    context: {
      normalizedWsId: 'ws-resolved',
      permissions: {},
      sbAdmin: admin.client,
      supabase: {},
      user: { id: 'user-1' },
    },
  };
  mocks.getWorkspaceFinanceRouteContext.mockResolvedValue(access);
  return { access, admin };
}

const INVOICES_URL =
  'https://finance.tuturuuu.com/api/v1/workspaces/personal/finance/invoices';

const request = (path = '', init?: RequestInit) =>
  new Request(`${INVOICES_URL}${path}`, init);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('invoice route access (Invoices module gate)', () => {
  it('returns 404 when the workspace has no ENABLE_FINANCE_INVOICES row', async () => {
    grant({ data: null, error: null });

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result.context).toBeUndefined();
    expect(result.response?.status).toBe(404);
    expect(await result.response?.json()).toMatchObject({
      code: FINANCE_INVOICES_DISABLED_CODE,
    });
  });

  it('reads the flag for the resolved workspace id', async () => {
    const { admin } = grant({ data: { value: 'true' }, error: null });

    await getFinanceRouteContext(request(), 'personal');

    expect(admin.client.from).toHaveBeenCalledWith('workspace_configs');
    expect(admin.filters).toEqual([
      ['ws_id', 'ws-resolved'],
      ['id', 'ENABLE_FINANCE_INVOICES'],
    ]);
  });

  it.each(['false', '', '1', 'yes', 'TRUE', ' true '])(
    'keeps the module off for value %j',
    async (value) => {
      grant({ data: { value }, error: null });

      const result = await getFinanceRouteContext(request(), 'personal');

      expect(result.response?.status).toBe(404);
    }
  );

  it('passes the workspace context through when the module is on', async () => {
    const { access } = grant({ data: { value: 'true' }, error: null });

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result).toBe(access);
  });

  it('stays closed with a 503, not the off answer, when the flag lookup errors', async () => {
    grant({ data: null, error: { message: 'boom' } });
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result.context).toBeUndefined();
    expect(result.response?.status).toBe(503);
    expect(await result.response?.json()).toMatchObject({
      code: 'FINANCE_INVOICES_UNAVAILABLE',
    });
    consoleError.mockRestore();
  });

  it.each(['', '/'])(
    'lets the shared sale create (POST /finance/invoices%s) through without reading the flag',
    async (suffix) => {
      const { access, admin } = grant({ data: null, error: null });

      const result = await getFinanceRouteContext(
        request(suffix, { method: 'POST' }),
        'personal'
      );

      expect(result).toBe(access);
      expect(admin.client.from).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['GET', ''],
    ['PUT', '/invoice-1'],
    ['DELETE', '/invoice-1'],
    ['POST', '/invoice-1/restore'],
    ['POST', '/subscription'],
    ['GET', '/analytics'],
  ])('gates %s /finance/invoices%s', async (method, path) => {
    grant({ data: null, error: null });

    const result = await getFinanceRouteContext(
      request(path, { method }),
      'personal'
    );

    expect(result.response?.status).toBe(404);
  });

  it('does not exempt a request because it carries an Inventory session', async () => {
    grant({ data: null, error: null });

    const result = await getFinanceRouteContext(
      request('', {
        headers: {
          authorization: 'Bearer ttr_app_inventory-token',
          cookie: 'tuturuuu_app_session=ttr_app_inventory-token',
        },
      }),
      'personal'
    );

    expect(result.response?.status).toBe(404);
  });

  it('keeps authentication and workspace failures ahead of the module gate', async () => {
    const denied = { response: new Response(null, { status: 401 }) };
    mocks.getWorkspaceFinanceRouteContext.mockResolvedValue(denied);

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result).toBe(denied);
  });
});
