import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  create: vi.fn(),
  customer: vi.fn(),
  catalog: vi.fn(),
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  ResourceNotFound: class ResourceNotFound extends Error {},
  createPolarClient: () => ({
    checkouts: { create: mocks.create },
    customers: { getExternal: mocks.customer },
  }),
}));
vi.mock('@tuturuuu/payment-core/public-prices', async (load) => ({
  ...(await load<typeof import('@tuturuuu/payment-core/public-prices')>()),
  activeWorkspaceCatalog: mocks.catalog,
}));
vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: mocks.resolve,
}));
vi.mock('@/lib/plan-purchases', () => ({
  arePlanPurchasesOpen: async () => true,
  planPurchasesPausedResponse: vi.fn(),
}));

import { adminFixture as fixture } from '../subscription-test-fixtures';

const adminFixture = (options: Parameters<typeof fixture>[0] = {}) =>
  fixture({ currentTier: 'FREE', ...options });

import { POST } from './route';

async function checkout(
  post = POST,
  origin = 'https://pay.tuturuuu.com',
  preferences: { currency?: 'usd' | 'vnd'; locale?: string } = {}
) {
  return post(
    new NextRequest(`${origin}/api/payment/subscriptions/sub/checkouts`, {
      method: 'POST',
      body: JSON.stringify({
        wsId: 'workspace',
        productId: 'product',
        ...preferences,
      }),
    }),
    { params: Promise.resolve({ subscriptionId: 'sub' }) }
  );
}

afterEach(() => vi.unstubAllEnvs());

describe('workspace checkout boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.catalog.mockReturnValue(null);
    mocks.create.mockResolvedValue({ url: 'https://polar.sh/checkout/test' });
  });
  it('binds the subscription to the authorized workspace before contacting Polar', async () => {
    const f = adminFixture({ subscription: false });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(404);
    expect(f.queries.workspace_subscriptions).toHaveBeenCalledWith('id', 'sub');
    expect(f.queries.workspace_subscriptions).toHaveBeenCalledWith(
      'ws_id',
      'workspace'
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('supplies one verified seat for a personal workspace', async () => {
    const f = adminFixture();
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        seats: 1,
        minSeats: 1,
        maxSeats: 1000,
        metadata: { wsId: 'workspace' },
      })
    );
  });
  it('requires period-end cancellation for paid-to-Free changes', async () => {
    const f = adminFixture({
      currentTier: 'PLUS',
      targetTier: 'FREE',
      model: 'free',
    });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('fails closed when the current product cannot be verified', async () => {
    const f = adminFixture({ currentMissing: true });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(503);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('permits a verified Free-to-paid checkout', async () => {
    const f = adminFixture({ currentTier: 'FREE' });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledOnce();
  });
  it('honors the target minimum and locks checkout against under-purchasing', async () => {
    const f = adminFixture({ count: 2, minSeats: 5 });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ seats: 5, minSeats: 5, maxSeats: 1000 })
    );
  });
  it('rejects paid-subscription checkout before contacting Polar', async () => {
    const f = adminFixture({ currentTier: 'PLUS' });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('rejects unverifiable bounds and invitation capacity', async () => {
    for (const { config, status } of [
      { config: { currentModel: null }, status: 503 },
      { config: { currentModel: 'unknown' }, status: 503 },
      { config: { minSeats: null }, status: 400 },
      { config: { pendingInvites: null }, status: 503 },
      { config: { pendingEmailInvites: null }, status: 503 },
      { config: { pendingInvites: -1 }, status: 503 },
      { config: { pendingEmailInvites: 3, maxSeats: 2 }, status: 400 },
    ]) {
      const f = adminFixture(config);
      mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
      expect((await checkout()).status).toBe(status);
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('quotes both kinds of pending invitations', async () => {
    const f = adminFixture({
      count: 2,
      pendingInvites: 3,
      pendingEmailInvites: 4,
    });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    expect((await checkout()).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ seats: 9, minSeats: 9 })
    );
    for (const table of [
      'workspace_members',
      'workspace_invites',
      'workspace_email_invites',
    ])
      expect(f.queries[table]).toHaveBeenCalledWith('ws_id', 'workspace');
  });
  it('denies legacy fixed products and unavailable seat accounting', async () => {
    for (const { config, status } of [
      { config: { model: 'fixed' }, status: 400 },
      { config: { count: null }, status: 503 },
      { config: { count: 0 }, status: 503 },
    ]) {
      const f = adminFixture(config);
      mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
      expect((await checkout()).status).toBe(status);
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('returns sandbox checkouts to the staging Pay origin in production mode', async () => {
    const origin = 'https://pay.tutur3u.com';
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('PAY_APP_URL', origin);
    vi.resetModules();
    const { POST: stagingPost } = await import('./route');
    const f = adminFixture({ currentTier: 'FREE' });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });

    expect((await checkout(stagingPost, origin)).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        embedOrigin: origin,
        successUrl: `${origin}/workspace/billing/success?checkoutId={CHECKOUT_ID}`,
      })
    );
  });
  it('requests and verifies VND from the saved billing country, with an explicit USD override', async () => {
    mocks.catalog.mockReturnValue([
      {
        productId: 'product',
        priceId: 'usd-price',
        unitAmount: 1_000,
        vndPriceId: 'vnd-price',
        vndUnitAmount: 249_000,
      },
    ]);
    const f = adminFixture({
      currencyPrices: {
        usd: { price_id: 'usd-price', amount_per_seat: 1_000 },
        vnd: { price_id: 'vnd-price', amount_per_seat: 249_000 },
      },
    });
    mocks.resolve.mockResolvedValue({ admin: f.admin, user: { id: 'user' } });
    mocks.customer.mockResolvedValue({ billingAddress: { country: 'VN' } });
    mocks.create.mockResolvedValue({
      url: 'https://polar.sh/checkout/test',
      currency: 'vnd',
      productId: 'product',
      productPriceId: 'vnd-price',
    });
    expect((await checkout(POST, undefined, { locale: 'en' })).status).toBe(
      200
    );
    expect(mocks.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ currency: 'vnd' })
    );
    expect(
      f.queries.workspace_subscription_product_prices
    ).toHaveBeenCalledWith('currency', 'vnd');

    const response = await checkout(POST, undefined, { currency: 'usd' });
    expect(mocks.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ currency: 'usd' })
    );
    expect(response.status).toBe(502);
    expect(await response.json()).not.toHaveProperty('url');
    expect(mocks.customer).toHaveBeenCalledTimes(1);
  });
});
