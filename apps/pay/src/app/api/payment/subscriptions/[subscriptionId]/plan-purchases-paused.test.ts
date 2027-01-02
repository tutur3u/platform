import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adminFixture } from './subscription-test-fixtures';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  flags: vi.fn(),
  createCheckout: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
  cancel: vi.fn(),
  continuePlan: vi.fn(),
  sync: vi.fn(),
  order: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: mocks.resolve,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({ rpc: () => ({ abortSignal: mocks.flags }) }),
  }),
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  ResourceNotFound: class ResourceNotFound extends Error {},
  createPolarClient: () => ({
    checkouts: { create: mocks.createCheckout },
    subscriptions: { update: mocks.update, get: mocks.get },
    customerPortal: {
      subscriptions: { cancel: mocks.cancel, update: mocks.continuePlan },
    },
  }),
}));
vi.mock('@tuturuuu/payment-core/customer-helper', () => ({
  createCustomerSession: async () => ({ token: 'session' }),
}));
vi.mock('@tuturuuu/payment-core/polar-subscription-helper', () => ({
  syncSubscriptionToDatabase: mocks.sync,
}));
vi.mock('@tuturuuu/payment-core/polar-order-helper', () => ({
  syncOrderToDatabase: mocks.order,
}));
vi.mock('@tuturuuu/inventory-core/commerce/polar', () => ({
  syncInventoryPolarCheckout: vi.fn(),
  syncInventoryPolarOrder: async () => false,
}));
vi.mock('@tuturuuu/inventory-core/commerce/polar-product-sync', () => ({
  applyPolarProductToInventory: vi.fn(),
}));
// Signature checks belong to the provider adapter; this runs the handlers.
vi.mock('@tuturuuu/payment/polar/next', () => ({
  Webhooks:
    (handlers: Record<string, (event: unknown) => Promise<void>>) =>
    async (request: Request) => {
      const { handler, ...event } = await request.json();
      await handlers[handler]?.(event);
      return Response.json({ received: true });
    },
}));

import {
  DELETE as cancelPlan,
  PATCH as continuePlan,
} from '../../customer-portal/subscriptions/[subscriptionId]/route';
import { POST as webhook } from '../../webhooks/route';
import { POST as change } from './change/route';
import { POST as checkout } from './checkouts/route';

const PAUSED = {
  error: 'Upgrades are paused for a short time while we prepare the new plans.',
  code: 'PLAN_PURCHASES_PAUSED',
};
const params = () => ({ params: Promise.resolve({ subscriptionId: 'sub' }) });
const request = (body: unknown = {}, method = 'POST') =>
  new NextRequest('https://pay.tuturuuu.com/api/payment', {
    method,
    body: JSON.stringify(body),
  });
const changeRequest = () =>
  request({
    productId: 'product',
    expectedSeats: 3,
    expectedPricePerSeat: 900,
  });

function signIn(options: Parameters<typeof adminFixture>[0]) {
  const { admin } = adminFixture(options);
  const single = async () => ({
    data: { id: 'sub', ws_id: 'workspace', polar_subscription_id: 'polar-sub' },
  });
  mocks.resolve.mockResolvedValue({
    admin: {
      ...admin,
      from: (table: string) => Object.assign(admin.from(table), { single }),
    },
    user: { id: 'user' },
  });
  return admin;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('POLAR_WEBHOOK_SECRET', 'fixture');
  mocks.flags.mockResolvedValue({
    data: {
      environment: 'development',
      version: '0123456789abcdef0123456789abcdef',
      rules: [],
    },
    error: null,
  });
  mocks.get.mockResolvedValue({
    id: 'polar-sub',
    productId: 'current-product',
    seats: 3,
  });
  mocks.sync.mockResolvedValue({ subscriptionData: { ws_id: 'workspace' } });
});

describe('while plan purchases are paused', () => {
  it('refuses a new paid plan without opening a checkout', async () => {
    signIn({ currentTier: 'FREE' });
    const response = await checkout(
      request({ wsId: 'workspace', productId: 'product' }),
      params()
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(PAUSED);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('refuses a paid plan change without a charge', async () => {
    signIn({ currentSeats: 3, count: 2 });
    const response = await change(changeRequest(), params());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(PAUSED);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it('keeps authorization ahead of the pause notice', async () => {
    const admin = signIn({ currentTier: 'FREE' });
    admin.rpc.mockResolvedValue({ data: false, error: null });
    const response = await checkout(
      request({ wsId: 'workspace', productId: 'product' }),
      params()
    );
    expect(response.status).toBe(403);
  });

  it('records a plan change the provider already applied', async () => {
    signIn({ currentSeats: 3, count: 2 });
    mocks.get.mockResolvedValue({
      id: 'polar-sub',
      productId: 'product',
      seats: 3,
    });
    const response = await change(changeRequest(), params());
    expect(response.status).toBe(200);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.sync).toHaveBeenCalledOnce();
  });

  it('still cancels a plan and undoes the cancellation', async () => {
    signIn({});
    expect((await cancelPlan(request({}, 'DELETE'), params())).status).toBe(
      200
    );
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect((await continuePlan(request({}, 'PATCH'), params())).status).toBe(
      200
    );
    expect(mocks.continuePlan).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        customerSubscriptionUpdate: { cancelAtPeriodEnd: false },
      })
    );
  });

  it.each([
    ['a renewal', 'current-product'],
    ['a checkout paid after the pause began', 'product'],
    ['a plan change made at the provider', 'another-paid-product'],
  ])('applies %s from the webhook', async (_name, productId) => {
    const data = {
      id: 'polar-sub',
      status: 'past_due',
      product: { id: productId },
      metadata: { wsId: 'workspace' },
      customer: { id: 'customer' },
    };
    const response = await webhook(
      request({ handler: 'onSubscriptionUpdated', data })
    );
    expect(response.status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledExactlyOnceWith(expect.anything(), data);
    const order = { id: 'order', metadata: { wsId: 'workspace' } };
    await webhook(request({ handler: 'onOrderCreated', data: order }));
    expect(mocks.order).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      order
    );
    expect(mocks.flags).not.toHaveBeenCalled();
  });
});
