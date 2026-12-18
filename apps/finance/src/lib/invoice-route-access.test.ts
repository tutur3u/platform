import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getWorkspaceFinanceRouteContext: vi.fn(),
  verifyAppSessionRequest: vi.fn(),
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.getWorkspaceFinanceRouteContext,
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  verifyAppSessionRequest: mocks.verifyAppSessionRequest,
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

const request = () =>
  new Request('https://finance.tuturuuu.com/api/v1/workspaces/personal/x');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAppSessionRequest.mockReturnValue({ ok: false });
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

  it.each(['false', '', '1', 'yes'])(
    'keeps the module off for value %j',
    async (value) => {
      grant({ data: { value }, error: null });

      const result = await getFinanceRouteContext(request(), 'personal');

      expect(result.response?.status).toBe(404);
    }
  );

  it('passes the workspace context through when the module is on', async () => {
    const { access } = grant({ data: { value: ' TRUE ' }, error: null });

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result).toBe(access);
  });

  it('fails closed when the flag lookup errors', async () => {
    grant({ data: null, error: { message: 'boom' } });
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result.response?.status).toBe(404);
    consoleError.mockRestore();
  });

  it('lets Inventory app sessions through without reading the flag', async () => {
    const { access, admin } = grant({ data: null, error: null });
    mocks.verifyAppSessionRequest.mockReturnValue({ ok: true });

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result).toBe(access);
    expect(mocks.verifyAppSessionRequest).toHaveBeenCalledWith(
      expect.any(Request),
      { targetApp: ['inventory'] }
    );
    expect(admin.client.from).not.toHaveBeenCalled();
  });

  it('keeps authentication and workspace failures ahead of the module gate', async () => {
    const denied = { response: new Response(null, { status: 401 }) };
    mocks.getWorkspaceFinanceRouteContext.mockResolvedValue(denied);

    const result = await getFinanceRouteContext(request(), 'personal');

    expect(result).toBe(denied);
  });
});
