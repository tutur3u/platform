import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PATCH as updateListing } from '../storefronts/[storefrontId]/listings/[listingId]/route';
import { POST as createListing } from '../storefronts/[storefrontId]/listings/route';
import { PATCH as updateBundle } from './[bundleId]/route';
import { POST as createBundle } from './route';

const mocks = vi.hoisted(() => {
  class BundleCurrencyError extends Error {
    readonly code = 'bundle_currency_mismatch';
  }
  return { BundleCurrencyError, save: vi.fn() };
});

vi.mock('@tuturuuu/inventory-core/commerce/bundle-currency', () => ({
  BundleCurrencyError: mocks.BundleCurrencyError,
}));

vi.mock('@tuturuuu/inventory-core/commerce/auth', () => ({
  authorizeInventoryWorkspace: async () => ({
    ok: true,
    value: { permissions: {}, wsId: 'ws-1' },
  }),
}));

vi.mock('@tuturuuu/inventory-core/permissions', () => ({
  canManageInventoryCatalog: () => true,
  canViewInventoryCatalog: () => true,
}));

vi.mock('@tuturuuu/inventory-core/commerce/bundles', () => ({
  createBundle: mocks.save,
  deleteBundle: vi.fn(),
  InvalidInventoryBundleComponentTargetError: class extends Error {},
  listBundles: vi.fn(),
  updateBundle: mocks.save,
}));

vi.mock('@tuturuuu/inventory-core/commerce/repository', () => ({
  createStorefrontListing: mocks.save,
  deleteStorefrontListing: vi.fn(),
  listStorefrontListings: vi.fn(),
  updateStorefrontListing: mocks.save,
}));

vi.mock('@tuturuuu/inventory-core/actor', () => ({
  getInventoryActorContext: vi.fn(),
}));

vi.mock('@tuturuuu/inventory-core/audit', () => ({
  createInventoryAuditLog: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const id = '00000000-0000-4000-8000-000000000001';
const params = Promise.resolve({
  bundleId: id,
  listingId: id,
  storefrontId: id,
  wsId: 'ws-1',
});
const component = { productId: id, quantity: 1, unitId: id, warehouseId: id };

describe('bundle refused because of its currency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.save.mockRejectedValue(new mocks.BundleCurrencyError('Refused'));
  });

  it.each([
    [
      'creating a bundle',
      createBundle,
      { components: [component], name: 'Kit', price: 0, slug: 'kit' },
    ],
    ['updating a bundle', updateBundle, { status: 'active' }],
    [
      'listing a bundle',
      createListing,
      { bundleId: id, listingType: 'bundle', price: 500, title: 'Kit' },
    ],
    ['updating a listing', updateListing, { title: 'Kit' }],
  ] as const)('names the reason when %s', async (_name, handler, body) => {
    const response = await handler(
      new Request('http://test.local/api', {
        body: JSON.stringify(body),
        method: 'POST',
      }),
      { params }
    );

    await expect(response.json()).resolves.toEqual({
      code: 'bundle_currency_mismatch',
      message: 'Refused',
    });
    expect(response.status).toBe(409);
  });
});
