import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ insert: vi.fn() }));

vi.mock('@tuturuuu/inventory-core/access', () => ({
  isInventoryEnabled: async () => true,
}));
vi.mock('@tuturuuu/inventory-core/commerce/public-storefront', () => ({
  getPublicStorefront: async () => ({
    storefront: { analyticsEnabled: true, id: 'storefront-1', wsId: 'ws-1' },
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({ from: () => ({ insert: mocks.insert }) }),
  }),
}));

import { POST } from './route';

const record = (body: unknown) =>
  POST(
    new Request('https://example.invalid/analytics/events', {
      body: JSON.stringify(body),
      method: 'POST',
    }),
    { params: Promise.resolve({ slug: 'shop' }) }
  );

describe('storefront browsing events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.insert.mockResolvedValue({ error: null });
  });

  it.each([
    'add_to_cart',
    'banner_click',
    'checkout_started',
    'product_view',
    'remove_from_cart',
    'view',
  ])('records %s', async (eventType) => {
    const response = await record({
      eventType,
      metadata: { instant: true, lines: 2 },
    });

    expect(response.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        event_type: eventType,
        metadata: { instant: true, lines: 2 },
        ws_id: 'ws-1',
      })
    );
  });

  it.each(['checkout_completed', 'checkout_created', 'checkout_failed'])(
    'leaves %s to the checkout',
    async (eventType) => {
      expect((await record({ eventType })).status).toBe(400);
      expect(mocks.insert).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['nested values', { nested: { value: 1 } }],
    ['long text', { note: 'x'.repeat(256) }],
    [
      'many entries',
      Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`key-${i}`, i])),
    ],
  ])('accepts only short flat metadata, not %s', async (_, metadata) => {
    expect((await record({ eventType: 'view', metadata })).status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
