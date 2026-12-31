import { StorefrontCurrencyError } from '@tuturuuu/inventory-core/commerce/storefront-currency';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));

vi.mock('@tuturuuu/inventory-core/commerce/auth', () => ({
  authorizeInventoryWorkspace: async () => ({
    ok: true,
    value: {
      permissions: { containsPermission: () => true },
      wsId: 'ws-real',
    },
  }),
}));
vi.mock('@tuturuuu/inventory-core/commerce/repository', () => ({
  createStorefront: (...args: unknown[]) => mocks.create(...args),
  deleteStorefront: vi.fn(),
  getStorefront: async () => ({ currency: 'VND', id: 'shop-1' }),
  listStorefronts: vi.fn(),
  updateStorefront: (...args: unknown[]) => mocks.update(...args),
}));
vi.mock('@tuturuuu/inventory-core/actor', () => ({
  getInventoryActorContext: vi.fn(),
}));
vi.mock('@tuturuuu/inventory-core/audit', () => ({
  createInventoryAuditLog: vi.fn(),
  diffInventoryAuditFields: () => [],
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const request = (method: string, body: unknown) =>
  new Request('http://localhost/storefronts', {
    body: JSON.stringify(body),
    method,
  });

describe('storefront currency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ id: 'shop-1' });
  });

  it('names the reason when a currency change is refused', async () => {
    mocks.update.mockRejectedValue(
      new StorefrontCurrencyError('storefront_currency_has_prices')
    );
    const { PATCH } = await import('./[storefrontId]/route');
    const response = await PATCH(request('PATCH', { currency: 'USD' }), {
      params: Promise.resolve({ storefrontId: 'shop-1', wsId: 'alias' }),
    });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: 'storefront_currency_has_prices',
    });
  });

  it.each(['ISK', 'UGX'])('creates no storefront in %s', async (currency) => {
    const { POST } = await import('./route');
    const response = await POST(
      request('POST', { currency, name: 'Shop', slug: 'shop' }),
      { params: Promise.resolve({ wsId: 'alias' }) }
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: 'storefront_currency_unsupported',
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('still creates a storefront in another currency', async () => {
    const { POST } = await import('./route');
    const response = await POST(
      request('POST', { currency: 'VND', name: 'Shop', slug: 'shop' }),
      { params: Promise.resolve({ wsId: 'alias' }) }
    );

    expect(response.status).toBe(201);
  });
});
