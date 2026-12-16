import { describe, expect, it } from 'vitest';
import legacyCatalog from './approved-workspace-prices.json';
import {
  LEGACY_PRICE_NOTICE_DAYS,
  LEGACY_PRICE_POLICY,
  type LegacySubscriptionSnapshot,
  type PriceChangeNoticeReceipt,
  planLegacyRenewalMigration,
} from './legacy-price-migration';
import {
  type SelectedWorkspaceCatalog,
  workspaceCatalogOffers,
} from './workspace-catalog';

const DAY = 24 * 60 * 60 * 1000;
const catalog: SelectedWorkspaceCatalog = workspaceCatalogOffers().map(
  (offer) => ({
    ...offer,
    productId: `v2-${offer.key}`,
    priceId: `v2-usd-${offer.key}`,
    vndPriceId: `v2-vnd-${offer.key}`,
  })
);
const legacyIds = Object.values(legacyCatalog.productIds);
const now = new Date('2026-12-17T00:00:00Z');

function sub(
  patch: Partial<LegacySubscriptionSnapshot> = {}
): LegacySubscriptionSnapshot {
  return {
    id: 'sub-1',
    productId: legacyCatalog.productIds['plus-month'],
    status: 'active',
    currentPeriodEnd: new Date(now.getTime() + 40 * DAY),
    cancelAtPeriodEnd: false,
    pauseAtPeriodEnd: false,
    sponsored: false,
    pendingUpdate: null,
    ...patch,
  };
}
const notice = (
  subscriptionId = 'sub-1',
  sentAt = now
): PriceChangeNoticeReceipt => ({
  subscriptionId,
  sentAt,
  receiptId: `receipt-${subscriptionId}`,
});

