import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFreeSubscription } from './subscription-helper';

type ChainResult = { data: unknown; error?: unknown };

function chain(result: ChainResult) {
  const c: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'limit']) {
    c[method] = () => c;
  }
  c.maybeSingle = async () => result;
  return c;
}

const WORKSPACE = {
  creator_id: 'u1',
  deleted: false,
  id: 'ws1',
  personal: false,
};

function makeSupabase(productResults: ChainResult | ChainResult[]) {
  const results = Array.isArray(productResults)
    ? productResults
    : [productResults];
  let productCallCount = 0;

  return {
    from: (table: string) => {
      if (table === 'workspaces') return chain({ data: WORKSPACE });
      return chain({ data: null });
    },
    schema: () => ({
      from: () => {
        const result =
          results[Math.min(productCallCount, results.length - 1)] ??
          results[results.length - 1];
        if (!result) {
          throw new Error('makeSupabase requires at least one product result');
        }
        productCallCount += 1;
        return chain(result);
      },
    }),
  } as never;
}

function makePolar(overrides?: { create?: () => Promise<unknown> }) {
  return {
    subscriptions: {
      create: overrides?.create ?? vi.fn(async () => ({ id: 'sub-1' })),
      list: async () => ({ result: { items: [] } }),
    },
  } as never;
}

describe('createFreeSubscription beside other subscriptions', () => {
  const freeProduct = {
    data: { id: 'prod-free', price_per_seat: null, pricing_model: 'free' },
    error: null,
  };
  const running = (id: string, metadata: Record<string, string>) => ({
    id,
    product: { metadata },
    status: 'active',
  });
  const pack = running('pack', { product_type: 'ai_credit_pack' });
  const attempt = async (items: { id: string; status: string }[]) => {
    const create = vi.fn(async () => ({ id: 'sub-free' }));
    const list = vi.fn(async () => ({ result: { items } }));
    const result = await createFreeSubscription(
      { subscriptions: { create, list } } as never,
      makeSupabase(freeProduct),
      'ws1'
    );
    return { create, list, result };
  };

  it.each([
    ['a credit pack', pack],
    ['a domain', running('domain', { product_kind: 'custom_domain_addon' })],
  ])('creates the free plan when only %s runs', async (_name, item) => {
    const { create, list, result } = await attempt([item]);
    expect(result.status).toBe('created');
    expect(create).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledWith({
      limit: 100,
      metadata: { wsId: 'ws1' },
    });
  });

  it('finds the plan behind a newer credit pack', async () => {
    const plan = running('plan', { product_tier: 'PLUS' });
    const { create, result } = await attempt([pack, plan]);
    expect(result).toEqual({ status: 'already_active', subscription: plan });
    expect(create).not.toHaveBeenCalled();
  });

  it('creates nothing when a full page may hide a plan', async () => {
    const ended = { id: 'ended', status: 'canceled' };
    const { create, result } = await attempt(Array(100).fill(ended));
    expect(result.status).toBe('error');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('createFreeSubscription free-product guard', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reports a lookup failure distinctly (permission/schema error)', async () => {
    const supabase = makeSupabase({
      data: null,
      error: { code: '42501', message: 'permission denied for schema private' },
    });

    const result = await createFreeSubscription(makePolar(), supabase, 'ws1');

    expect(result.status).toBe('error');
    expect(result).toMatchObject({
      message: expect.stringContaining('Free-tier product lookup failed'),
    });
  });

  it('reports a missing free product distinctly', async () => {
    const supabase = makeSupabase({ data: null, error: null });

    const result = await createFreeSubscription(makePolar(), supabase, 'ws1');

    expect(result).toEqual({
      status: 'error',
      message: 'No active free-tier product configured',
    });
  });

  it('reports a fixed fallback lookup failure distinctly', async () => {
    const supabase = makeSupabase([
      { data: null, error: null },
      { data: null, error: { code: '42501', message: 'permission denied' } },
    ]);

    const result = await createFreeSubscription(makePolar(), supabase, 'ws1');

    expect(result.status).toBe('error');
    expect(result).toMatchObject({
      message: expect.stringContaining('Free-tier product lookup failed'),
    });
  });

  it('creates the subscription when a free product exists', async () => {
    const create = vi.fn(async () => ({ id: 'sub-free' }));
    const supabase = makeSupabase({
      data: { id: 'prod-free', price_per_seat: null, pricing_model: 'free' },
      error: null,
    });
    const polar = makePolar({ create });

    const result = await createFreeSubscription(polar, supabase, 'ws1');

    expect(result.status).toBe('created');
    if (result.status === 'created') {
      expect(result.subscription).toMatchObject({ id: 'sub-free' });
    }
    expect(create).toHaveBeenCalledWith({
      productId: 'prod-free',
      externalCustomerId: 'workspace_ws1',
      metadata: { wsId: 'ws1' },
    });
  });

  it('prefers a free product over a zero-price fixed product', async () => {
    const create = vi.fn(async () => ({ id: 'sub-free' }));
    const supabase = makeSupabase([
      {
        data: { id: 'prod-free', price_per_seat: null, pricing_model: 'free' },
        error: null,
      },
      {
        data: { id: 'prod-fixed-free', price: 0, pricing_model: 'fixed' },
        error: null,
      },
    ]);
    const polar = makePolar({ create });

    await createFreeSubscription(polar, supabase, 'ws1');

    expect(create).toHaveBeenCalledWith({
      productId: 'prod-free',
      externalCustomerId: 'workspace_ws1',
      metadata: { wsId: 'ws1' },
    });
  });

  it('creates the subscription when only a zero-price fixed product exists', async () => {
    const create = vi.fn(async () => ({ id: 'sub-fixed-free' }));
    const supabase = makeSupabase([
      { data: null, error: null },
      {
        data: { id: 'prod-fixed-free', price: 0, pricing_model: 'fixed' },
        error: null,
      },
    ]);
    const polar = makePolar({ create });

    const result = await createFreeSubscription(polar, supabase, 'ws1');

    expect(result.status).toBe('created');
    if (result.status === 'created') {
      expect(result.subscription).toMatchObject({ id: 'sub-fixed-free' });
    }
    expect(create).toHaveBeenCalledWith({
      productId: 'prod-fixed-free',
      externalCustomerId: 'workspace_ws1',
      metadata: { wsId: 'ws1' },
    });
  });
});

describe('createFreeSubscription when Polar refuses the create call', () => {
  const product = {
    data: { id: 'prod-free', price_per_seat: null, pricing_model: 'free' },
    error: null,
  };

  function setup(after: unknown[]) {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ result: { items: [] } })
      .mockResolvedValue({ result: { items: after } });
    const create = vi.fn(async () => {
      throw new Error('already active');
    });
    return { create, polar: { subscriptions: { create, list } } as never };
  }

  beforeEach(() => vi.clearAllMocks());

  it('returns the one a simultaneous request created', async () => {
    const existing = { id: 'sub-existing', status: 'active' };
    const { create, polar } = setup([existing]);

    await expect(
      createFreeSubscription(polar, makeSupabase(product), 'ws1')
    ).resolves.toEqual({ status: 'already_active', subscription: existing });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reports the refusal when none is active', async () => {
    const { polar } = setup([{ id: 'sub-ended', status: 'canceled' }]);

    await expect(
      createFreeSubscription(polar, makeSupabase(product), 'ws1')
    ).resolves.toEqual({ status: 'error', message: 'already active' });
  });
});
