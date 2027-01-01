import { describe, expect, it, vi } from 'vitest';
import { readCurrentSubscription } from './current-subscription';

const row = (id: string, product_id: string | null) => ({ id, product_id });

/** Rows arrive newest first, as the query orders them. */
function setup(
  rows: ReturnType<typeof row>[],
  failure: { products?: unknown; rows?: unknown } = {}
) {
  const query = {
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn(),
  };
  query.order.mockReturnValueOnce(query).mockResolvedValueOnce({
    data: failure.rows ? null : rows,
    error: failure.rows ?? null,
  });
  const products = vi.fn(async () => ({
    data: failure.products
      ? null
      : [
          { id: 'free', tier: 'FREE' },
          { id: 'plus', tier: 'PLUS' },
          { id: 'pro', tier: 'PRO' },
        ],
    error: failure.products ?? null,
  }));
  const supabase = {
    from: () => ({ select: () => query }),
    schema: () => ({ from: () => ({ select: () => ({ in: products }) }) }),
  };
  return {
    products,
    query,
    read: () => readCurrentSubscription(supabase as never, 'ws'),
  };
}

describe('readCurrentSubscription', () => {
  it('reads every running status and nothing that has ended', async () => {
    const { query, read } = setup([]);
    expect(await read()).toBeNull();
    expect(query.eq).toHaveBeenCalledWith('ws_id', 'ws');
    expect(query.in).toHaveBeenCalledWith('status', [
      'active',
      'trialing',
      'past_due',
    ]);
  });

  it('needs no product lookup for a single plan', async () => {
    const { products, read } = setup([row('only', 'free')]);
    expect(await read()).toMatchObject({ id: 'only' });
    expect(products).not.toHaveBeenCalled();
  });

  it.each([
    ['a newer free one', [row('b', 'free'), row('a', 'plus')], 'a'],
    ['an older free one', [row('b', 'plus'), row('a', 'free')], 'b'],
    ['one without a product', [row('b', null), row('a', 'plus')], 'a'],
    ['one with an unknown product', [row('b', 'gone'), row('a', 'plus')], 'a'],
  ])('takes the paid plan beside %s', async (_name, rows, id) => {
    expect(await setup(rows).read()).toMatchObject({ id });
  });

  it.each([
    ['paid', [row('b', 'plus'), row('a', 'pro')]],
    ['free', [row('b', 'free'), row('a', 'free')]],
  ])('takes the newest of several %s plans', async (_name, rows) => {
    expect(await setup(rows).read()).toMatchObject({ id: 'b' });
  });

  it('never guesses when a lookup fails', async () => {
    const rows = [row('b', 'free'), row('a', 'plus')];
    await expect(setup(rows, { rows: { code: 'x' } }).read()).rejects.toEqual({
      code: 'x',
    });
    await expect(
      setup(rows, { products: { code: 'y' } }).read()
    ).rejects.toEqual({ code: 'y' });
  });
});
