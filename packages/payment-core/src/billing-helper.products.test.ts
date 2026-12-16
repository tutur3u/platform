import type { Polar, Product } from '@tuturuuu/payment/polar';
import { describe, expect, it, vi } from 'vitest';
import { fetchProducts } from './billing-helper';

const product = (id: string, metadata: Record<string, string>) =>
  ({ id, metadata, prices: [] }) as unknown as Product;

describe('fetchProducts', () => {
  it('reads every page so new products cannot push live plans off the list', async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) =>
      product(`v2-${i}`, {
        catalog_version: '20261126-v2',
        product_tier: 'PLUS',
      })
    );
    const secondPage = [
      product('legacy-plus', { product_tier: 'PLUS' }),
      product('free', { product_tier: 'FREE' }),
    ];
    const list = vi.fn(async () =>
      (async function* () {
        yield { result: { items: firstPage } };
        yield { result: { items: secondPage } };
      })()
    );
    const polar = { products: { list } } as unknown as Polar;

    const products = await fetchProducts(polar);

    expect(list).toHaveBeenCalledWith({ isArchived: false, limit: 100 });
    expect(products.map((item) => item.id)).toEqual(['legacy-plus', 'free']);
  });
});
