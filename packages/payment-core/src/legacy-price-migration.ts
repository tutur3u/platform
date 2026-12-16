import legacyCatalog from './approved-workspace-prices.json';
import type { SelectedWorkspaceCatalog } from './workspace-catalog';

/**
 * Policy for subscriptions on the legacy Plus/Pro products. Under
 * `migrate_at_renewal`, each subscription moves to the matching versioned
 * catalog product at its first renewal that falls at least
 * `LEGACY_PRICE_NOTICE_DAYS` after the price-change notice. Under
 * `grandfather`, legacy subscriptions keep their product indefinitely.
 */
export type LegacyPricePolicy = 'grandfather' | 'migrate_at_renewal';
export const LEGACY_PRICE_POLICY: LegacyPricePolicy = 'migrate_at_renewal';
export const LEGACY_PRICE_NOTICE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

type LegacyKey = keyof typeof legacyCatalog.productIds;
const LEGACY_PRODUCTS = new Map(
  (Object.entries(legacyCatalog.productIds) as [LegacyKey, string][]).map(
    ([key, productId]) => [productId, key]
  )
);

export function legacyWorkspaceProductKey(productId: string) {
  return LEGACY_PRODUCTS.get(productId) ?? null;
}

/** Read-only provider snapshot of one subscription. */
export type LegacySubscriptionSnapshot = Readonly<{
  id: string;
  productId: string;
  status: string;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  pauseAtPeriodEnd: boolean;
  /**
   * True when the subscription carries a 100% discount or belongs to a
   * Tuturuuu-owned workspace. Sponsored subscriptions never receive price
   * notices or migrations.
   */
  sponsored: boolean;
  pendingUpdate: Readonly<{ productId: string | null; appliesAt: Date }> | null;
}>;

/** Recorded receipt that the price-change notice reached this subscriber. */
export type PriceChangeNoticeReceipt = Readonly<{
  subscriptionId: string;
  sentAt: Date;
  receiptId: string;
}>;

export type LegacyMigrationAction =
  | Readonly<{
      kind: 'schedule';
      subscriptionId: string;
      fromProductId: string;
      toProductId: string;
      prorationBehavior: 'next_period';
      appliesAt: Date;
    }>
  | Readonly<{
      kind: 'defer';
      subscriptionId: string;
      replanAfter: Date;
      reason: 'renewal_inside_notice_period';
    }>
  | Readonly<{
      kind: 'skip';
      subscriptionId: string;
      reason:
        | 'policy_grandfather'
        | 'not_legacy'
        | 'sponsored'
        | 'not_active'
        | 'canceling'
        | 'pausing'
        | 'no_notice_receipt'
        | 'pending_update_exists'
        | 'renewal_already_due';
    }>;

/**
 * Plans the legacy-to-versioned product change for each subscription. Pure:
 * the output is a packet plan for a separately reviewed provider write. A
 * schedule always applies at the subscription's own renewal (`next_period`,
 * no proration), never before notice + `LEGACY_PRICE_NOTICE_DAYS`.
 */
export function planLegacyRenewalMigration(args: {
  policy?: LegacyPricePolicy;
  now: Date;
  catalog: SelectedWorkspaceCatalog;
  subscriptions: readonly LegacySubscriptionSnapshot[];
  notices: readonly PriceChangeNoticeReceipt[];
}): LegacyMigrationAction[] {
  const policy = args.policy ?? LEGACY_PRICE_POLICY;
  const now = args.now.getTime();
  if (!Number.isFinite(now)) throw new Error('Invalid planning time');

  const targets = new Map(
    args.catalog.map((offer) => [offer.key as string, offer.productId])
  );
  for (const key of LEGACY_PRODUCTS.values()) {
    if (!targets.get(key)?.trim())
      throw new Error(`Versioned catalog has no target for ${key}`);
  }

  const notices = new Map<string, PriceChangeNoticeReceipt>();
  for (const notice of args.notices) {
    if (notices.has(notice.subscriptionId))
      throw new Error('Duplicate notice receipt for a subscription');
    notices.set(notice.subscriptionId, notice);
  }
  const seen = new Set<string>();

  return args.subscriptions.map((subscription): LegacyMigrationAction => {
    const subscriptionId = subscription.id;
    if (!subscriptionId.trim() || seen.has(subscriptionId))
      throw new Error('Missing or duplicate subscription id');
    seen.add(subscriptionId);

    const skip = (
      reason: Extract<LegacyMigrationAction, { kind: 'skip' }>['reason']
    ): LegacyMigrationAction => ({ kind: 'skip', subscriptionId, reason });

    const key = legacyWorkspaceProductKey(subscription.productId);
    if (!key) return skip('not_legacy');
    if (subscription.sponsored) return skip('sponsored');
    if (policy === 'grandfather') return skip('policy_grandfather');
    if (subscription.status !== 'active') return skip('not_active');
    if (subscription.cancelAtPeriodEnd) return skip('canceling');
    if (subscription.pauseAtPeriodEnd) return skip('pausing');
    if (subscription.pendingUpdate) return skip('pending_update_exists');

    const notice = notices.get(subscriptionId);
    const sentAt = notice?.sentAt.getTime();
    if (
      !notice?.receiptId.trim() ||
      sentAt === undefined ||
      !Number.isFinite(sentAt) ||
      sentAt > now
    )
      return skip('no_notice_receipt');

    const renewal = subscription.currentPeriodEnd.getTime();
    if (!Number.isFinite(renewal)) throw new Error('Invalid renewal date');
    if (renewal <= now) return skip('renewal_already_due');

    const earliest = sentAt + LEGACY_PRICE_NOTICE_DAYS * DAY_MS;
    if (renewal < earliest)
      return {
        kind: 'defer',
        subscriptionId,
        replanAfter: new Date(renewal),
        reason: 'renewal_inside_notice_period',
      };

    return {
      kind: 'schedule',
      subscriptionId,
      fromProductId: subscription.productId,
      toProductId: targets.get(key)!,
      prorationBehavior: 'next_period',
      appliesAt: new Date(renewal),
    };
  });
}
