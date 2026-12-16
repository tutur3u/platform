import { describe, expect, it } from 'vitest';
import ids from './polar-workspace-product-ids.json';
import {
  type PublicCurrencyPriceRow,
  type PublicPriceRow,
  publicPlanAvailability,
  publicVersionedWorkspacePrices,
  publicWorkspacePrices,
} from './public-prices';
import {
  type SelectedWorkspaceCatalog,
  WORKSPACE_CATALOG_VERSION,
  workspaceCatalogOffers,
} from './workspace-catalog';

const rows: PublicPriceRow[] = Object.entries(ids).map(([key, id]) => ({
  id,
  tier: key.startsWith('plus') ? 'PLUS' : 'PRO',
  archived: false,
  pricing_model: 'seat_based',
  price_per_seat: key.endsWith('month') ? 900 : 9000,
  recurring_interval: key.endsWith('month') ? 'month' : 'year',
}));
describe('public price projection', () => {
  it('returns only display prices and picks up reconciled provider changes', () => {
    expect(publicWorkspacePrices(rows)).toEqual({
      currency: 'usd',
      prices: {
        plus: { monthly: 900, annual: 9000 },
        pro: { monthly: 900, annual: 9000 },
      },
    });
    expect(
      publicWorkspacePrices(
        rows.map((row) =>
          row.id === ids['pro-month'] ? { ...row, price_per_seat: 1900 } : row
        )
      ).prices.pro.monthly
    ).toBe(1900);
  });
  it('rejects partial, duplicate, archived, mismatched or invalid catalog data', () => {
    expect(() => publicWorkspacePrices(rows.slice(1))).toThrow();
    expect(() => publicWorkspacePrices([...rows, rows[0]!])).toThrow();
    for (const patch of [
      { archived: true },
      { tier: 'FREE' },
      { recurring_interval: 'year' },
      { pricing_model: 'fixed' },
      { price_per_seat: NaN },
      { price_per_seat: 0 },
    ])
      expect(() =>
        publicWorkspacePrices(
          rows.map((row, i) => (i === 0 ? { ...row, ...patch } : row))
        )
      ).toThrow();
  });
});

describe('public plan availability and published-offer law', () => {
  const catalog: SelectedWorkspaceCatalog = workspaceCatalogOffers().map(
    (offer) => ({
      ...offer,
      productId: `v2-${offer.key}`,
      priceId: `usd-${offer.key}`,
      vndPriceId: `vnd-${offer.key}`,
    })
  );
  const productRows: PublicPriceRow[] = catalog.map((offer) => ({
    id: offer.productId,
    tier: offer.tier.toUpperCase(),
    archived: false,
    pricing_model: 'seat_based',
    price_per_seat: offer.unitAmount,
    recurring_interval: offer.term,
  }));
  const currencyRows: PublicCurrencyPriceRow[] = catalog.flatMap((offer) => [
    {
      product_id: offer.productId,
      price_id: offer.priceId,
      currency: 'usd',
      amount_per_seat: offer.unitAmount,
    },
    {
      product_id: offer.productId,
      price_id: offer.vndPriceId,
      currency: 'vnd',
      amount_per_seat: offer.vndUnitAmount,
    },
  ]);

  it('marks Max and Ultra self-serve only while the versioned catalog is active', () => {
    expect(publicPlanAvailability(null)).toEqual({
      catalogVersion: '2026-09-approved',
      availability: {
        free: 'self_serve',
        plus: 'self_serve',
        pro: 'self_serve',
        max: 'unavailable',
        ultra: 'unavailable',
        enterprise: 'contact_sales',
        payg: 'coming_soon',
      },
    });
    const active = publicPlanAvailability(catalog);
    expect(active.catalogVersion).toBe(WORKSPACE_CATALOG_VERSION);
    expect(active.availability.max).toBe('self_serve');
    expect(active.availability.ultra).toBe('self_serve');
    expect(active.availability.payg).toBe('coming_soon');
    expect(active.availability.enterprise).toBe('contact_sales');
  });

  it('serves the new list prices for every bound offer', () => {
    expect(
      publicVersionedWorkspacePrices(productRows, catalog, currencyRows).prices
    ).toEqual({
      plus: { monthly: 1000, annual: 10000 },
      pro: { monthly: 2000, annual: 20000 },
      max: { monthly: 10000, annual: 100000 },
      ultra: { monthly: 20000, annual: 200000 },
    });
  });

  it('law: never serves an offer that is unpublished, archived or drifted from its binding', () => {
    const drifts: Partial<PublicPriceRow>[] = [
      { archived: true },
      { archived: null },
      { pricing_model: 'fixed' },
      { price_per_seat: 900 },
      { recurring_interval: 'year' },
      { tier: 'PRO' },
    ];
    for (let index = 0; index < productRows.length; index++) {
      expect(() =>
        publicVersionedWorkspacePrices(
          productRows.filter((_, i) => i !== index),
          catalog,
          currencyRows
        )
      ).toThrow();
      for (const drift of drifts) {
        const rows = productRows.map((row, i) =>
          i === index ? { ...row, ...drift } : row
        );
        // A drift equal to the bound value is not a drift.
        if (JSON.stringify(rows[index]) === JSON.stringify(productRows[index]))
          continue;
        expect(() =>
          publicVersionedWorkspacePrices(rows, catalog, currencyRows)
        ).toThrow();
      }
      for (const priceDrift of [
        { price_id: 'legacy-price' },
        { amount_per_seat: 1 },
      ])
        expect(() =>
          publicVersionedWorkspacePrices(
            productRows,
            catalog,
            currencyRows.map((row, i) =>
              i === index * 2 ? { ...row, ...priceDrift } : row
            )
          )
        ).toThrow();
    }
  });
});
