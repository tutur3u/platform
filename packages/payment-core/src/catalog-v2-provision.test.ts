import type { Product } from '@tuturuuu/payment/polar';
import { describe, expect, it } from 'vitest';
import legacyCatalog from './approved-workspace-prices.json';
import {
  assertPublishMatchesBoundCatalog,
  catalogV2Binding,
  planCatalogV2Provision,
} from './catalog-v2-provision';
import {
  WORKSPACE_CATALOG_VERSION,
  workspaceCatalogOffers,
} from './workspace-catalog';

const org = 'org-1';
const offers = workspaceCatalogOffers();

function seatPrice(id: string, currency: string, pricePerSeat: number) {
  return {
    id,
    amountType: 'seat_based',
    priceCurrency: currency,
    taxBehavior: 'exclusive',
    isArchived: false,
    seatTiers: {
      minimumSeats: 1,
      maximumSeats: null,
      tiers: [{ minSeats: 1, maxSeats: null, pricePerSeat }],
    },
  };
}

function created(offer: (typeof offers)[number], patch: object = {}) {
  return {
    id: `v2-${offer.key}`,
    organizationId: org,
    isArchived: false,
    visibility: 'private',
    recurringInterval: offer.term,
    recurringIntervalCount: 1,
    metadata: {
      catalog_version: WORKSPACE_CATALOG_VERSION,
      catalog_key: offer.key,
      product_tier: offer.tier.toUpperCase(),
    },
    prices: [
      seatPrice(`usd-${offer.key}`, 'usd', offer.unitAmount),
      seatPrice(`vnd-${offer.key}`, 'vnd', offer.vndUnitAmount),
    ],
    ...patch,
  } as unknown as Product;
}

const legacy = Object.entries(legacyCatalog.productIds).map(
  ([key, id]) =>
    ({
      id,
      organizationId: org,
      isArchived: false,
      metadata: { product_tier: key.split('-')[0]!.toUpperCase() },
      prices: [],
    }) as unknown as Product
);

describe('catalog v2 provisioning plan', () => {
  it('creates one private seat-based USD+VND product per offer and never touches legacy products', () => {
    const actions = planCatalogV2Provision(legacy, org);
    expect(actions).toHaveLength(8);
    for (const [index, action] of actions.entries()) {
      const offer = offers[index]!;
      expect(action.kind).toBe('create');
      if (action.kind !== 'create') continue;
      expect(action.payload).toMatchObject({
        organizationId: org,
        recurringInterval: offer.term,
        recurringIntervalCount: 1,
        visibility: 'private',
        metadata: {
          catalog_version: WORKSPACE_CATALOG_VERSION,
          catalog_key: offer.key,
          product_tier: offer.tier.toUpperCase(),
        },
      });
      expect(
        action.payload.prices.map((price) => [
          price.priceCurrency,
          price.taxBehavior,
          price.seatTiers.tiers,
        ])
      ).toEqual([
        [
          'usd',
          'exclusive',
          [{ minSeats: 1, maxSeats: null, pricePerSeat: offer.unitAmount }],
        ],
        [
          'vnd',
          'exclusive',
          [{ minSeats: 1, maxSeats: null, pricePerSeat: offer.vndUnitAmount }],
        ],
      ]);
    }
    expect(
      actions
        .filter((action) => action.kind === 'create')
        .map(
          (action) => action.payload.prices[0]!.seatTiers.tiers[0]!.pricePerSeat
        )
    ).toEqual([1000, 10000, 2000, 20000, 10000, 100000, 20000, 200000]);
  });

  it('is idempotent: re-running after creation retains, and binds read-back ids', () => {
    const snapshot = [...legacy, ...offers.map((offer) => created(offer))];
    const actions = planCatalogV2Provision(snapshot, org);
    expect(actions.every((action) => action.kind === 'retain')).toBe(true);
    expect(catalogV2Binding(created(offers[4]!))).toEqual({
      key: 'max-month',
      productId: 'v2-max-month',
      priceId: 'usd-max-month',
      vndPriceId: 'vnd-max-month',
      vndUnitAmount: offers[4]!.vndUnitAmount,
      currency: 'usd',
      unitAmount: 10000,
      pricingModel: 'seat_based',
      taxBehavior: 'exclusive',
      minSeats: 1,
      maxSeats: null,
    });
  });

  it('holds on duplicate, archived or drifted claims and rejects foreign snapshots', () => {
    const offer = offers[0]!;
    const hold = (products: Product[]) =>
      planCatalogV2Provision([...legacy, ...products], org)[0];
    expect(hold([created(offer), created(offer, { id: 'dup' })])).toMatchObject(
      {
        kind: 'hold',
        reason: 'ambiguous_claim',
      }
    );
    expect(hold([created(offer, { isArchived: true })])).toMatchObject({
      kind: 'hold',
      reason: 'invalid_claim',
    });
    expect(
      hold([
        created(offer, {
          prices: [seatPrice('usd', 'usd', 900), seatPrice('vnd', 'vnd', 1)],
        }),
      ])
    ).toMatchObject({ kind: 'hold', reason: 'claim_drift' });
    expect(() =>
      planCatalogV2Provision([created(offer, { organizationId: 'other' })], org)
    ).toThrow();
  });
});

describe('catalog v2 publish guard', () => {
  const retained = planCatalogV2Provision(
    [...legacy, ...offers.map((offer) => created(offer))],
    org
  );
  const bound = offers.map((offer) => ({
    ...offer,
    productId: `v2-${offer.key}`,
    priceId: `usd-${offer.key}`,
    vndPriceId: `vnd-${offer.key}`,
  }));

  it('allows publishing only the exact active bound catalog', () => {
    expect(() =>
      assertPublishMatchesBoundCatalog(retained, bound)
    ).not.toThrow();
    expect(() => assertPublishMatchesBoundCatalog(retained, null)).toThrow();
    expect(() =>
      assertPublishMatchesBoundCatalog(retained.slice(1), bound)
    ).toThrow();
    for (const drift of [
      { productId: 'other' },
      { priceId: 'other' },
      { vndPriceId: 'other' },
    ])
      expect(() =>
        assertPublishMatchesBoundCatalog(
          retained,
          bound.map((offer, i) => (i === 3 ? { ...offer, ...drift } : offer))
        )
      ).toThrow();
    expect(() =>
      assertPublishMatchesBoundCatalog(
        planCatalogV2Provision(legacy, org),
        bound
      )
    ).toThrow();
  });
});
