import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDemoCheckoutResponse,
  DEMO_ORDER_PUBLIC_TOKEN,
  DEMO_STOREFRONT_ID,
  demoPublicStorefront,
  getDemoOrderResponse,
} from './storefront-fixture';

const { getInventoryPublicStorefrontMock } = vi.hoisted(() => ({
  getInventoryPublicStorefrontMock: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/inventory', () => ({
  getInventoryPublicStorefront: getInventoryPublicStorefrontMock,
}));

import { selectStorefrontApiOrigin } from '../../../start-bridge.config';
import { getOptionalInventoryPublicStorefront } from './storefront-loader';

afterEach(() => {
  getInventoryPublicStorefrontMock.mockReset();
});

describe('getOptionalInventoryPublicStorefront', () => {
  it('returns the demo fixture when the demo public storefront API returns 404', async () => {
    getInventoryPublicStorefrontMock.mockRejectedValue(
      Object.assign(new Error('Not found'), { status: 404 })
    );

    await expect(getOptionalInventoryPublicStorefront('demo')).resolves.toEqual(
      demoPublicStorefront
    );
  });

  it('returns null when a non-demo public storefront API returns 404', async () => {
    getInventoryPublicStorefrontMock.mockRejectedValue(
      Object.assign(new Error('Not found'), { status: 404 })
    );

    await expect(
      getOptionalInventoryPublicStorefront('missing-shop')
    ).resolves.toBe(null);
  });

  it('returns null when the public API answers without a storefront body', async () => {
    getInventoryPublicStorefrontMock.mockResolvedValue({ error: 'blocked' });

    await expect(
      getOptionalInventoryPublicStorefront('any-shop')
    ).resolves.toBe(null);
  });

  it.each([
    null,
    undefined,
    'upstream error page',
    [],
    { storefront: null },
    { storefront: [], listings: [], bundles: [] },
    { storefront: {}, listings: {}, bundles: [] },
    { storefront: {}, listings: [], bundles: {} },
    { storefront: {} },
  ])('returns null for a malformed successful body: %j', async (body) => {
    getInventoryPublicStorefrontMock.mockResolvedValue(body);

    await expect(getOptionalInventoryPublicStorefront('demo')).resolves.toBe(
      null
    );
  });

  it.each([401, 403, 429])('preserves a %i API rejection', async (status) => {
    const error = Object.assign(new Error('Request rejected'), { status });
    getInventoryPublicStorefrontMock.mockRejectedValue(error);

    await expect(getOptionalInventoryPublicStorefront('demo')).rejects.toBe(
      error
    );
  });

  it('returns a real demo storefront response when the public API succeeds', async () => {
    const realPayload = {
      bundles: [],
      listings: [],
      storefront: {
        ...demoPublicStorefront.storefront,
        id: 'real-demo-storefront',
      },
    };
    getInventoryPublicStorefrontMock.mockResolvedValue(realPayload);

    await expect(
      getOptionalInventoryPublicStorefront('demo', {
        baseUrl: 'https://inventory.example.com',
      })
    ).resolves.toBe(realPayload);
    expect(getInventoryPublicStorefrontMock).toHaveBeenCalledWith('demo', {
      baseUrl: expect.stringContaining('inventory'),
    });
  });

  it('proxies browser inventory APIs to the Inventory satellite', () => {
    const request = new Request('https://store.tuturuuu.com/api/v1/x');
    const inventory = 'https://inventory.tuturuuu.com';
    const origin = (path: string, env: Record<string, string> = {}) =>
      selectStorefrontApiOrigin(request, { env, path } as never);

    expect(
      origin('/api/v1/inventory/storefronts/demo', {
        INVENTORY_APP_URL: inventory,
      })
    ).toBe(inventory);
    expect(
      origin('/api/v1/inventory/orders/token', {
        NEXT_PUBLIC_INVENTORY_APP_URL: inventory,
      })
    ).toBe(inventory);
    // Every other API path keeps the bridge's central Web forward.
    expect(
      origin('/api/v1/workspaces/ws/inventory', {
        INVENTORY_APP_URL: inventory,
      })
    ).toBeUndefined();
    expect(() => origin('/api/v1/inventory/storefronts/demo')).toThrow(
      /INVENTORY_APP_URL/u
    );
  });

  it('throws non-404 storefront API errors', async () => {
    const error = Object.assign(new Error('Internal server error'), {
      status: 500,
    });
    getInventoryPublicStorefrontMock.mockRejectedValue(error);

    await expect(getOptionalInventoryPublicStorefront('demo')).rejects.toBe(
      error
    );
  });

  it('returns a local demo checkout URL and synthetic demo order', () => {
    expect(demoPublicStorefront.storefront.checkoutMode).toBe('simulated');
    expect(createDemoCheckoutResponse('demo')).toMatchObject({
      checkout: {
        publicToken: DEMO_ORDER_PUBLIC_TOKEN,
      },
      checkoutUrl: `/demo/orders/${DEMO_ORDER_PUBLIC_TOKEN}`,
    });

    expect(getDemoOrderResponse(DEMO_ORDER_PUBLIC_TOKEN)).toMatchObject({
      order: {
        publicToken: DEMO_ORDER_PUBLIC_TOKEN,
        status: 'reserved',
        wsId: expect.any(String),
      },
    });
    expect(demoPublicStorefront.storefront.id).toBe(DEMO_STOREFRONT_ID);
  });

  it('throws a 404-style error for unknown demo order tokens', () => {
    expect(() => getDemoOrderResponse('missing-token')).toThrow(
      'Demo order not found'
    );
  });
});
