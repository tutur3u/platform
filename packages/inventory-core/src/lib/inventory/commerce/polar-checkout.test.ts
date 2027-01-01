import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInventoryPolarCheckout } from './polar-checkout';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({ create: vi.fn(), getIntegration: vi.fn() }));

vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: () => ({ checkouts: { create: mocks.create } }),
}));
vi.mock('./polar-core', () => ({
  decryptIntegrationToken: async () => 'token',
  ensureInventoryPolarCheckoutProduct: async () => 'product-1',
  environmentFromDeployment: () => 'sandbox',
  extractErrorMessage: () => '',
  getIntegration: mocks.getIntegration,
  getInventoryPolarSettings: async () => ({}),
  getPrivateAdmin: async () => ({
    from: () => ({
      update: () => {
        const done = {
          eq: () => done,
          error: null,
        };
        return done;
      },
    }),
  }),
  getStorefrontPolarEnvironment: async () => 'sandbox',
  productHasCurrency: () => true,
}));

const pay = (currency: string) =>
  createInventoryPolarCheckout({
    checkout: {
      currency,
      id: 'checkout-1',
      lines: [],
      publicToken: 'token-1',
      totalAmount: 1500,
      wsId: 'ws-1',
    } as never,
    storefrontSlug: 'shop',
    storefrontUrl: 'https://shop.example',
  });

describe('card payment currency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getIntegration.mockResolvedValue({ access_token_encrypted: 'x' });
    mocks.create.mockResolvedValue({ id: 'polar-1', url: 'https://pay' });
  });

  // KWD is unknown to the provider and used to be charged as US dollars.
  it.each(['ISK', 'UGX', 'KWD'])('charges nothing in %s', async (currency) => {
    await expect(pay(currency)).rejects.toMatchObject({
      code: 'storefront_currency_not_chargeable',
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(['VND', 'USD'])('charges the stored amount in %s', async (code) => {
    await pay(code);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        currency: code.toLowerCase(),
        prices: {
          'product-1': [
            {
              amountType: 'fixed',
              priceAmount: 1500,
              priceCurrency: code.toLowerCase(),
            },
          ],
        },
      })
    );
  });
});