// Deterministic generator so the law check is reproducible.
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('legacy renewal migration planner', () => {
  it('targets migration at renewal with a 30-day notice', () => {
    expect(LEGACY_PRICE_POLICY).toBe('migrate_at_renewal');
    expect(LEGACY_PRICE_NOTICE_DAYS).toBe(30);
  });

  it('schedules each legacy product onto its own tier and term at renewal', () => {
    const subscriptions = Object.entries(legacyCatalog.productIds).map(
      ([key, productId]) => sub({ id: key, productId })
    );
    const actions = planLegacyRenewalMigration({
      now,
      catalog,
      subscriptions,
      notices: subscriptions.map((s) => notice(s.id)),
    });
    expect(actions).toEqual(
      subscriptions.map((s) => ({
        kind: 'schedule',
        subscriptionId: s.id,
        fromProductId: s.productId,
        toProductId: `v2-${s.id}`,
        prorationBehavior: 'next_period',
        appliesAt: s.currentPeriodEnd,
      }))
    );
  });

  it('defers a renewal inside the notice period to the following renewal', () => {
    const renewal = new Date(now.getTime() + 10 * DAY);
    expect(
      planLegacyRenewalMigration({
        now,
        catalog,
        subscriptions: [sub({ currentPeriodEnd: renewal })],
        notices: [notice()],
      })
    ).toEqual([
      {
        kind: 'defer',
        subscriptionId: 'sub-1',
        replanAfter: renewal,
        reason: 'renewal_inside_notice_period',
      },
    ]);
  });

  it('never acts without a notice receipt, on non-legacy, sponsored, canceling, pausing, inactive or already-pending subscriptions, or under grandfathering', () => {
    const cases: [Partial<LegacySubscriptionSnapshot>, string][] = [
      [{ productId: 'v2-plus-month' }, 'not_legacy'],
      [{ status: 'past_due' }, 'not_active'],
      [{ cancelAtPeriodEnd: true }, 'canceling'],
      [{ pauseAtPeriodEnd: true }, 'pausing'],
      [{ sponsored: true }, 'sponsored'],
      [
        { pendingUpdate: { productId: 'x', appliesAt: new Date() } },
        'pending_update_exists',
      ],
      [{ currentPeriodEnd: now }, 'renewal_already_due'],
    ];
    for (const [patch, reason] of cases)
      expect(
        planLegacyRenewalMigration({
          now,
          catalog,
          subscriptions: [sub(patch)],
          notices: [notice()],
        })[0]
      ).toEqual({ kind: 'skip', subscriptionId: 'sub-1', reason });

    for (const notices of [
      [],
      [notice('other')],
      [{ ...notice(), receiptId: ' ' }],
      [notice('sub-1', new Date(now.getTime() + DAY))],
    ])
      expect(
        planLegacyRenewalMigration({
          now,
          catalog,
          subscriptions: [sub()],
          notices,
        })[0]?.kind
      ).toBe('skip');

    expect(
      planLegacyRenewalMigration({
        policy: 'grandfather',
        now,
        catalog,
        subscriptions: [sub()],
        notices: [notice()],
      })[0]
    ).toEqual({
      kind: 'skip',
      subscriptionId: 'sub-1',
      reason: 'policy_grandfather',
    });
  });

  it('refuses ambiguous input instead of guessing', () => {
    expect(() =>
      planLegacyRenewalMigration({
        now,
        catalog,
        subscriptions: [sub(), sub()],
        notices: [notice()],
      })
    ).toThrow();
    expect(() =>
      planLegacyRenewalMigration({
        now,
        catalog,
        subscriptions: [sub()],
        notices: [notice(), notice()],
      })
    ).toThrow();
    expect(() =>
      planLegacyRenewalMigration({
        now,
        catalog: catalog.filter((offer) => offer.key !== 'pro-year'),
        subscriptions: [sub()],
        notices: [notice()],
      })
    ).toThrow();
  });

  it('law: no subscriber is charged a new price before their own effective date', () => {
    const random = rng(20261217);
    for (let round = 0; round < 200; round++) {
      const subscriptions: LegacySubscriptionSnapshot[] = [];
      const notices: PriceChangeNoticeReceipt[] = [];
      for (let i = 0; i < 25; i++) {
        const id = `sub-${round}-${i}`;
        const productId =
          random() < 0.85
            ? legacyIds[Math.floor(random() * legacyIds.length)]!
            : `v2-${catalog[Math.floor(random() * catalog.length)]!.key}`;
        subscriptions.push(
          sub({
            id,
            productId,
            status: random() < 0.9 ? 'active' : 'canceled',
            cancelAtPeriodEnd: random() < 0.1,
            pauseAtPeriodEnd: random() < 0.05,
            sponsored: random() < 0.1,
            currentPeriodEnd: new Date(
              now.getTime() + Math.floor((random() * 400 - 20) * DAY)
            ),
          })
        );
        if (random() < 0.8)
          notices.push(
            notice(
              id,
              new Date(now.getTime() - Math.floor(random() * 40 * DAY))
            )
          );
      }
      const noticeById = new Map(notices.map((n) => [n.subscriptionId, n]));
      const actions = planLegacyRenewalMigration({
        now,
        catalog,
        subscriptions,
        notices,
      });
      expect(actions).toHaveLength(subscriptions.length);
      actions.forEach((action, index) => {
        const subscription = subscriptions[index]!;
        expect(action.subscriptionId).toBe(subscription.id);
        if (action.kind !== 'schedule') return;
        const sent = noticeById.get(subscription.id)!.sentAt.getTime();
        // The change lands exactly at the subscriber's own renewal...
        expect(action.appliesAt.getTime()).toBe(
          subscription.currentPeriodEnd.getTime()
        );
        // ...no earlier than the end of their notice period...
        expect(action.appliesAt.getTime()).toBeGreaterThanOrEqual(
          sent + LEGACY_PRICE_NOTICE_DAYS * DAY
        );
        // ...without any mid-cycle invoice or proration...
        expect(action.prorationBehavior).toBe('next_period');
        // ...never for sponsored (100%-discounted or internal) subscriptions...
        expect(subscription.sponsored).toBe(false);
        // ...only for legacy subscriptions, onto the same tier and term.
        expect(legacyIds).toContain(action.fromProductId);
        const legacyKey = Object.entries(legacyCatalog.productIds).find(
          ([, id]) => id === action.fromProductId
        )![0];
        expect(action.toProductId).toBe(`v2-${legacyKey}`);
      });
    }
  });
});
