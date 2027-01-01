import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bulkCreateStorefrontListingsFromStock } from './repository-listing-bulk';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  revalidate: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('./repository-shared', () => ({
  createPrivateInventoryClient: async () => {
    const query = {
      eq: () => query,
      maybeSingle: mocks.config,
      select: () => query,
    };
    return { inventory: { rpc: mocks.rpc }, sbAdmin: { from: () => query } };
  },
  revalidateStorefrontById: mocks.revalidate,
}));

describe('importing listings from stock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ data: { created: 2 }, error: null });
  });

  it('imports when the storefront sells in the workspace currency', async () => {
    mocks.config.mockResolvedValue({ data: { value: 'VND' }, error: null });

    await expect(
      bulkCreateStorefrontListingsFromStock('ws-1', 'shop-1', 'VND')
    ).resolves.toEqual({ created: 2 });
  });

  it('imports nothing into a storefront with another currency', async () => {
    mocks.config.mockResolvedValue({ data: { value: 'VND' }, error: null });

    await expect(
      bulkCreateStorefrontListingsFromStock('ws-1', 'shop-1', 'USD')
    ).rejects.toMatchObject({ code: 'stock_currency_mismatch' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('imports nothing while the workspace currency cannot be read', async () => {
    const error = { message: 'read failed' };
    mocks.config.mockResolvedValue({ data: null, error });

    await expect(
      bulkCreateStorefrontListingsFromStock('ws-1', 'shop-1', 'USD')
    ).rejects.toBe(error);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
