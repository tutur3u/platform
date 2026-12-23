import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ readSetting: vi.fn(), validKey: vi.fn() }));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ API_KEY: 'fixture-key' }),
}));
vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: vi.fn(),
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(),
}));
vi.mock('@/lib/workspace-api-key', () => ({
  validateWorkspaceApiKey: mocks.validKey,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: { count: 7 }, error: null }),
        maybeSingle: mocks.readSetting,
      };
      return query;
    },
  }),
}));

import { GET } from './route';

const count = async () => {
  const response = await GET(
    new Request(
      'https://finance.test/api/v1/workspaces/ws/finance/invoices/count'
    ),
    { params: Promise.resolve({ wsId: 'ws' }) }
  );
  return [response.status, await response.json()];
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.validKey.mockResolvedValue(true);
});

it('counts invoices for a valid key while the module is on', async () => {
  mocks.readSetting.mockResolvedValue({ data: { value: 'true' }, error: null });
  expect(await count()).toEqual([200, 7]);
});

it.each([
  ['off', { data: null, error: null }, 404, 'FINANCE_INVOICES_DISABLED'],
  [
    'not readable',
    { data: null, error: { message: 'boom' } },
    503,
    'FINANCE_INVOICES_UNAVAILABLE',
  ],
])(
  'returns no count when the Invoices setting is %s',
  async (_case, read, status, code) => {
    mocks.readSetting.mockResolvedValue(read);
    expect(await count()).toEqual([status, expect.objectContaining({ code })]);
  }
);

it('refuses an invalid key before it reads the setting', async () => {
  mocks.validKey.mockResolvedValue(false);
  expect((await count())[0]).toBe(401);
  expect(mocks.readSetting).not.toHaveBeenCalled();
});
